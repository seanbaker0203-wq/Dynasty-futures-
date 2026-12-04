/**
 * FAAB guide from the league's own bidding: every waiver claim this season (winning and losing bids), what share of
 * the bidder's remaining budget it took, and how good the player looked that week (his projection, scored with the
 * league's rules). A free agent's suggested bid comes from the league's winning bids on comparable players, applied
 * to your remaining budget, and capped just above the biggest budget left among your rivals.
 *
 * Sleeper today (its transactions include losing bids). Other platforms keep the rule-of-thumb guide.
 */
import { fetchJson } from '../http';
import { weeklyProjections, nflState } from '../sources/weekly';
import { playerDirectory } from '../players';
import { scorerFor } from './scoring';
import type { LeagueSettings, RosterEvaluationResult } from '../../src/types';
import { valueStore } from '../values';
import { PRO_TEAM } from '../leagues/espn';

interface Claim {
  week: number;
  roster: string;
  team: string;
  player_id: string;
  name: string;
  pos: string;
  bid: number;
  won: boolean;
  share: number; // bid / bidder's remaining budget at the time
  proj: number; // his projected points that week, league scoring
}
export interface FaabSuggestion {
  low: number;
  high: number;
  basis: 'league' | 'rule';
  comps: { name: string; pos: string; bid: number; week: number }[];
  note: string | null;
}
export interface FaabGuide {
  budget: number;
  remaining: number;
  claims: number;
  contested: number;
  median_winning_share: number | null;
  top_bids: { name: string; pos: string; bid: number; week: number; team: string }[];
  budgets: { team: string; remaining: number; mine: boolean }[];
  suggestions: Record<string, FaabSuggestion>;
  note: string | null;
}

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
const quantile = (xs: number[], q: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * q;
  return s[Math.floor(i)] + (s[Math.ceil(i)] - s[Math.floor(i)]) * (i - Math.floor(i));
};

async function sleeperClaims(leagueId: string, settings: LeagueSettings, budget: number) {
  const S = 'https://api.sleeper.app/v1';
  const state = await nflState();
  const [rosters, users] = await Promise.all([
    cached(`faab-r-${leagueId}`, 10 * 60_000, () => fetchJson<any[]>(`${S}/league/${leagueId}/rosters`)),
    cached(`faab-u-${leagueId}`, 60 * 60_000, () => fetchJson<any[]>(`${S}/league/${leagueId}/users`)),
  ]);
  const userName = new Map((users || []).map((u: any) => [String(u.user_id), String(u.metadata?.team_name || u.display_name || 'Team')]));
  const teamName = new Map((rosters || []).map((r: any) => [String(r.roster_id), userName.get(String(r.owner_id)) ?? `Team ${r.roster_id}`]));
  const remainingNow = new Map((rosters || []).map((r: any) => [String(r.roster_id), budget - (Number(r.settings?.waiver_budget_used) || 0)]));
  const weeks = Math.max(1, Math.min(18, state.week));
  const txs = await Promise.all(
    Array.from({ length: weeks }, (_, i) =>
      cached(`faab-t-${leagueId}-${i + 1}`, i + 1 < weeks ? 6 * 3600_000 : 10 * 60_000, () => fetchJson<any[]>(`${S}/league/${leagueId}/transactions/${i + 1}`)).catch(() => [])
    )
  );
  const score = scorerFor(settings);
  const spent = new Map<string, number>();
  const claims: Claim[] = [];
  for (let i = 0; i < txs.length; i++) {
    const week = i + 1;
    const proj = await weeklyProjections(state.season, week).catch(() => null);
    // Losing bids first within a run, then winners, so "remaining at the time" is before this run's spending.
    const list = (txs[i] || []).filter((t: any) => t.type === 'waiver' && (t.status === 'complete' || t.status === 'failed')).sort((a: any, b: any) => (a.status_updated ?? 0) - (b.status_updated ?? 0));
    const runSpend: [string, number][] = [];
    for (const t of list) {
      const pid = Object.keys(t.adds || {})[0];
      if (!pid) continue;
      const roster = String(t.adds[pid] ?? t.roster_ids?.[0]);
      const bid = Number(t.settings?.waiver_bid) || 0;
      const before = budget - (spent.get(roster) || 0);
      const d = playerDirectory.get(pid) as any;
      const pos = /^[A-Z]{2,3}$/.test(pid) ? 'DEF' : String(d?.position || '');
      const pr = proj?.get(pid);
      claims.push({
        week,
        roster,
        team: teamName.get(roster) ?? `Team ${roster}`,
        player_id: pid,
        name: d?.full_name || pr?.name || pid,
        pos,
        bid,
        won: t.status === 'complete',
        share: before > 0 ? Math.min(1, bid / before) : 0,
        proj: pr ? Math.round(score(pos, pr) * 10) / 10 : 0,
      });
      if (t.status === 'complete') runSpend.push([roster, bid]);
    }
    for (const [r, b] of runSpend) spent.set(r, (spent.get(r) || 0) + b);
  }
  return { claims, remainingNow, teamName, week: state.week, season: state.season };
}

