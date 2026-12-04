import { useEffect, useSyncExternalStore } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

/** Traits graded 1-5 for each position. Our own checklist of standard scouting traits. */
export const RUBRIC: Record<'QB' | 'RB' | 'WR' | 'TE', { key: string; label: string; hint: string }[]> = {
  QB: [
    { key: 'accuracy', label: 'Accuracy', hint: 'Ball placement at all three levels, on time' },
    { key: 'processing', label: 'Processing', hint: 'Reads the field, works progressions, anticipates' },
    { key: 'decisions', label: 'Decisions', hint: 'Avoids turnovers, knows when to throw it away' },
    { key: 'pocket', label: 'Pocket play', hint: 'Feels pressure, climbs, keeps eyes downfield' },
    { key: 'arm', label: 'Arm', hint: 'Velocity and distance; throws outside the numbers' },
    { key: 'legs', label: 'Rushing', hint: 'Designed runs and scrambles: fantasy points with his legs' },
  ],
  RB: [
    { key: 'vision', label: 'Vision', hint: 'Reads blocks, finds the crease, patience' },
    { key: 'elusiveness', label: 'Elusiveness', hint: 'Makes the first man miss in a phone booth' },
    { key: 'balance', label: 'Contact balance', hint: 'Breaks tackles, falls forward' },
    { key: 'burst', label: 'Burst and speed', hint: 'Through the hole fast; breakaway runs' },
    { key: 'receiving', label: 'Receiving', hint: 'Hands, routes beyond screens, a third-down role' },
    { key: 'protection', label: 'Pass protection', hint: 'Keeps him on the field on passing downs' },
  ],
  WR: [
    { key: 'release', label: 'Release', hint: 'Beats press at the line' },
    { key: 'routes', label: 'Route running', hint: 'Sharp breaks, varies speed, sells routes' },
    { key: 'separation', label: 'Separation', hint: 'Open against man coverage, finds soft spots in zone' },
    { key: 'hands', label: 'Hands', hint: 'Catches away from his body, few drops' },
    { key: 'contested', label: 'Contested catches', hint: 'Wins the ball in traffic and at the catch point' },
    { key: 'yac', label: 'After the catch', hint: 'Turns short catches into long gains' },
  ],
  TE: [
    { key: 'routes', label: 'Route running', hint: 'Runs a real tree, not just drags and flats' },
    { key: 'hands', label: 'Hands', hint: 'Reliable catch point, catch radius' },
    { key: 'separation', label: 'Separation', hint: 'Beats linebackers and safeties in man coverage' },
    { key: 'yac', label: 'After the catch', hint: 'Breaks tackles, gains yards' },
    { key: 'blocking', label: 'Blocking', hint: 'Good enough to stay on the field every down' },
    { key: 'alignment', label: 'Versatility', hint: 'Lines up inline, in the slot and out wide' },
  ],
};

export const TIERS = ['Elite', 'Starter', 'Flex', 'Stash', 'Pass'] as const;
export type Tier = (typeof TIERS)[number];

/** How you project his NFL role (separate from the fantasy tier). */
export const ROLES = ['Star', 'Starter', 'Rotation', 'Role player', 'Backup', 'Long shot'] as const;
export type Role = (typeof ROLES)[number];

/** The kind of player he is at his position. */
export const ROLE_TYPES: Record<'QB' | 'RB' | 'WR' | 'TE', string[]> = {
  QB: ['Pocket passer', 'Dual threat'],
  RB: ['Early-down', 'Third-down', 'Every-down'],
  WR: ['Outside', 'Slot', 'Both'],
  TE: ['In-line', 'Move', 'Both'],
};

/** How fixable a weakness is. */
export const FIXES = [
  { key: 'easy', label: 'Easy fix', hint: 'Technique a coach can clean up in camp' },
  { key: 'coachable', label: 'Coachable', hint: 'Takes reps and a season or two' },
  { key: 'hard', label: 'Hard fix', hint: 'Possible, but most players never fix it' },
  { key: 'habit', label: 'Habit', hint: 'Mental or decision-making pattern' },
  { key: 'physical', label: 'Physical limit', hint: 'Size, speed or strength: it won\'t change' },
] as const;
export type Fix = (typeof FIXES)[number]['key'];

