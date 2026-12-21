import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, Mail } from 'lucide-react';
import { apiGet, apiPost } from '../lib/api';
import { track } from '../lib/track';
import { useAccount } from '../context/AccountContext';
import { useRoster, type SavedLeague } from '../context/RosterContext';
import { usePro } from '../context/ProContext';

interface LeagueInfo {
  platform: string;
  league_id: string;
  team: string;
  user: string;
  name: string;
}
interface Prefs {
  newsletter: boolean;
  league: boolean;
  alerts: boolean;
  alerts_scope: 'mine' | 'all';
  league_info: LeagueInfo | null;
}

export const AFTER_SIGNIN_KEY = 'df_after_signin';
const PLATFORM_NAME: Record<string, string> = { sleeper: 'Sleeper', mfl: 'MFL', espn: 'ESPN', fleaflicker: 'Fleaflicker', yahoo: 'Yahoo' };

const Toggle: React.FC<{ id: string; checked: boolean; onChange: (v: boolean) => void; title: string; children: React.ReactNode; disabled?: boolean }> = ({
  id,
  checked,
  onChange,
  title,
  children,
  disabled,
}) => (
  <div className="flex items-start gap-3 py-4 border-t border-line first:border-t-0">
    <input id={id} type="checkbox" className="mt-1 w-5 h-5 accent-[var(--gold)] shrink-0" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    <div className="space-y-1 min-w-0 flex-1">
      <label htmlFor={id} className="font-semibold text-ink block cursor-pointer">
        {title}
      </label>
      <div className="text-[14px] text-muted space-y-2">{children}</div>
    </div>
  </div>
);

export const SignInForEmail: React.FC<{ returnTo?: 'email' | 'pro'; blurb?: string }> = ({ returnTo = 'email', blurb }) => {
  const { available, signIn } = useAccount();
  const [addr, setAddr] = useState('');
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!available) return <p className="text-muted">Accounts aren’t switched on for this server yet.</p>;
  return (
    <form
      className="rounded-xl border border-line p-5 space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setErr(null);
        try {
          try {
            localStorage.setItem(AFTER_SIGNIN_KEY, returnTo);
          } catch {
            // ignore
          }
          await signIn(addr);
          setSent(true);
        } catch (x: any) {
          setErr(x.message);
        }
      }}
    >
      <p className="text-[14px]">{blurb ?? 'Sign in to choose which emails you get.'} We’ll email you a link; no password.</p>
      {sent ? (
        <p className="text-[14px] font-semibold text-up" role="status">
          Check your email for the sign-in link. It brings you back here.
        </p>
      ) : (
        <div className="flex flex-col sm:flex-row gap-2">
          <input type="email" required value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="you@example.com" className="field flex-1" aria-label="Email" />
          <button type="submit" className="btn-primary shrink-0">
            Email me a link
          </button>
        </div>
      )}
      {err && (
        <p role="alert" className="text-[13px] text-down">
          {err}
        </p>
      )}
      {returnTo === 'email' && (
        <p className="text-[12px] text-muted">Just want the newsletter? Use the sign-up box on the home page; no account needed.</p>
      )}
    </form>
  );
};

const keyOf = (l: { platform: string; league_id: string }) => `${l.platform}:${l.league_id}`;

