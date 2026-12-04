/**
 * Blind-bid guide for dynasty and keeper leagues (League → Free agents): what your league has actually paid for
 * players of similar value, and the league's bidding rules.
 *
 * MFL: winning blind bids (BBID_WAIVER) this season and last; losing bids aren't published. In salary-cap leagues
 *      the bid usually becomes the player's salary, so amounts are absolute dollars, floored at the league minimum.
 * Sleeper: FAAB claims (winning and losing), priced as a share of the bidder's remaining budget.
 * Players are compared on today's Futures Value.
 */
import { fetchJson } from '../http';
import { nflState } from '../sources/weekly';
import type { MasterPlayer, RosterEvaluationResult } from '../../src/types';

export interface BidSuggestion {
  low: number;
  high: number;
  comps: { name: string; bid: number; date: string }[];
}
export interface BlindBidGuide {
  kind: 'salary' | 'faab';
  minimum: number;
  increment: number;
  my_balance: number | null;
  claims: number;
  top_bids: { name: string; bid: number; date: string; team: string }[];
  balances: { team: string; balance: number; mine: boolean }[];
  suggestions: Record<string, BidSuggestion>;
  notes: string[];
}

const asArray = <T>(v: T | T[] | undefined | null): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
const q = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return 0;
  const i = (s.length - 1) * p;
  return s[Math.floor(i)] + (s[Math.ceil(i)] - s[Math.floor(i)]) * (i - Math.floor(i));
};
const cache = new Map<string, { at: number; p: Promise<unknown> }>();
function cached<T>(key: string, ttl: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.p as Promise<T>;
  const p = fn().catch((e) => {
    cache.delete(key);
    throw e;
  });
  cache.set(key, { at: Date.now(), p });
  return p;
}

/** Every player we can value in this evaluation, by the platform's id. */
function valueIndex(ev: RosterEvaluationResult) {
  const m = new Map<string, MasterPlayer>();
  const add = (p: MasterPlayer) => m.set(p.id, p);
  ev.players.forEach(add);
  (ev.free_agents || []).forEach(add);
  for (const t of ev.league_teams || []) [...t.starters, ...t.bench, ...(t.reserves || [])].forEach(add);
  return m;
}

interface Claim {
  id: string;
  name: string;
  value: number;
  bid: number;
  share: number | null;
  date: string;
  team: string;
}