/** Simple counts from the film you charted, by position. Rates are shown per opportunity. */
export const COUNTS: Record<'QB' | 'RB' | 'WR' | 'TE', { base: { key: string; label: string }; items: { key: string; label: string }[] }> = {
  QB: { base: { key: 'dropbacks', label: 'Dropbacks charted' }, items: [{ key: 'on_target', label: 'On-target throws' }, { key: 'risky', label: 'Risky throws' }, { key: 'escaped', label: 'Pressures escaped' }, { key: 'sacks_caused', label: 'Sacks he caused' }] },
  RB: { base: { key: 'touches', label: 'Touches charted' }, items: [{ key: 'broken', label: 'Broken tackles' }, { key: 'after_contact', label: 'Yards after contact' }, { key: 'fumbles', label: 'Fumbles' }, { key: 'missed_blocks', label: 'Missed blocks' }] },
  WR: { base: { key: 'targets', label: 'Targets charted' }, items: [{ key: 'separated', label: 'Clearly open' }, { key: 'contested_won', label: 'Contested catches won' }, { key: 'contested', label: 'Contested targets' }, { key: 'drops', label: 'Drops' }] },
  TE: { base: { key: 'targets', label: 'Targets charted' }, items: [{ key: 'separated', label: 'Clearly open' }, { key: 'contested_won', label: 'Contested catches won' }, { key: 'drops', label: 'Drops' }, { key: 'blocks_lost', label: 'Blocks lost' }] },
};

export interface ScoutDetails {
  role?: Role | null;
  role_type?: string | null;
  weaknesses?: { text: string; fix: Fix }[];
  counts?: Record<string, number>;
}

export interface ScoutReport {
  key: string; // college id
  name: string;
  pos: 'QB' | 'RB' | 'WR' | 'TE';
  class_year: number;
  grades: Record<string, number>; // trait -> 1..5
  trait_notes: Record<string, string>;
  overall: number | null; // your overall; null = average of trait grades
  tier: Tier | null;
  notes: string;
  games: string; // games / film watched
  details: ScoutDetails;
  updated_at: string;
}

/** Peak skills: how good his three best traits are (0-100). Completeness: share of traits graded 3+ (0-100). */
export const peakScore = (r: Pick<ScoutReport, 'grades'>) => {
  const g = Object.values(r.grades).filter((x) => x > 0).sort((a, b) => b - a).slice(0, 3);
  return g.length ? Math.round(((g.reduce((a, b) => a + b, 0) / g.length - 1) / 4) * 100) : null;
};
export const completeness = (r: Pick<ScoutReport, 'grades' | 'pos'>) => {
  const traits = RUBRIC[r.pos].map((t) => t.key);
  const graded = traits.filter((k) => (r.grades[k] || 0) > 0);
  return graded.length ? Math.round((traits.filter((k) => (r.grades[k] || 0) >= 3).length / traits.length) * 100) : null;
};

const LOCAL = 'df_scout_reports';
const OLD_PREFIX = 'df:scout:'; // notes from the first version (grade + text)

export const averageGrade = (r: Pick<ScoutReport, 'grades'>) => {
  const g = Object.values(r.grades).filter((x) => x > 0);
  return g.length ? Math.round((g.reduce((a, b) => a + b, 0) / g.length) * 10) / 10 : null;
};
export const overallOf = (r: ScoutReport) => r.overall ?? averageGrade(r);
export const isEmpty = (r: ScoutReport) =>
  !Object.values(r.grades).some((x) => x > 0) && !r.overall && !r.tier && !r.notes.trim() && !r.games.trim() && !Object.values(r.trait_notes).some((t) => t.trim()) &&
  !r.details?.role && !r.details?.role_type && !(r.details?.weaknesses || []).some((w) => w.text.trim()) && !Object.values(r.details?.counts || {}).some((v) => v > 0);

