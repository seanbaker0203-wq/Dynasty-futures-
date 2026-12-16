/**
 * Email settings for signed-in users, kept in Resend (no database change, no service key needed):
 *   - Three Resend Topics: Newsletter (opt-in by default), League email and Breaking alerts (opt-out by default).
 *     Topics also appear on Resend's own unsubscribe page, so people can manage them from any email.
 *   - Contact properties for the league email: platform, league ID, team, league name, and the alerts scope.
 * Topics and properties are created on first use if they don't exist yet.
 */
import { resendCall } from './newsletter';

export type TopicKey = 'newsletter' | 'league' | 'alerts';
const TOPICS: Record<TopicKey, { name: string; description: string; default_subscription: 'opt_in' | 'opt_out' }> = {
  newsletter: {
    name: 'Newsletter',
    description: 'Tuesday and Thursday: values, trades worth making and the news that moves them.',
    default_subscription: 'opt_in',
  },
  league: { name: 'League email', description: 'Wednesday: your lineup, adds and a trade idea for your league.', default_subscription: 'opt_out' },
  alerts: { name: 'Breaking alerts', description: 'Trades, injuries and depth-chart news as it happens.', default_subscription: 'opt_out' },
};
const PROPS = ['league_platform', 'league_id', 'league_team', 'league_user', 'league_name', 'alerts_scope'] as const;

export interface EmailPrefs {
  newsletter: boolean;
  league: boolean;
  alerts: boolean;
  alerts_scope: 'mine' | 'all';
  league_info: { platform: string; league_id: string; team: string; user: string; name: string } | null;
}

let topicIds: Promise<Record<TopicKey, string>> | null = null;
function ensureTopics(): Promise<Record<TopicKey, string>> {
  if (!topicIds)
    topicIds = (async () => {
      const list = await resendCall('GET', '/topics?limit=100');
      if (!list.ok) throw new Error(`topics list ${list.status}`);
      const have = new Map<string, string>((list.json?.data ?? []).map((t: any) => [String(t.name), String(t.id)]));
      const out = {} as Record<TopicKey, string>;
      for (const [k, t] of Object.entries(TOPICS) as [TopicKey, (typeof TOPICS)[TopicKey]][]) {
        let id = have.get(t.name);
        if (!id) {
          const made = await resendCall('POST', '/topics', { ...t, visibility: 'public' });
          if (!made.ok) throw new Error(`topic create ${made.status} ${made.text.slice(0, 120)}`);
          id = String(made.json.id);
        }
        out[k] = id;
      }
      return out;
    })().catch((e) => {
      topicIds = null; // try again next time
      throw e;
    });
  return topicIds;
}

let propsReady: Promise<void> | null = null;
function ensureProps(): Promise<void> {
  if (!propsReady)
    propsReady = (async () => {
      const list = await resendCall('GET', '/contact-properties?limit=100');
      if (!list.ok) throw new Error(`properties list ${list.status}`);
      const have = new Set<string>((list.json?.data ?? []).map((p: any) => String(p.key)));
      for (const key of PROPS)
        if (!have.has(key)) {
          const made = await resendCall('POST', '/contact-properties', { key, type: 'string', fallback_value: '' });
          if (!made.ok) throw new Error(`property create ${key} ${made.status} ${made.text.slice(0, 120)}`);
        }
    })().catch((e) => {
      propsReady = null;
      throw e;
    });
  return propsReady;
}

const contactPath = (email: string) => `/contacts/${encodeURIComponent(email)}`;

export async function getPrefs(email: string): Promise<EmailPrefs> {
  const ids = await ensureTopics();
  const empty: EmailPrefs = { newsletter: false, league: false, alerts: false, alerts_scope: 'mine', league_info: null };
  const c = await resendCall('GET', contactPath(email));
  if (c.status === 404) return empty;
  if (!c.ok) throw new Error(`contact ${c.status}`);
  const contact = c.json ?? {};
  if (contact.unsubscribed) return { ...empty, ...leagueFrom(contact.properties) };
  const t = await resendCall('GET', `${contactPath(email)}/topics?limit=100`);
  const subs = new Map<string, string>((t.ok ? t.json?.data ?? [] : []).map((x: any) => [String(x.id), String(x.subscription)]));
  const on = (k: TopicKey) => (subs.get(ids[k]) ?? TOPICS[k].default_subscription) === 'opt_in';
  return { newsletter: on('newsletter'), league: on('league'), alerts: on('alerts'), ...leagueFrom(contact.properties) };
}