/** Email settings: newsletter, the weekly league email (which league and team) and breaking alerts. */
export const EmailSettingsScreen: React.FC = () => {
  const { email } = useAccount();
  const { syncHistory, evaluation, setActiveView } = useRoster();
  const { config: billing, isPro } = usePro();
  const leagueLocked = !!billing?.paywall_on && !isPro;
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [saved, setSaved] = useState<Prefs | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'saving' | 'error'>('loading');
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!email) return;
    setState('loading');
    apiGet<Prefs>('/api/email/prefs')
      .then((p) => {
        setPrefs(p);
        setSaved(p);
        setState('ready');
      })
      .catch((e) => {
        setMsg(e.message);
        setState('error');
      });
  }, [email]);

  // Leagues you can pick for the league email: your saved leagues, with the loaded one's team filled in.
  const leagues: LeagueInfo[] = useMemo(() => {
    const cur = evaluation?.roster;
    const out = new Map<string, LeagueInfo>();
    syncHistory.forEach((h: SavedLeague) => {
      const loaded = cur && cur.external_league_id === h.league_id ? cur : null;
      out.set(keyOf(h), {
        platform: h.platform,
        league_id: h.league_id,
        team: (loaded?.franchise_id || h.franchise_id || '') as string,
        user: h.username || '',
        name: [h.league_name, h.team_name].filter(Boolean).join(' · ') || `${PLATFORM_NAME[h.platform] ?? h.platform} ${h.league_id}`,
      });
    });
    if (prefs?.league_info && !out.has(keyOf(prefs.league_info))) out.set(keyOf(prefs.league_info), prefs.league_info);
    return [...out.values()];
  }, [syncHistory, evaluation, prefs?.league_info]);

  if (!email)
    return (
      <article className="space-y-5">
        <Header />
        <SignInForEmail />
      </article>
    );

  const set = (patch: Partial<Prefs>) => {
    setMsg(null);
    setPrefs((p) => (p ? { ...p, ...patch } : p));
  };
  const dirty = JSON.stringify(prefs) !== JSON.stringify(saved);

  const save = () => {
    if (!prefs) return;
    let next = prefs;
    if (next.league && !next.league_info && leagues[0]) next = { ...next, league_info: leagues[0] };
    setState('saving');
    setMsg(null);
    apiPost<Prefs>('/api/email/prefs', next)
      .then((p) => {
        setPrefs(p);
        setSaved(p);
        setState('ready');
        setMsg('Saved.');
        track('email_prefs_saved', { props: { newsletter: p.newsletter, league: p.league, alerts: p.alerts, scope: p.alerts_scope } });
      })
      .catch((e) => {
        setState('ready');
        setMsg(e.message);
      });
  };

  return (
    <article className="space-y-5">
      <Header />
      <p className="text-[14px] text-muted">
        Emails go to <span className="font-semibold text-ink">{email}</span>. Every email also has a link to change these or unsubscribe.
      </p>

      {state === 'loading' && (
        <p className="text-muted flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading your settings…
        </p>
      )}
      {state === 'error' && !prefs && (
        <p role="alert" className="text-down">
          {msg}
        </p>
      )}

      {prefs && (
        <div className="rounded-xl border border-line bg-card px-5">
          <Toggle id="em-newsletter" title="Newsletter" checked={prefs.newsletter} onChange={(v) => set({ newsletter: v })}>
            <p>Tuesday and Thursday mornings: who’s rising and falling, trades worth making and the news that moves values.</p>
          </Toggle>

          <Toggle
            id="em-league"
            title="Your league this week"
            checked={prefs.league}
            disabled={!leagues.length || (leagueLocked && !prefs.league)}
            onChange={(v) => set({ league: v, league_info: v ? prefs.league_info ?? leagues[0] ?? null : prefs.league_info })}
          >
            <p>Wednesday mornings: your best lineup, close calls, waiver adds, players to drop and a trade idea for your team.</p>
            {leagueLocked && !prefs.league ? (
              <p className="text-[13px]">
                Part of{' '}
                <button type="button" className="underline underline-offset-2 font-semibold text-ink" onClick={() => setActiveView('pro')}>
                  Chase Rings Pro
                </button>
                .
              </p>
            ) : !leagues.length ? (
              <p className="text-[13px]">Load your league first (Connect), then come back to switch this on.</p>
            ) : (
              prefs.league && (
                <div className="space-y-1">
                  <label htmlFor="em-league-pick" className="text-[13px] font-semibold text-muted block">
                    Which league
                  </label>
                  <select
                    id="em-league-pick"
                    className="field"
                    value={prefs.league_info ? keyOf(prefs.league_info) : ''}
                    onChange={(e) => set({ league_info: leagues.find((l) => keyOf(l) === e.target.value) ?? null })}
                  >
                    {leagues.map((l) => (
                      <option key={keyOf(l)} value={keyOf(l)}>
                        {l.name} ({PLATFORM_NAME[l.platform] ?? l.platform})
                      </option>
                    ))}
                  </select>
                  {prefs.league_info && (prefs.league_info.platform === 'espn' || prefs.league_info.platform === 'mfl') && (
                    <p className="text-[12px]">Private ESPN and MFL leagues need a login we don’t keep, so this works for public leagues only for now.</p>
                  )}
                </div>
              )
            )}
          </Toggle>

          <Toggle id="em-alerts" title="Breaking alerts" checked={prefs.alerts} onChange={(v) => set({ alerts: v })}>
            <p>When a player is traded, released, put on IR or ruled out: what happened and what it does to his value.</p>
            {prefs.alerts && (
              <fieldset className="flex flex-wrap gap-x-5 gap-y-1 text-[14px] text-ink">
                <legend className="sr-only">Which players</legend>
                <label className="flex items-center gap-2">
                  <input type="radio" name="em-scope" checked={prefs.alerts_scope === 'mine'} onChange={() => set({ alerts_scope: 'mine' })} className="accent-[var(--gold)]" />
                  Only players on my teams
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" name="em-scope" checked={prefs.alerts_scope === 'all'} onChange={() => set({ alerts_scope: 'all' })} className="accent-[var(--gold)]" />
                  Any big-name player
                </label>
              </fieldset>
            )}
          </Toggle>
        </div>
      )}

      {prefs && (
        <div className="flex items-center gap-3">
          <button type="button" className="btn-primary" disabled={!dirty || state === 'saving'} onClick={save}>
            {state === 'saving' && <Loader2 className="w-4 h-4 animate-spin" />}
            {state === 'saving' ? 'Saving' : 'Save'}
          </button>
          {msg && (
            <span role="status" className={`text-[14px] ${msg === 'Saved.' ? 'text-up font-semibold' : 'text-down'}`}>
              {msg}
            </span>
          )}
        </div>
      )}
    </article>
  );
};

const Header: React.FC = () => (
  <header className="space-y-1">
    <h1 className="display text-[36px] text-ink uppercase flex items-center gap-3">
      <Mail className="w-7 h-7 text-gold" aria-hidden /> Email settings
    </h1>
  </header>
);
