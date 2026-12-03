/**
 * League scoring rules, read from each league's own settings, expressed in Sleeper's stat vocabulary (the same keys as
 * Sleeper's projection stat lines: pass_yd, rec, rec_td, fgm_40_49, sack, pts_allow_14_20...). With rules, a projected
 * stat line is scored exactly as the league scores it: 6-point passing TDs, first-down points, TE premium, kicker
 * distance tiers, defense points-allowed tables. Without rules, the basic scoring (standard + points per catch) is used.
 *
 * Sleeper: scoring_settings already uses these keys. MFL: rules events mapped below (see mflScoring).
 * Not modelled: yardage/length bonuses that pay a flat amount above a threshold (projections are averages).
 */
import type { LeagueSettings } from '../../src/types';

export interface ScoringRules {
  source: 'sleeper' | 'mfl';
  /** stat key -> points per unit, by position (QB RB WR TE K DEF) */
  byPos: Record<string, Record<string, number>>;
  /** Defense points allowed, scored from the projected total (MFL style) */
  paTable?: { lo: number; hi: number; pts: number }[];
  /** Rules we read but can't apply to projections */
  skipped?: string[];
}

const POS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'];
const IGNORE = /^(pts_|adp|pos_adp|gp$|gms|cmp_pct)/;

/** Points for one projected stat line under the league's rules. */
export function scoreLine(rules: ScoringRules, pos: string, stats: Record<string, number>): number {
  const pts = rules.byPos[pos] || rules.byPos.ALL || {};
  let total = 0;
  for (const [k, v] of Object.entries(stats)) {
    if (IGNORE.test(k) || !v) continue;
    const p = pts[k];
    if (p) total += p * v;
  }
  if (pos === 'DEF' && rules.paTable && stats.pts_allow != null) {
    const pa = Math.round(stats.pts_allow);
    const row = rules.paTable.find((r) => pa >= r.lo && pa <= r.hi);
    if (row) total += row.pts;
  }
  return total;
}

/** A scorer for this league: its own rules when we have them, otherwise standard + points per catch (+ TE premium). */
export function scorerFor(settings: LeagueSettings | undefined) {
  const rules = settings?.scoring_rules ?? undefined;
  const st = settings?.scoring_type || '';
  const rec = /half/i.test(st) ? 0.5 : /ppr/i.test(st) ? 1 : 0;
  return (pos: string, line: { pts_std: number; rec: number; stats?: Record<string, number> } | undefined): number => {
    if (!line) return 0;
    if (rules && line.stats) return scoreLine(rules, pos, line.stats);
    return line.pts_std + (pos === 'K' || pos === 'DEF' ? 0 : rec * line.rec) + (settings?.te_premium && pos === 'TE' ? 0.5 * line.rec : 0);
  };
}

/** Rules sent by a client: keep only numbers in the expected shape. */
export function cleanScoringRules(x: unknown): ScoringRules | null {
  const r = x as ScoringRules | null;
  if (!r || typeof r !== 'object' || !r.byPos || typeof r.byPos !== 'object') return null;
  const byPos: ScoringRules['byPos'] = {};
  for (const p of POS) {
    const m = (r.byPos as any)[p];
    if (!m || typeof m !== 'object') continue;
    byPos[p] = {};
    for (const [k, v] of Object.entries(m).slice(0, 400)) if (/^[a-z0-9_]{1,40}$/.test(k) && Number.isFinite(Number(v))) byPos[p][k] = Number(v);
  }
  const paTable = Array.isArray(r.paTable)
    ? r.paTable.slice(0, 20).map((t) => ({ lo: Number(t.lo), hi: Number(t.hi), pts: Number(t.pts) })).filter((t) => [t.lo, t.hi, t.pts].every(Number.isFinite))
    : undefined;
  return Object.keys(byPos).length ? { source: r.source === 'mfl' ? 'mfl' : 'sleeper', byPos, paTable } : null;
}

