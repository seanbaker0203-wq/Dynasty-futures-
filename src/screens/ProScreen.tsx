import React, { useEffect, useState } from 'react';
import { Check, Crown, Loader2, X } from 'lucide-react';
import { useAccount } from '../context/AccountContext';
import { useRoster } from '../context/RosterContext';
import { PRO_VIEWS, usePro } from '../context/ProContext';
import { SignInForEmail } from './EmailSettingsScreen';
import { track } from '../lib/track';

const money = (n: number) => `$${n.toFixed(2)}`;
const longDate = (iso: string | null | undefined) =>
  iso ? new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' }) : '';

const FREE = ['Your team, this week and every Values tab', 'Trade builder', 'League rankings and trades', 'Newsletter and breaking alerts'];
const PRO = [
  'Trade ideas: fair deals with every team, or aimed at the player you want',
  'Value gaps: where your league mates’ values differ from the market',
  'Plan, Moves and Rebuild: your next five seasons, move by move',
  'Playoff run and lineup report card',
  'Portfolio: every league at once',
  'League history and draft tools',
  'My trades, and the weekly email about your league',
];

/** Chase Rings Pro: plans, checkout, and managing an existing subscription. */
export const ProScreen: React.FC = () => {
  const { email } = useAccount();
  const { config, status, isPro, checkout, openPortal } = usePro();
  const [busy, setBusy] = useState<'yearly' | 'monthly' | 'portal' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const p = config?.prices ?? { yearly: 49.99, monthly: 5.99, founder: 29.99 };
  const founder = !!config?.founder_open && !status?.has_customer;

  const go = async (plan: 'yearly' | 'monthly') => {
    setBusy(plan);
    setErr(null);
    track('pro_checkout_start', { props: { plan } });
    try {
      await checkout(plan);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(null);
    }
  };
  const portal = async () => {
    setBusy('portal');
    setErr(null);
    try {
      await openPortal();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <article className="space-y-6">
      <header className="space-y-2">
        <h1 className="display text-[36px] text-ink uppercase flex items-center gap-3">
          <Crown className="w-7 h-7 text-gold" aria-hidden /> Chase Rings Pro
        </h1>
        <p className="text-[15px] text-muted">
          Free shows you your team. Pro tells you what to do about it: the trades to make, the seasons to plan for and the moves that win a title.
        </p>
        {config && !config.paywall_on && config.paywall_start && (
          <p className="text-[14px] font-semibold text-ink">
            Everything is free until {longDate(config.paywall_start)}.{' '}
            {config.founder_open ? `Subscribe by ${longDate(config.founder_until)} for the founder price.` : ''}
          </p>
        )}
      </header>

      {isPro ? (
        <section className="rounded-xl border border-gold/60 bg-gold/10 p-5 space-y-2">
          <p className="font-semibold text-ink">You’re on Chase Rings Pro.</p>
          {status?.source === 'comp' ? (
            <p className="text-[14px] text-muted">Your Pro access is complimentary.</p>
          ) : (
            <>
              <p className="text-[14px] text-muted">
                {status?.plan === 'monthly' ? 'Monthly' : 'Yearly'} plan.{' '}
                {status?.renews_at && (status.cancel_at_period_end ? `Ends ${longDate(status.renews_at)}.` : `Renews ${longDate(status.renews_at)}.`)}
                {status?.status === 'past_due' && ' Your last payment didn’t go through; update your card to keep Pro.'}
              </p>
              <button type="button" className="btn-quiet" onClick={portal} disabled={busy !== null}>
                {busy === 'portal' && <Loader2 className="w-4 h-4 animate-spin" />} Manage billing or cancel
              </button>
            </>
          )}
        </section>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <section className="rounded-xl border-2 border-gold bg-card p-5 space-y-3">
              <p className="text-[13px] font-semibold uppercase tracking-wide text-gold">Yearly · best value</p>
              {founder ? (
                <p>
                  <span className="display text-[34px] text-ink">{money(p.founder)}</span>
                  <span className="text-muted"> first year</span>
                  <span className="block text-[13px] text-muted">
                    Founder price, then {money(p.yearly)} a year. Join by the end of the NFL Draft ({longDate(config?.founder_until)}).
                  </span>
                </p>
              ) : (
                <p>
                  <span className="display text-[34px] text-ink">{money(p.yearly)}</span>
                  <span className="text-muted"> a year</span>
                  <span className="block text-[13px] text-muted">About {money(p.yearly / 12)} a month.</span>
                </p>
              )}
              <PlanButton plan="yearly" email={email} busy={busy} onClick={go} primary />
            </section>
            <section className="rounded-xl border border-line bg-card p-5 space-y-3">
              <p className="text-[13px] font-semibold uppercase tracking-wide text-muted">Monthly</p>
              <p>
                <span className="display text-[34px] text-ink">{money(p.monthly)}</span>
                <span className="text-muted"> a month</span>
                <span className="block text-[13px] text-muted">Cancel anytime; no refunds.</span>
              </p>
              <PlanButton plan="monthly" email={email} busy={busy} onClick={go} />
            </section>
          </div>
          {config && !config.enabled && <p className="text-[14px] text-muted">Checkout opens soon.</p>}
          {!email && <SignInForEmail returnTo="pro" blurb="Sign in first, so Pro is tied to your account on every device." />}
        </>
      )}
      {err && (
        <p role="alert" className="text-[14px] text-down">
          {err}
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <section className="space-y-2">
          <h2 className="font-semibold text-ink">Free</h2>
          <ul className="space-y-1 text-[14px] text-muted">
            {FREE.map((f) => (
              <li key={f} className="flex gap-2">
                <Check className="w-4 h-4 mt-0.5 shrink-0 text-muted" aria-hidden /> {f}
              </li>
            ))}
          </ul>
        </section>
        <section className="space-y-2">
          <h2 className="font-semibold text-ink">Pro adds</h2>
          <ul className="space-y-1 text-[14px] text-ink">
            {PRO.map((f) => (
              <li key={f} className="flex gap-2">
                <Check className="w-4 h-4 mt-0.5 shrink-0 text-gold" aria-hidden /> {f}
              </li>
            ))}
          </ul>
        </section>
      </div>
      <p className="text-[13px] text-muted">
        Payments are handled by Stripe; we never see your card. Plans renew automatically; cancel anytime, and you keep Pro to the end of the period. No refunds. The sample league shows every Pro feature for free.
      </p>
    </article>
  );
};

const PlanButton: React.FC<{
  plan: 'yearly' | 'monthly';
  email: string | null;
  busy: string | null;
  onClick: (plan: 'yearly' | 'monthly') => void;
  primary?: boolean;
}> = ({ plan, email, busy, onClick, primary }) => {
  const { config } = usePro();
  const disabled = !email || busy !== null || !config?.enabled;
  return (
    <button type="button" className={primary ? 'btn-primary w-full justify-center' : 'btn-quiet w-full justify-center disabled:opacity-50'} disabled={disabled} onClick={() => onClick(plan)}>
      {busy === plan && <Loader2 className="w-4 h-4 animate-spin" />}
      {busy === plan ? 'Opening checkout' : plan === 'yearly' ? 'Get Pro yearly' : 'Get Pro monthly'}
    </button>
  );
};

/** Shown in place of a Pro view when it's locked. */
export const ProLock: React.FC<{ view: string }> = ({ view }) => {
  const { setActiveView, loadSampleLeague } = useRoster();
  const name = PRO_VIEWS[view] ?? 'This';
  return (
    <section className="rounded-xl border border-gold/60 bg-gold/10 p-6 space-y-3 max-w-xl">
      <h2 className="display text-[24px] text-ink uppercase flex items-center gap-2">
        <Crown className="w-5 h-5 text-gold" aria-hidden /> {name} is part of Pro
      </h2>
      <p className="text-[14px] text-muted">Upgrade to use it with your league, or try it free on the sample league first.</p>
      <div className="flex flex-wrap gap-3">
        <button type="button" className="btn-primary" onClick={() => setActiveView('pro')}>
          See Pro plans
        </button>
        <button type="button" className="btn-quiet" onClick={() => loadSampleLeague()}>
          Try it on the sample league
        </button>
      </div>
    </section>
  );
};

const BILLING_NOTICES: Record<string, string> = {
  success: 'Welcome to Chase Rings Pro. Everything is unlocked; it can take a minute to show.',
  cancel: 'Checkout was cancelled. Nothing was charged.',
};

/** One-time notice when Stripe sends someone back (/?billing=success|cancel|portal). */
export const BillingNotice: React.FC = () => {
  const { refresh } = usePro();
  const { setActiveView } = useRoster();
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      const k = url.searchParams.get('billing');
      if (!k) return;
      setMsg(BILLING_NOTICES[k] ?? null);
      track('pro_return', { props: { result: k } });
      if (k === 'success') {
        refresh(true);
        setTimeout(() => refresh(true), 4000); // Stripe can take a moment to mark it active
        setActiveView('pro');
      }
      url.searchParams.delete('billing');
      window.history.replaceState(null, '', url.pathname + (url.search || '') + url.hash);
    } catch {
      // ignore
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!msg) return null;
  return (
    <div role="status" className="rounded-xl border border-gold/50 bg-gold/10 px-4 py-3 flex items-start justify-between gap-3 text-[14px] text-ink">
      <span className="flex items-center gap-2">
        <Crown className="w-4 h-4 text-gold shrink-0" aria-hidden /> {msg}
      </span>
      <button type="button" aria-label="Dismiss" onClick={() => setMsg(null)} className="text-muted hover:text-ink">
        <X className="w-4 h-4" />
      </button>
    </div>
  );
};