function suggest(fa: MasterPlayer, wins: Claim[], kind: 'salary' | 'faab', min: number, inc: number, myBalance: number | null): BidSuggestion | null {
  const v = Math.max(1, fa.market_value);
  const comps = wins
    .filter((c) => c.value > 0)
    .map((c) => ({ c, d: Math.abs(Math.log(c.value) - Math.log(v)) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 6)
    .map((e) => e.c);
  if (comps.length < 3) return null;
  let low: number;
  let high: number;
  if (kind === 'faab' && myBalance != null) {
    const sh = comps.map((c) => c.share ?? 0);
    low = q(sh, 0.5) * myBalance;
    high = q(sh, 0.85) * myBalance;
  } else {
    const amt = comps.map((c) => c.bid);
    low = q(amt, 0.5);
    high = q(amt, 0.85);
  }
  const round = (x: number) => Math.max(min, Math.round(x / inc) * inc);
  low = round(low);
  high = Math.max(low, round(high));
  if (myBalance != null) high = Math.min(high, Math.max(min, myBalance));
  return { low: Math.min(low, high), high, comps: comps.slice(0, 3).map((c) => ({ name: c.name, bid: c.bid, date: c.date })) };
}

async function mflGuide(ev: RosterEvaluationResult, leagueId: string): Promise<BlindBidGuide | null> {
  const state = await nflState();
  const seasons = [state.season, state.season - 1];
  const lg = await cached(`bb-lg-${leagueId}`, 30 * 60_000, () => fetchJson<any>(`https://api.myfantasyleague.com/${state.season}/export?TYPE=league&L=${leagueId}&JSON=1`));
  const L = lg?.league;
  if (!L || !/BBID/i.test(String(L.currentWaiverType || ''))) return null;
  const min = Number(L.bbidMinimum) || 1;
  const inc = Number(L.bbidIncrement) || 1;
  const franchises = asArray<any>(L.franchises?.franchise);
  const names = new Map(franchises.map((f) => [String(f.id), String(f.name)]));
  const balances = franchises
    .map((f) => ({ id: String(f.id), team: String(f.name), balance: Number(f.bbidAvailableBalance) }))
    .filter((b) => Number.isFinite(b.balance));
  const me = ev.roster.franchise_id;
  const idx = valueIndex(ev);
  // Names for players nobody rosters now (dropped since they were claimed).
  const plist = await cached(`bb-players-${state.season}`, 24 * 3600_000, () => fetchJson<any>(`https://api.myfantasyleague.com/${state.season}/export?TYPE=players&JSON=1`)).catch(() => null);
  const mflNames = new Map(asArray<any>(plist?.players?.player).map((p) => [String(p.id), String(p.name).split(', ').reverse().join(' ')]));
  const wins: Claim[] = [];
  for (const yr of seasons) {
    const tx = await cached(`bb-tx-${leagueId}-${yr}`, yr === state.season ? 30 * 60_000 : 24 * 3600_000, () =>
      fetchJson<any>(`https://api.myfantasyleague.com/${yr}/export?TYPE=transactions&L=${leagueId}&TRANS_TYPE=BBID_WAIVER&JSON=1`)
    ).catch(() => null);
    for (const t of asArray<any>(tx?.transactions?.transaction)) {
      const m = String(t.transaction || '').match(/^(\d+),\|([\d.]+)\|/);
      if (!m) continue;
      const p = idx.get(m[1]);
      wins.push({
        id: m[1],
        name: p?.full_name ?? mflNames.get(m[1]) ?? `Player ${m[1]}`,
        value: p?.market_value ?? 0,
        bid: Number(m[2]),
        share: null,
        date: new Date(Number(t.timestamp) * 1000).toISOString().slice(0, 10),
        team: names.get(String(t.franchise)) ?? `Team ${t.franchise}`,
      });
    }
  }
  const myBalance = balances.find((b) => b.id === me)?.balance ?? null;
  const suggestions: Record<string, BidSuggestion> = {};
  for (const fa of (ev.free_agents || []).slice(0, 60)) {
    const s = suggest(fa, wins, 'salary', min, inc, myBalance);
    if (s) suggestions[fa.id] = s;
  }
  const capLeague = !!(ev.settings as any)?.salary_cap?.cap;
  return {
    kind: 'salary',
    minimum: min,
    increment: inc,
    my_balance: myBalance,
    claims: wins.length,
    top_bids: [...wins].sort((a, b) => b.bid - a.bid).slice(0, 5).map((c) => ({ name: c.name, bid: c.bid, date: c.date, team: c.team })),
    balances: balances.map((b) => ({ team: b.team, balance: b.balance, mine: b.id === me })).sort((a, b) => b.balance - a.balance),
    suggestions,
    notes: [
      `Minimum bid $${min}, in steps of $${inc}.`,
      ...(capLeague ? ['In your league a winning bid usually becomes his salary, so it counts against your cap every year of his contract.'] : []),
      'MFL only publishes winning bids, so these ranges show what won, not what lost.',
    ],
  };
}

async function sleeperGuide(ev: RosterEvaluationResult, leagueId: string): Promise<BlindBidGuide | null> {
  const budget = ev.settings?.faab_budget;
  if (budget == null) return null;
  const S = 'https://api.sleeper.app/v1';
  const state = await nflState();
  const [rosters, users] = await Promise.all([fetchJson<any[]>(`${S}/league/${leagueId}/rosters`), fetchJson<any[]>(`${S}/league/${leagueId}/users`)]);
  const userName = new Map((users || []).map((u: any) => [String(u.user_id), String(u.metadata?.team_name || u.display_name || 'Team')]));
  const teamName = new Map((rosters || []).map((r: any) => [String(r.roster_id), userName.get(String(r.owner_id)) ?? `Team ${r.roster_id}`]));
  const balances = (rosters || []).map((r: any) => ({ id: String(r.roster_id), balance: budget - (Number(r.settings?.waiver_budget_used) || 0) }));
  const idx = valueIndex(ev);
  const spent = new Map<string, number>();
  const wins: Claim[] = [];
  for (let w = 1; w <= Math.min(18, state.week); w++) {
    const txs = await cached(`bb-sl-${leagueId}-${w}`, w < state.week ? 6 * 3600_000 : 10 * 60_000, () => fetchJson<any[]>(`${S}/league/${leagueId}/transactions/${w}`)).catch(() => []);
    const run: [string, number][] = [];
    for (const t of (txs || []).filter((t: any) => t.type === 'waiver' && t.status === 'complete').sort((a: any, b: any) => (a.status_updated ?? 0) - (b.status_updated ?? 0))) {
      const pid = Object.keys(t.adds || {})[0];
      if (!pid) continue;
      const roster = String(t.adds[pid]);
      const bid = Number(t.settings?.waiver_bid) || 0;
      const before = budget - (spent.get(roster) || 0);
      const p = idx.get(pid);
      wins.push({ id: pid, name: p?.full_name ?? pid, value: p?.market_value ?? 0, bid, share: before > 0 ? Math.min(1, bid / before) : 0, date: `week ${w}`, team: teamName.get(roster) ?? roster });
      run.push([roster, bid]);
    }
    for (const [r, b] of run) spent.set(r, (spent.get(r) || 0) + b);
  }
  const me = ev.roster.franchise_id;
  const myBalance = balances.find((b) => b.id === me)?.balance ?? null;
  const suggestions: Record<string, BidSuggestion> = {};
  for (const fa of (ev.free_agents || []).slice(0, 60)) {
    const s = suggest(fa, wins.filter((c) => c.bid > 0), 'faab', 0, 1, myBalance);
    if (s) suggestions[fa.id] = s;
  }
  return {
    kind: 'faab',
    minimum: 0,
    increment: 1,
    my_balance: myBalance,
    claims: wins.length,
    top_bids: [...wins].sort((a, b) => b.bid - a.bid).slice(0, 5).map((c) => ({ name: c.name, bid: c.bid, date: c.date, team: c.team })),
    balances: balances.map((b) => ({ team: teamName.get(b.id) ?? b.id, balance: b.balance, mine: b.id === me })).sort((a, b) => b.balance - a.balance),
    suggestions,
    notes: ['Ranges come from the share of remaining budget your league paid for players of similar value, applied to your budget.'],
  };
}

export async function buildBlindBidGuide(ev: RosterEvaluationResult, platform: string, leagueId: string): Promise<BlindBidGuide | null> {
  if (platform === 'mfl') return mflGuide(ev, leagueId);
  if (platform === 'sleeper') return sleeperGuide(ev, leagueId);
  return null;
}