async function espnClaims(leagueId: string, settings: LeagueSettings, budget: number, cookies?: { espn_s2?: string; swid?: string }) {
  const state = await nflState();
  const base = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${state.season}/segments/0/leagues/${leagueId}`;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (cookies?.espn_s2 && cookies?.swid) headers.Cookie = `espn_s2=${cookies.espn_s2.trim()}; SWID=${cookies.swid.trim().replace(/^\{?/, '{').replace(/\}?$/, '}')}`;
  const league = await cached(`faab-espn-${leagueId}`, 10 * 60_000, () => fetchJson<any>(`${base}?view=mTeam`, { headers, timeoutMs: 20000 }));
  const teamName = new Map<string, string>(
    (league?.teams || []).map((t: any) => [String(t.id), String(t.name || `${t.location ?? ''} ${t.nickname ?? ''}`).trim() || `Team ${t.id}`])
  );
  const remainingNow = new Map<string, number>((league?.teams || []).map((t: any) => [String(t.id), budget - (Number(t.transactionCounter?.acquisitionBudgetSpent) || 0)]));
  const weeks = Math.max(1, Math.min(18, state.week));
  const txs = await Promise.all(
    Array.from({ length: weeks }, (_, i) =>
      cached(`faab-espn-t-${leagueId}-${i + 1}`, i + 1 < weeks ? 6 * 3600_000 : 10 * 60_000, () =>
        fetchJson<any>(`${base}?view=mTransactions2&scoringPeriodId=${i + 1}`, { headers, timeoutMs: 20000 }).then((d) => d?.transactions || [])
      ).catch(() => [])
    )
  );
  const score = scorerFor(settings);
  const spent = new Map<string, number>();
  const claims: Claim[] = [];
  for (let i = 0; i < txs.length; i++) {
    const week = i + 1;
    const proj = await weeklyProjections(state.season, week).catch(() => null);
    const list = (txs[i] as any[])
      .filter((t) => t.type === 'WAIVER' && (t.status === 'EXECUTED' || String(t.status).startsWith('FAILED')))
      .sort((a, b) => (a.processDate ?? 0) - (b.processDate ?? 0));
    const runSpend: [string, number][] = [];
    for (const t of list) {
      const add = (t.items || []).find((x: any) => x.type === 'ADD');
      if (!add) continue;
      const espnId = Number(add.playerId);
      const pid = espnId < 0 ? PRO_TEAM[Math.abs(espnId) - 16000] : valueStore.sleeperIdFor('espn', String(espnId));
      if (!pid) continue;
      const roster = String(t.teamId);
      const bid = Number(t.bidAmount) || 0;
      const before = budget - (spent.get(roster) || 0);
      const d = playerDirectory.get(pid) as any;
      const pos = espnId < 0 ? 'DEF' : String(d?.position || '');
      const pr = proj?.get(pid);
      const won = t.status === 'EXECUTED';
      claims.push({ week, roster, team: teamName.get(roster) ?? `Team ${roster}`, player_id: pid, name: d?.full_name || pid, pos, bid, won, share: before > 0 ? Math.min(1, bid / before) : 0, proj: pr ? Math.round(score(pos, pr) * 10) / 10 : 0 });
      if (won) runSpend.push([roster, bid]);
    }
    for (const [r, b] of runSpend) spent.set(r, (spent.get(r) || 0) + b);
  }
  return { claims, remainingNow, teamName, week: state.week, season: state.season };
}

export async function buildFaabGuide(
  ev: RosterEvaluationResult,
  platform: string,
  leagueId: string,
  cookies?: { espn_s2?: string; swid?: string }
): Promise<FaabGuide | null> {
  const r = ev.redraft;
  const settings = ev.settings as LeagueSettings;
  const budget = r?.faab_budget ?? settings.faab_budget ?? null;
  if (!r || budget == null || (platform !== 'sleeper' && platform !== 'espn')) return null;
  const { claims, remainingNow, teamName, week, season } =
    platform === 'espn' ? await espnClaims(leagueId, settings, budget, cookies) : await sleeperClaims(leagueId, settings, budget);
  const me = ev.roster.franchise_id;
  const myRemaining = remainingNow.get(me) ?? r.faab_remaining ?? budget;
  const rivals = [...remainingNow.entries()].filter(([id]) => id !== me).map(([, v]) => v);
  const maxRival = rivals.length ? Math.max(...rivals) : budget;

  const wins = claims.filter((c) => c.won);
  const paid = wins.filter((c) => c.bid > 0);
  const byPlayerWeek = new Map<string, number>();
  for (const c of claims) byPlayerWeek.set(`${c.week}|${c.player_id}`, (byPlayerWeek.get(`${c.week}|${c.player_id}`) || 0) + 1);
  const contested = [...byPlayerWeek.values()].filter((n) => n > 1).length;

  // This week's projection for each suggested pickup, same scoring as the history.
  const proj = await weeklyProjections(season, week).catch(() => null);
  const score = scorerFor(settings);
  const suggestions: Record<string, FaabSuggestion> = {};
  const enough = paid.length >= 5;
  for (const w of r.waivers) {
    const pid = w.player.id;
    const pos = w.player.position;
    const pr = proj?.get(pid);
    const x = pr ? score(pos, pr) : (w.player.futures?.ros?.ppg ?? 0);
    const streamer = pos === 'K' || pos === 'DEF';
    if (!enough) continue;
    // Comparable winning claims: same kind of player (streamers vs everyone else), nearest projection.
    const pool = wins.filter((c) => (streamer ? c.pos === 'K' || c.pos === 'DEF' : ['QB', 'RB', 'WR', 'TE'].includes(c.pos)) && c.proj > 0);
    const comps = pool
      .map((c) => ({ c, d: Math.abs(c.proj - x) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 6)
      .map((e) => e.c);
    if (comps.length < 3) continue;
    const shares = comps.map((c) => c.share);
    let low = Math.round(quantile(shares, 0.5) * myRemaining);
    let high = Math.round(quantile(shares, 0.85) * myRemaining);
    let note: string | null = null;
    if (w.upgrade_ros < 0.5 && !streamer) {
      high = low;
      note = 'Not worth a bidding war for you: bid the low end.';
    }
    if (high > maxRival + 1) {
      high = Math.max(low, maxRival + 1);
      low = Math.min(low, high);
      note = `No rival has more than $${maxRival} left, so you don’t need to bid above $${maxRival + 1}.`;
    }
    if (high > myRemaining) high = myRemaining;
    suggestions[pid] = {
      low: Math.max(0, Math.min(low, high)),
      high: Math.max(0, high),
      basis: 'league',
      comps: comps.slice(0, 3).map((c) => ({ name: c.name, pos: c.pos, bid: c.bid, week: c.week })),
      note,
    };
  }

  return {
    budget,
    remaining: myRemaining,
    claims: claims.length,
    contested,
    median_winning_share: paid.length ? Math.round(quantile(paid.map((c) => c.share), 0.5) * 1000) / 10 : null,
    top_bids: [...wins]
      .sort((a, b) => b.bid - a.bid)
      .slice(0, 5)
      .map((c) => ({ name: c.name, pos: c.pos, bid: c.bid, week: c.week, team: c.team })),
    budgets: [...remainingNow.entries()]
      .map(([id, v]) => ({ team: teamName.get(id) ?? id, remaining: v, mine: id === me }))
      .sort((a, b) => b.remaining - a.remaining),
    suggestions,
    note: enough ? null : 'Not enough paid claims in your league yet to price bids from its history; using the general guide.',
  };
}