// ---- store (one copy for the page; components subscribe) ----
let reports: Record<string, ScoutReport> = {};
let status: { synced: boolean; error: string | null } = { synced: false, error: null };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
let client: { sb: SupabaseClient; userId: string } | null = null;

const readLocal = (): Record<string, ScoutReport> => {
  try {
    const out: Record<string, ScoutReport> = JSON.parse(localStorage.getItem(LOCAL) || '{}') || {};
    // Move first-version notes (grade 1-5 + text) into reports once.
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!k?.startsWith(OLD_PREFIX)) continue;
      const old = JSON.parse(localStorage.getItem(k) || 'null');
      const id = k.slice(OLD_PREFIX.length);
      if (old && !out[id]) {
        out[id] = { key: id, name: '', pos: 'WR', class_year: 0, grades: {}, trait_notes: {}, overall: old.grade || null, tier: null, notes: old.text || '', games: '', details: {}, updated_at: new Date().toISOString() };
      }
      localStorage.removeItem(k);
    }
    return out;
  } catch {
    return {};
  }
};
const writeLocal = () => {
  try {
    localStorage.setItem(LOCAL, JSON.stringify(reports));
  } catch {
    /* storage off */
  }
};
reports = typeof localStorage !== 'undefined' ? readLocal() : {};

const toRow = (r: ScoutReport, userId: string) => ({
  user_id: userId,
  player_key: r.key,
  name: r.name,
  pos: r.pos,
  class_year: r.class_year,
  grades: r.grades,
  trait_notes: r.trait_notes,
  overall: r.overall,
  tier: r.tier,
  notes: r.notes,
  games: r.games,
  details: r.details || {},
  updated_at: r.updated_at,
});
// Before the database has the details column, save everything else (details stay on this device).
let detailsColumn = true;
const rowFor = (r: ScoutReport, userId: string) => {
  const row: Record<string, unknown> = toRow(r, userId);
  if (!detailsColumn) delete row.details;
  return row;
};
const detailsMissing = (m: string) => /details/i.test(m) && /column|schema cache/i.test(m);
const fromRow = (row: Record<string, any>): ScoutReport => ({
  key: row.player_key,
  name: row.name || '',
  pos: row.pos,
  class_year: row.class_year || 0,
  grades: row.grades || {},
  trait_notes: row.trait_notes || {},
  overall: row.overall == null ? null : Number(row.overall),
  tier: row.tier || null,
  notes: row.notes || '',
  games: row.games || '',
  details: row.details || {},
  updated_at: row.updated_at,
});
const tableMissing = (m: string) => /scout_reports|relation|schema cache/i.test(m);

/** Call once on screens that use reports: loads the account's reports and moves this device's up once. */
export function useScoutSync(sb: SupabaseClient | null, userId: string | undefined) {
  useEffect(() => {
    if (!sb || !userId) {
      client = null;
      status = { synced: false, error: null };
      emit();
      return;
    }
    client = { sb, userId };
    let live = true;
    (async () => {
      const { data, error } = await sb.from('scout_reports').select('*');
      if (!live) return;
      if (error) {
        status = { synced: false, error: tableMissing(error.message) ? 'Reports are saved on this device until the database is updated (run supabase/schema.sql).' : error.message };
        return emit();
      }
      detailsColumn = !(data || []).length || 'details' in (data || [])[0];
      const cloud: Record<string, ScoutReport> = Object.fromEntries((data || []).map((row) => [row.player_key, fromRow(row)]));
      // Without the details column yet, keep this device's details on the cloud copy.
      for (const [k, c] of Object.entries(cloud)) if (!detailsColumn && reports[k]?.details) c.details = reports[k].details;
      const up: ScoutReport[] = [];
      for (const r of Object.values(reports)) {
        if (!r.name) continue; // migrated notes without a name are attached when the player is opened
        if (!cloud[r.key] || cloud[r.key].updated_at < r.updated_at) up.push(r);
      }
      if (up.length) {
        let { error: e } = await sb.from('scout_reports').upsert(up.map((r) => rowFor(r, userId)));
        if (e && detailsMissing(e.message)) {
          detailsColumn = false;
          ({ error: e } = await sb.from('scout_reports').upsert(up.map((r) => rowFor(r, userId))));
        }
      }
      reports = { ...cloud, ...Object.fromEntries(up.map((r) => [r.key, r])) };
      writeLocal(); // keep a copy for when signed out on this device
      status = { synced: true, error: null };
      emit();
    })();
    return () => {
      live = false;
    };
  }, [sb, userId]);
}