function leagueFrom(p: any): Pick<EmailPrefs, 'alerts_scope' | 'league_info'> {
  const v = (k: string) => {
    const x = p?.[k];
    return typeof x === 'object' && x ? String(x.value ?? '') : String(x ?? '');
  };
  return {
    alerts_scope: v('alerts_scope') === 'all' ? 'all' : 'mine',
    league_info: v('league_id')
      ? { platform: v('league_platform'), league_id: v('league_id'), team: v('league_team'), user: v('league_user'), name: v('league_name') }
      : null,
  };
}

const PLATFORMS = new Set(['sleeper', 'mfl', 'espn', 'fleaflicker', 'yahoo']);
const clip = (x: unknown, n: number) => String(x ?? '').trim().slice(0, n);

export function cleanPrefs(b: any): EmailPrefs | null {
  if (!b || typeof b !== 'object') return null;
  const li = b.league_info;
  const league_info =
    li && PLATFORMS.has(String(li.platform)) && clip(li.league_id, 40)
      ? { platform: String(li.platform), league_id: clip(li.league_id, 40), team: clip(li.team, 40), user: clip(li.user, 60), name: clip(li.name, 80) }
      : null;
  const prefs: EmailPrefs = {
    newsletter: !!b.newsletter,
    league: !!b.league && !!league_info,
    alerts: !!b.alerts,
    alerts_scope: b.alerts_scope === 'all' ? 'all' : 'mine',
    league_info,
  };
  return prefs;
}

export async function savePrefs(email: string, prefs: EmailPrefs): Promise<EmailPrefs> {
  const [ids] = await Promise.all([ensureTopics(), ensureProps()]);
  const li = prefs.league_info;
  const properties = {
    league_platform: li?.platform ?? '',
    league_id: li?.league_id ?? '',
    league_team: li?.team ?? '',
    league_user: li?.user ?? '',
    league_name: li?.name ?? '',
    alerts_scope: prefs.alerts_scope,
  };
  // Signed in through Supabase, so the address is already verified: no confirm email needed here.
  const anyOn = prefs.newsletter || prefs.league || prefs.alerts;
  const patch = await resendCall('PATCH', contactPath(email), { properties, ...(anyOn ? { unsubscribed: false } : {}) });
  if (patch.status === 404) {
    const segment = (process.env.RESEND_NEWSLETTER_SEGMENT_ID || '').trim();
    const made = await resendCall('POST', '/contacts', {
      email,
      unsubscribed: false,
      properties,
      ...(segment ? { segments: [{ id: segment }] } : {}),
    });
    if (!made.ok) throw new Error(`contact create ${made.status} ${made.text.slice(0, 160)}`);
  } else if (!patch.ok) throw new Error(`contact update ${patch.status} ${patch.text.slice(0, 160)}`);

  const sub = (on: boolean) => (on ? 'opt_in' : 'opt_out');
  const t = await resendCall('PATCH', `${contactPath(email)}/topics`, [
    { id: ids.newsletter, subscription: sub(prefs.newsletter) },
    { id: ids.league, subscription: sub(prefs.league) },
    { id: ids.alerts, subscription: sub(prefs.alerts) },
  ]);
  if (!t.ok) throw new Error(`topics update ${t.status} ${t.text.slice(0, 160)}`);
  return prefs;
}

/** Newsletter-only changes from the confirm and unsubscribe links. */
export async function setNewsletterTopic(email: string, on: boolean) {
  const ids = await ensureTopics();
  return resendCall('PATCH', `${contactPath(email)}/topics`, [{ id: ids.newsletter, subscription: on ? 'opt_in' : 'opt_out' }]);
}
