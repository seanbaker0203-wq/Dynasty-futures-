/**
 * Chase Rings Pro billing, through Stripe. Stripe is the only record of who pays: no database table, no webhook.
 * The signed-in user's verified email finds their Stripe customer; an active subscription makes them Pro.
 *
 * Env (all set in Render, never in the repo):
 *   STRIPE_SECRET_KEY            sk_test_… or sk_live_… (restricted keys work if they can read customers and
 *                                subscriptions and write Checkout and billing-portal sessions)
 *   STRIPE_PRICE_YEARLY          price_… for $49.99 a year
 *   STRIPE_PRICE_MONTHLY         price_… for $5.99 a month
 *   STRIPE_FOUNDER_COUPON        optional coupon id: $20 off once, applied to a first yearly plan until FOUNDER_UNTIL
 *   FOUNDER_PRICE                optional, default 29.99 (what the page shows; must match $49.99 minus the coupon)
 *   FOUNDER_UNTIL                optional, default 2027-05-01 (last day of the 2027 NFL Draft)
 *   PAYWALL_START                ISO date the paywall turns on (2027-03-01). Unset = everything free.
 *   PRO_EMAILS                   optional comma list of addresses that are always Pro (Sean, comped testers)
 */
import type { NextFunction, Request, Response } from 'express';

export const SAMPLE_LEAGUE_ID = '1312102028750622720';
export const PRICES = { yearly: 49.99, monthly: 5.99, founder: Number(process.env.FOUNDER_PRICE) || 29.99 };

const key = () => (process.env.STRIPE_SECRET_KEY || '').trim();
const priceId = (plan: 'yearly' | 'monthly') =>
  ((plan === 'yearly' ? process.env.STRIPE_PRICE_YEARLY : process.env.STRIPE_PRICE_MONTHLY) || '').trim();
export const billingEnabled = () => !!key() && !!priceId('yearly') && !!priceId('monthly');
const publicUrl = () => (process.env.PUBLIC_URL || 'https://chaserings.com').replace(/\/$/, '');

const dateEnv = (name: string, fallback?: string) => {
  const v = (process.env[name] || fallback || '').trim();
  const t = v ? Date.parse(v.length === 10 ? `${v}T06:00:00Z` : v) : NaN; // a bare date starts at midnight Central
  return Number.isFinite(t) ? t : null;
};
export const paywallStart = () => dateEnv('PAYWALL_START');
export const paywallOn = () => {
  const t = paywallStart();
  return t !== null && Date.now() >= t;
};
const founderUntil = () => (dateEnv('FOUNDER_UNTIL', '2027-05-01') ?? 0) + 24 * 3600_000; // through the end of that day
export const founderOpen = () => !!(process.env.STRIPE_FOUNDER_COUPON || '').trim() && Date.now() < founderUntil();

