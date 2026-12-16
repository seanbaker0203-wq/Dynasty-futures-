/**
 * Newsletter sign-up with double opt-in, through Resend.
 *
 * 1. POST /api/newsletter/subscribe sends a confirm email with a signed link (nothing is stored yet).
 * 2. GET /api/newsletter/confirm adds the address to Resend Contacts (and the newsletter segment, if set).
 * 3. GET /api/newsletter/unsubscribe opts the contact out of the Newsletter topic. Broadcasts also carry Resend's own unsubscribe link.
 *
 * Env: RESEND_API_KEY (required), RESEND_NEWSLETTER_SEGMENT_ID (optional), NEWSLETTER_SECRET (optional; else derived
 * from the API key), PUBLIC_URL (optional, default https://chaserings.com).
 */
import crypto from 'node:crypto';
import { setNewsletterTopic } from './emailPrefs';

const RESEND = 'https://api.resend.com';
const FROM = 'Chase Rings <hello@chaserings.com>';
const ADDRESS = 'Bexar Designs LLC · 304 Fox Hall Lane · San Antonio, TX 78213';
const CONFIRM_TTL_MS = 3 * 24 * 3600_000;

const apiKey = () => (process.env.RESEND_API_KEY || '').trim();
export const newsletterEnabled = () => !!apiKey();
const publicUrl = () => (process.env.PUBLIC_URL || 'https://chaserings.com').replace(/\/$/, '');
const secret = () =>
  process.env.NEWSLETTER_SECRET?.trim() || crypto.createHash('sha256').update(`chase-rings-newsletter:${apiKey()}`).digest('hex');

const sign = (purpose: string, email: string, exp: number) =>
  crypto.createHmac('sha256', secret()).update(`${purpose}|${email}|${exp}`).digest('base64url');