// ---------- Sleeper ----------
export function sleeperScoring(scoring: Record<string, number> | undefined): ScoringRules | null {
  if (!scoring || !Object.keys(scoring).length) return null;
  const pts: Record<string, number> = {};
  for (const [k, v] of Object.entries(scoring)) if (Number(v)) pts[k] = Number(v);
  return { source: 'sleeper', byPos: Object.fromEntries(POS.map((p) => [p, pts])) };
}

// ---------- MFL ----------
/** MFL per-unit events -> Sleeper stat keys. */
const MFL_PER_UNIT: Record<string, string> = {
  PY: 'pass_yd', '#P': 'pass_td', IN: 'pass_int', P2: 'pass_2pt', PC: 'pass_cmp', PA: 'pass_att', PI: 'pass_inc',
  RY: 'rush_yd', '#R': 'rush_td', R2: 'rush_2pt', RA: 'rush_att',
  CY: 'rec_yd', '#C': 'rec_td', C2: 'rec_2pt', CC: 'rec', TG: 'rec_tgt',
  FL: 'fum_lost', FU: 'fum',
  P1: 'pass_fd', R1: 'rush_fd', C1: 'rec_fd',
  EP: 'xpm', EM: 'xpmiss',
  SK: 'sack', IC: 'int', FC: 'fum_rec', FF: 'ff', SF: 'safe', '#T': 'def_td', '#D': 'def_td', TD: 'def_td',
  BLF: 'blk_kick', BLP: 'blk_kick', BLE: 'blk_kick',
};
/** Kicker distance buckets in Sleeper's projections, with a representative length to match MFL's ranges. */
const FG_BUCKETS: [string, string, number][] = [
  ['fgm_0_19', 'fgmiss_0_19', 18],
  ['fgm_20_29', 'fgmiss_20_29', 25],
  ['fgm_30_39', 'fgmiss_30_39', 35],
  ['fgm_40_49', 'fgmiss_40_49', 45],
  ['fgm_50p', 'fgmiss_50p', 53],
];
const MFL_POS: Record<string, string> = { QB: 'QB', RB: 'RB', WR: 'WR', TE: 'TE', PK: 'K', Def: 'DEF', DEF: 'DEF', TMDEF: 'DEF' };

const asArray = <T>(v: T | T[] | undefined | null): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
const txt = (x: any) => String(x?.$t ?? x ?? '');

/** Parse MFL's TYPE=rules export into per-position rules. */
export function mflScoring(rulesExport: any): ScoringRules | null {
  const groups = asArray(rulesExport?.rules?.positionRules);
  if (!groups.length) return null;
  const byPos: Record<string, Record<string, number>> = Object.fromEntries(POS.map((p) => [p, {} as Record<string, number>]));
  const skipped = new Set<string>();
  let paTable: ScoringRules['paTable'];
  for (const g of groups) {
    const positions = String(g.positions || '')
      .split('|')
      .map((p) => MFL_POS[p.trim()])
      .filter(Boolean);
    for (const r of asArray(g.rule)) {
      const ev = txt(r.event);
      const range = txt(r.range);
      const raw = txt(r.points);
      const perUnit = raw.startsWith('*');
      const pts = Number(perUnit ? raw.slice(1) : raw);
      if (!Number.isFinite(pts)) continue;
      const [lo, hi] = (range.match(/^(-?\d+)-(-?\d+)$/) || []).slice(1).map(Number);
      if (ev === 'FG' || ev === 'MG') {
        // Flat points by kick length.
        for (const [made, missed, len] of FG_BUCKETS) if (len >= lo && len <= hi) for (const p of positions) byPos[p][ev === 'FG' ? made : missed] = pts;
        continue;
      }
      if (ev === 'OPA' || ev === 'PA' && positions.includes('DEF')) {
        if (positions.includes('DEF')) (paTable ||= []).push({ lo, hi, pts });
        continue;
      }
      const key = MFL_PER_UNIT[ev];
      if (key && perUnit) {
        for (const p of positions) byPos[p][key] = pts; // several MFL events can share one key (blocked FG/punt/PAT)
      } else {
        skipped.add(ev); // flat bonuses at thresholds, return TDs and other rare events
      }
    }
  }
  return { source: 'mfl', byPos, paTable, skipped: [...skipped] };
}