const comped = (email: string) =>
  (process.env.PRO_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .includes(email.toLowerCase());

/** Stripe's form encoding: nested keys are written out, e.g. 'line_items[0][price]'. */
async function stripe(method: 'GET' | 'POST', path: string, params: Record<string, string | number | boolean> = {}) {
  const body = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
  const base = (process.env.STRIPE_API_BASE || 'https://api.stripe.com').replace(/\/$/, ''); // override only in tests
  const url = `${base}/v1${path}${method === 'GET' && body.toString() ? `?${body}` : ''}`;
  let r: globalThis.Response;
  try {
    r = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${key()}`, ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
      body: method === 'POST' ? body : undefined,
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e: any) {
    throw new Error(`stripe unreachable: ${e?.message || e}`);
  }
  const json: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`stripe ${r.status}: ${json?.error?.message || 'error'}`);
  return json;
}

export interface ProStatus {
  pro: boolean;
  source: 'subscription' | 'comp' | null;
  plan: 'yearly' | 'monthly' | null;
  status: string | null; // Stripe's subscription status
  renews_at: string | null;
  cancel_at_period_end: boolean;
  has_customer: boolean;
}
const NONE: ProStatus = { pro: false, source: null, plan: null, status: null, renews_at: null, cancel_at_period_end: false, has_customer: false };

async function customerFor(email: string): Promise<any | null> {
  const list = await stripe('GET', '/customers', { email, limit: 10 });
  return (list.data ?? [])[0] ?? null;
}

const cache = new Map<string, { at: number; v: ProStatus }>();
export async function proStatus(email: string, fresh = false): Promise<ProStatus> {
  const k = email.toLowerCase();
  if (comped(k)) return { ...NONE, pro: true, source: 'comp' };
  if (!billingEnabled()) return NONE;
  const hit = cache.get(k);
  if (!fresh && hit && Date.now() - hit.at < 2 * 60_000) return hit.v;
  const customer = await customerFor(k);
  let v: ProStatus = { ...NONE, has_customer: !!customer };
  if (customer) {
    const subs = await stripe('GET', '/subscriptions', { customer: customer.id, status: 'all', limit: 20 });
    // past_due keeps access while Stripe retries the card.
    const live = (subs.data ?? []).find((s: any) => ['active', 'trialing', 'past_due'].includes(s.status));
    if (live) {
      const item = live.items?.data?.[0];
      const interval = item?.price?.recurring?.interval;
      const end = live.current_period_end ?? item?.current_period_end ?? null;
      v = {
        pro: true,
        source: 'subscription',
        plan: interval === 'year' ? 'yearly' : interval === 'month' ? 'monthly' : null,
        status: live.status,
        renews_at: end ? new Date(end * 1000).toISOString() : null,
        cancel_at_period_end: !!live.cancel_at_period_end,
        has_customer: true,
      };
    }
  }
  cache.set(k, { at: Date.now(), v });
  if (cache.size > 5000) for (const [kk, e] of cache) if (Date.now() - e.at > 10 * 60_000) cache.delete(kk);
  return v;
}

export async function startCheckout(email: string, userId: string, plan: 'yearly' | 'monthly') {
  const customer = await customerFor(email);
  if (customer) {
    const s = await proStatus(email, true);
    if (s.pro && s.source === 'subscription') return { already: true as const };
  }
  // Founder price: a first yearly plan only, while it's open.
  let firstTime = !customer;
  if (customer) {
    const subs = await stripe('GET', '/subscriptions', { customer: customer.id, status: 'all', limit: 1 });
    firstTime = !(subs.data ?? []).length;
  }
  const founder = plan === 'yearly' && founderOpen() && firstTime;
  const params: Record<string, string | number | boolean> = {
    mode: 'subscription',
    'line_items[0][price]': priceId(plan),
    'line_items[0][quantity]': 1,
    success_url: `${publicUrl()}/?billing=success`,
    cancel_url: `${publicUrl()}/?billing=cancel`,
    client_reference_id: userId,
    'subscription_data[metadata][user_id]': userId,
    'subscription_data[metadata][app]': 'chase-rings',
  };
  if (customer) params.customer = customer.id;
  else params.customer_email = email;
  if (founder) params['discounts[0][coupon]'] = (process.env.STRIPE_FOUNDER_COUPON || '').trim();
  else params.allow_promotion_codes = true;
  const session = await stripe('POST', '/checkout/sessions', params);
  cache.delete(email.toLowerCase());
  return { url: String(session.url), founder };
}

export async function portalUrl(email: string) {
  const customer = await customerFor(email);
  if (!customer) return null;
  const s = await stripe('POST', '/billing_portal/sessions', { customer: customer.id, return_url: `${publicUrl()}/?billing=portal` });
  cache.delete(email.toLowerCase());
  return String(s.url);
}

export function billingConfig() {
  const start = paywallStart();
  return {
    enabled: billingEnabled(),
    paywall_on: paywallOn(),
    paywall_start: start ? new Date(start).toISOString() : null,
    prices: PRICES,
    founder_open: founderOpen(),
    founder_until: new Date(founderUntil() - 24 * 3600_000).toISOString().slice(0, 10),
  };
}

/**
 * Server-side gate for Pro endpoints. Open to everyone before the paywall date, and always for the sample league,
 * so anyone can see every Pro feature before paying.
 */
export function requirePro() {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!paywallOn()) return next();
    if (String(req.body?.league_id ?? '') === SAMPLE_LEAGUE_ID) return next();
    const email = req.caller?.email;
    if (!email) {
      res.status(402).json({ error: 'This is a Chase Rings Pro feature. Sign in and upgrade to use it with your league.', upgrade: true });
      return;
    }
    try {
      if ((await proStatus(email)).pro) return next();
    } catch (e: any) {
      // If Stripe can't be reached, let the request through rather than lock out people who paid.
      console.warn('[billing] status check failed, allowing', e.message);
      return next();
    }
    res.status(402).json({ error: 'This is a Chase Rings Pro feature. Upgrade to use it with your league.', upgrade: true });
  };
}