function verify(purpose: string, email: string, exp: number, token: string) {
  if (!email || !token || !Number.isFinite(exp)) return false;
  if (exp !== 0 && exp < Date.now()) return false;
  const want = Buffer.from(sign(purpose, email, exp));
  const got = Buffer.from(token);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

export function cleanEmail(raw: unknown): string | null {
  const e = String(raw ?? '').trim().toLowerCase();
  if (e.length > 254 || !/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/.test(e)) return null;
  return e;
}

const link = (path: string, purpose: string, email: string, exp: number) =>
  `${publicUrl()}${path}?e=${encodeURIComponent(email)}&x=${exp}&t=${sign(purpose, email, exp)}`;
export const unsubscribeLink = (email: string) => link('/api/newsletter/unsubscribe', 'unsub', email, 0);

export async function resendCall(method: string, path: string, body?: unknown) {
  let r: Response;
  try {
    r = await fetch(`${RESEND}${path}`, {
      method,
      headers: { Authorization: `Bearer ${apiKey()}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e: any) {
    return { ok: false, status: 0, json: null, text: String(e?.message || e) };
  }
  const text = await r.text().catch(() => '');
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  return { ok: r.ok, status: r.status, json, text };
}

// Abuse limits, in memory: one confirm email per address per 10 minutes, and at most 60 confirm emails an hour overall
// (Resend's free plan allows 100 emails a day; sign-in emails share that).
const lastSent = new Map<string, number>();
let hourStart = 0;
let hourCount = 0;
function allowSend(email: string) {
  const now = Date.now();
  if (now - (lastSent.get(email) ?? 0) < 10 * 60_000) return false;
  if (now - hourStart > 3600_000) {
    hourStart = now;
    hourCount = 0;
  }
  if (hourCount >= 60) return false;
  hourCount++;
  lastSent.set(email, now);
  if (lastSent.size > 5000) for (const [k, t] of lastSent) if (now - t > 10 * 60_000) lastSent.delete(k);
  return true;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Email-safe confirm message: tables and inline styles, Chase Rings green and gold. */
export function confirmEmailHtml(url: string) {
  const u = esc(url);
  return `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#e6efe9;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e6efe9;padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:10px;overflow:hidden;font-family:Helvetica,Arial,sans-serif;color:#1c2622;">
<tr><td style="background:#0f3d2e;padding:20px 28px;">
<img src="${publicUrl()}/email-logo.png" width="180" alt="Chase Rings" style="display:block;border:0;width:180px;height:auto;">
</td></tr>
<tr><td style="padding:28px;">
<h1 style="margin:0 0 12px;font-size:22px;line-height:1.25;color:#0f3d2e;">Confirm your subscription</h1>
<p style="margin:0 0 20px;font-size:15px;line-height:1.55;">Tap the button to get the Chase Rings newsletter: dynasty values, trades worth making and the news that moves them, twice a week.</p>
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:#d8ae55;border-radius:6px;">
<a href="${u}" style="display:inline-block;padding:12px 22px;font-size:15px;font-weight:bold;color:#0f3d2e;text-decoration:none;">Yes, sign me up</a>
</td></tr></table>
<p style="margin:20px 0 0;font-size:13px;line-height:1.5;color:#5e6c65;">If you didn't ask for this, ignore this email and you won't hear from us. The link works for 3 days.</p>
</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid #dce3df;font-size:11px;line-height:1.5;color:#5e6c65;">Chase Rings · Always contend<br>${esc(ADDRESS)}</td></tr>
</table></td></tr></table></body></html>`;
}

export async function startSubscribe(rawEmail: unknown, source: string): Promise<{ ok: boolean; error?: string }> {
  if (!newsletterEnabled()) return { ok: false, error: 'Sign-ups are not open yet.' };
  const email = cleanEmail(rawEmail);
  if (!email) return { ok: false, error: 'That email address doesn’t look right.' };
  // Same answer whether or not we send, so the form can't be used to probe or spam an address.
  if (!allowSend(email)) return { ok: true };
  const exp = Date.now() + CONFIRM_TTL_MS;
  const url = link('/api/newsletter/confirm', 'confirm', email, exp) + `&s=${encodeURIComponent(source.slice(0, 32))}`;
  const r = await resendCall('POST', '/emails', {
    from: FROM,
    to: [email],
    subject: 'Confirm your Chase Rings newsletter',
    html: confirmEmailHtml(url),
    text: `Confirm your Chase Rings newsletter subscription:\n${url}\n\nIf you didn't ask for this, ignore this email.\n\n${ADDRESS}`,
  });
  if (!r.ok) {
    console.warn('[newsletter] send failed', r.status, r.text.slice(0, 200));
    return { ok: false, error: 'Couldn’t send the confirm email. Try again in a few minutes.' };
  }
  return { ok: true };
}

export async function confirmSubscribe(q: Record<string, unknown>): Promise<'confirmed' | 'expired' | 'error'> {
  const email = cleanEmail(q.e);
  const exp = Number(q.x);
  if (!email || !verify('confirm', email, exp, String(q.t ?? ''))) return 'expired';
  const segment = (process.env.RESEND_NEWSLETTER_SEGMENT_ID || '').trim();
  const created = await resendCall('POST', '/contacts', {
    email,
    unsubscribed: false,
    ...(segment ? { segments: [{ id: segment }] } : {}),
  });
  if (created.ok) {
    await setNewsletterTopic(email, true).catch(() => undefined);
    return 'confirmed';
  }
  // Already a contact (maybe unsubscribed earlier): resubscribe and make sure it's in the segment.
  const updated = await resendCall('PATCH', `/contacts/${encodeURIComponent(email)}`, { unsubscribed: false });
  if (!updated.ok) {
    console.warn('[newsletter] confirm failed', created.status, created.text.slice(0, 200), updated.status, updated.text.slice(0, 200));
    return 'error';
  }
  if (segment) await resendCall('POST', `/contacts/${encodeURIComponent(email)}/segments/${segment}`).catch(() => undefined);
  await setNewsletterTopic(email, true).catch(() => undefined);
  return 'confirmed';
}

export async function unsubscribe(q: Record<string, unknown>): Promise<'unsubscribed' | 'expired' | 'error'> {
  const email = cleanEmail(q.e);
  if (!email || !verify('unsub', email, Number(q.x), String(q.t ?? ''))) return 'expired';
  // Newsletter only: league email and alerts are separate choices in Email settings.
  const r = await setNewsletterTopic(email, false).catch(() => null);
  return r && (r.ok || r.status === 404) ? 'unsubscribed' : 'error';
}
