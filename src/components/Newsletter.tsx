import React, { useEffect, useState } from 'react';
import { Mail, X } from 'lucide-react';
import { apiPost } from '../lib/api';
import { track } from '../lib/track';
import { useAccount } from '../context/AccountContext';

/** Newsletter sign-up: one email field. We send a confirm link; nothing is added until it's clicked. */
export const NewsletterSignup: React.FC<{ source: string; className?: string }> = ({ source, className }) => {
  const { email: accountEmail } = useAccount();
  const [email, setEmail] = useState(accountEmail ?? '');
  const [website, setWebsite] = useState(''); // honeypot, hidden from people
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (accountEmail && !email) setEmail(accountEmail);
  }, [accountEmail]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setState('sending');
    setError(null);
    apiPost('/api/newsletter/subscribe', { email, source, website })
      .then(() => {
        setState('sent');
        track('newsletter_signup', { props: { source } });
      })
      .catch((err) => {
        setError(err.message || 'Couldn’t sign you up. Try again in a minute.');
        setState('idle');
      });
  };

  return (
    <section className={className ?? 'rounded-xl border border-line bg-paper p-5 space-y-3'} aria-labelledby={`nl-${source}`}>
      <div className="space-y-1">
        <h2 id={`nl-${source}`} className="display text-[22px] text-ink uppercase flex items-center gap-2">
          <Mail className="w-5 h-5 text-gold" aria-hidden /> The Chase Rings newsletter
        </h2>
        <p className="text-[14px] text-muted">
          Twice a week: who’s rising and falling, trades worth making and the news that moves values. Free, and one click to leave.
        </p>
      </div>
      {state === 'sent' ? (
        <p className="text-[14px] font-semibold text-ink" role="status">
          Check your inbox: we sent a link to confirm. It can take a minute, and may land in Promotions.
        </p>
      ) : (
        <form onSubmit={submit} className="flex flex-col sm:flex-row gap-2">
          <label htmlFor={`nl-email-${source}`} className="sr-only">
            Email
          </label>
          <input
            id={`nl-email-${source}`}
            type="email"
            required
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="field flex-1"
          />
          <input
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            aria-hidden
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
            className="hidden"
          />
          <button type="submit" className="btn-primary whitespace-nowrap" disabled={state === 'sending' || !email.trim()}>
            {state === 'sending' ? 'Sending…' : 'Sign me up'}
          </button>
        </form>
      )}
      {error && (
        <p className="text-[13px] text-red-700" role="alert">
          {error}
        </p>
      )}
    </section>
  );
};

const NOTICES: Record<string, string> = {
  confirmed: 'You’re subscribed. The next newsletter comes Tuesday morning.',
  unsubscribed: 'You’re unsubscribed. You won’t get the newsletter any more.',
  expired: 'That link has expired or isn’t valid. Sign up again below and we’ll send a fresh one.',
  error: 'Something went wrong on our side. Try the link again in a few minutes.',
};

/** Shown once after a confirm or unsubscribe link brings someone back to the site (/?newsletter=…). */
export const NewsletterNotice: React.FC = () => {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      const k = url.searchParams.get('newsletter');
      if (!k) return;
      setMsg(NOTICES[k] ?? null);
      track('newsletter_link', { props: { result: k } });
      url.searchParams.delete('newsletter');
      window.history.replaceState(null, '', url.pathname + (url.search || '') + url.hash);
    } catch {
      // ignore
    }
  }, []);
  if (!msg) return null;
  return (
    <div role="status" className="rounded-xl border border-gold/50 bg-gold/10 px-4 py-3 flex items-start justify-between gap-3 text-[14px] text-ink">
      <span className="flex items-center gap-2">
        <Mail className="w-4 h-4 text-gold shrink-0" aria-hidden /> {msg}
      </span>
      <button type="button" aria-label="Dismiss" onClick={() => setMsg(null)} className="text-muted hover:text-ink">
        <X className="w-4 h-4" />
      </button>
    </div>
  );
};