export async function saveReport(r: ScoutReport) {
  const next = { ...r, updated_at: new Date().toISOString() };
  if (isEmpty(next)) {
    const { [r.key]: _gone, ...rest } = reports;
    reports = rest;
    writeLocal();
    emit();
    if (client) await client.sb.from('scout_reports').delete().eq('user_id', client.userId).eq('player_key', r.key);
    return;
  }
  reports = { ...reports, [r.key]: next };
  writeLocal();
  emit();
  if (client) {
    let { error } = await client.sb.from('scout_reports').upsert(rowFor(next, client.userId));
    if (error && detailsMissing(error.message)) {
      detailsColumn = false;
      ({ error } = await client.sb.from('scout_reports').upsert(rowFor(next, client.userId)));
    }
    if (!error && !detailsColumn) {
      status = { ...status, error: 'Saved. Role, weaknesses and counts stay on this device until the database is updated (run supabase/schema.sql).' };
      emit();
    }
    if (error) {
      status = { ...status, error: tableMissing(error.message) ? 'Reports are saved on this device until the database is updated (run supabase/schema.sql).' : error.message };
      emit();
    }
  }
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
let snapshot = { reports, status };
const getSnapshot = () => {
  if (snapshot.reports !== reports || snapshot.status !== status) snapshot = { reports, status };
  return snapshot;
};
export const useScoutReports = () => useSyncExternalStore(subscribe, getSnapshot);

export const blankReport = (c: { college_id: string; name: string; pos: ScoutReport['pos']; year: number }): ScoutReport => ({
  key: c.college_id,
  name: c.name,
  pos: c.pos,
  class_year: c.year,
  grades: {},
  trait_notes: {},
  overall: null,
  tier: null,
  notes: '',
  games: '',
  details: {},
  updated_at: new Date(0).toISOString(),
});

/** One player from /api/rookies/prospects. */
export interface ProspectCard {
  name: string;
  pos: 'QB' | 'RB' | 'WR' | 'TE';
  team: string;
  conf: string;
  seasons: number;
  last_season: number;
  stars: number;
  pick?: number;
  round?: number;
  year: number;
  sleeper_id?: string | null;
  college_id: string;
  best_rank?: number | null;
  model_odds?: number;
  hit_odds: number;
  model: 'pre' | 'pre_ath' | 'post';
  profile: { dominator: number; breakout_age: number; final_share: number; yprr_proxy: number; rush_share: number };
  athletic: null | {
    speed?: number;
    burst?: number;
    agility?: number;
    athletic?: number;
    tests: { forty?: number; vertical?: number; broad?: number; cone?: number; shuttle?: number; ht?: number; wt?: number; speed_score?: number };
  };
  comps: { name: string; year: number; pick: number; best_rank: number | null; hit: boolean }[];
  draft_age?: number;
  nfl_team?: string;
  landing?: { vacated_targets: number; vacated_carries: number; team_pass_rate: number; pos_ahead: number };
}

export const inches = (h?: number) => (h ? `${Math.floor(h / 12)}'${h % 12}"` : '');
export const broad = (b?: number) => (b ? `${Math.floor(b / 12)}'${b % 12}"` : '');
