import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, Undo2 } from 'lucide-react';
import { useRoster } from '../context/RosterContext';
import { useBoard } from '../lib/useBoard';
import { apiPost } from '../lib/api';
import { fmt } from '../lib/leagueStats';
import { track } from '../lib/track';
import type { BoardPlayer } from '../types';

interface LiveDraft {
  platform: 'sleeper' | 'mfl' | 'espn';
  draft_id: string;
  status: 'pre_draft' | 'drafting' | 'paused' | 'complete';
  type: 'snake' | 'linear' | 'auction' | 'third_round_reversal';
  rookies_only: boolean;
  teams: number;
  rounds: number;
  my_slot: number | null;
  my_team: string | null;
  owner_by_pick: (string | null)[];
  slots: { slot: number; team_id: string | null; team_name: string | null }[];
  picks: { pick_no: number; round: number; slot: number; team_id: string | null; player_id: string | null; name: string; position: string }[];
}
type Pool = 'all' | 'rookies';
interface ManualState {
  teams: number;
  rounds: number;
  mySlot: number;
  snake: boolean;
  pool: Pool;
  picks: string[]; // board player ids, in pick order
}

const POS = ['All', 'QB', 'RB', 'WR', 'TE', 'K', 'DEF'];
const keyOf = (p: BoardPlayer) => p.sleeper_id ?? (p.mfl_id ? `mfl:${p.mfl_id}` : p.id);

/** Slot (1-based) that makes overall pick n (1-based). */
function slotFor(n: number, teams: number, type: LiveDraft['type'] | 'snake' | 'linear') {
  const round = Math.ceil(n / teams);
  const i = (n - 1) % teams;
  if (type === 'linear') return i + 1;
  let reverse = round % 2 === 0;
  if (type === 'third_round_reversal' && round >= 3) reverse = !reverse;
  return reverse ? teams - i : i + 1;
}

/** Your picks from overall pick `from` on (empty for auctions). */
function myPicks(from: number, teams: number, rounds: number, slot: number, type: LiveDraft['type'] | 'snake' | 'linear') {
  const out: number[] = [];
  for (let n = from; n <= teams * rounds; n++) if (slotFor(n, teams, type) === slot) out.push(n);
  return out;
}

/** Chance a player is still there after `k` more picks, given where the market ranks him among those left. */
const availability = (marketRank: number, k: number) => (k <= 0 ? 1 : 1 / (1 + Math.exp(-(marketRank - k - 0.5) / Math.max(1.5, 0.22 * k))));

const loadManual = (key: string, fallback: ManualState): ManualState => {
  try {
    const s = JSON.parse(localStorage.getItem(key) || 'null');
    return s && Array.isArray(s.picks) ? { ...fallback, ...s } : fallback;
  } catch {
    return fallback;
  }
};

/** League → Draft: live (Sleeper, MFL) or manual (in-person) draft board with a recommendation for every pick. */
export const DraftScreen: React.FC = () => {
  const { evaluation, leagueRequest } = useRoster();
  const lr = leagueRequest();
  const lrKey = lr ? `${lr.platform}:${lr.league_id}:${lr.franchise_id}` : '';
  const settings = evaluation?.settings;
  const { data: board, loading, error: boardError } = useBoard(settings);
  const canLive = lr?.platform === 'sleeper' || lr?.platform === 'mfl' || lr?.platform === 'espn';
  const [mode, setMode] = useState<'live' | 'manual'>(canLive ? 'live' : 'manual');
  const [noLive, setNoLive] = useState<string | null>(null);
  const [live, setLive] = useState<LiveDraft | null>(null);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [pos, setPos] = useState('All');
  const [search, setSearch] = useState('');
  const storeKey = `df:draft:${lrKey}`;
  const defaults: ManualState = {
    teams: settings?.league_size || 12,
    rounds: 5,
    mySlot: 1,
    snake: settings?.format === 'redraft',
    pool: settings?.format === 'redraft' ? 'all' : 'rookies',
    picks: [],
  };
  const [manual, setManualState] = useState<ManualState>(() => loadManual(storeKey, defaults));
  const setManual = (m: ManualState) => {
    setManualState(m);
    try {
      localStorage.setItem(storeKey, JSON.stringify(m));
    } catch {
      /* private mode: keep it for this visit */
    }
  };
  useEffect(() => setManualState(loadManual(storeKey, defaults)), [storeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Live: poll every 5 seconds while drafting, every 30 otherwise.
  useEffect(() => {
    if (mode !== 'live' || !lr || !canLive) return;
    let stop = false;
    let timer: number | undefined;
    const tick = () =>
      apiPost<LiveDraft | { none: true; message: string }>('/api/draft/live', { ...lr })
        .then((d) => {
          if (stop) return;
          if ('none' in d) {
            setNoLive(d.message);
            setMode('manual');
            return;
          }
          setLive(d);
          setLiveError(null);
          timer = window.setTimeout(tick, d.status === 'drafting' ? 5000 : 30000);
        })
        .catch((e) => {
          if (stop) return;
          setLiveError(e.message);
          timer = window.setTimeout(tick, 30000);
        });
    tick();
    track('draft_assistant', { props: { mode: 'live' } });
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [mode, lrKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const byKey = useMemo(() => {
    const m = new Map<string, BoardPlayer>();
    for (const p of board?.players || []) {
      if (p.sleeper_id) m.set(p.sleeper_id, p);
      if (p.mfl_id) m.set(`mfl:${p.mfl_id}`, p);
    }
    return m;
  }, [board]);

  // Normalized draft: settings + picked board keys (null = player we don't value, e.g. a kicker taken early).
  const d = useMemo(() => {
    if (mode === 'live' && live) {
      const picked = live.picks.map((p) => (p.player_id ? (live.platform === 'mfl' ? `mfl:${p.player_id}` : p.player_id) : null));
      const mine = live.picks.filter((p) => p.team_id === live.my_team).map((p) => (p.player_id ? (live.platform === 'mfl' ? `mfl:${p.player_id}` : p.player_id) : ''));
      return {
        teams: live.teams,
        rounds: live.rounds,
        type: live.type,
        mySlot: live.my_slot,
        pool: (live.rookies_only ? 'rookies' : 'all') as Pool,
        picked,
        mine,
        names: live.picks,
        owners: live.owner_by_pick,
        myTeam: live.my_team,
      };
    }
    const type = manual.snake ? 'snake' : 'linear';
    return {
      teams: manual.teams,
      rounds: manual.rounds,
      type: type as LiveDraft['type'],
      mySlot: manual.mySlot,
      pool: manual.pool,
      picked: manual.picks,
      mine: manual.picks.filter((_, i) => slotFor(i + 1, manual.teams, type) === manual.mySlot),
      names: null,
      owners: null as (string | null)[] | null,
      myTeam: null as string | null,
    };
  }, [mode, live, manual]);

  const current = d.picked.length + 1;
  const total = d.teams * d.rounds;
  const done = current > total || (mode === 'live' && live?.status === 'complete');
  // Your remaining picks: by pick ownership when the platform gives it (traded picks), else by draft slot.
  const upcoming =
    d.type === 'auction'
      ? []
      : d.owners && d.myTeam
        ? d.owners.map((o, i) => (o === d.myTeam ? i + 1 : 0)).filter((n) => n >= current)
        : d.mySlot
          ? myPicks(current, d.teams, d.rounds, d.mySlot, d.type)
          : [];
  const onClock = upcoming[0] === current;
  const nextMine = upcoming[0];
  const afterThat = upcoming[1];
  const onClockSlot = slotFor(current, d.teams, d.type === 'auction' ? 'linear' : d.type);
  const onClockTeam = d.owners?.[current - 1] ?? live?.slots.find((s) => s.slot === onClockSlot)?.team_id ?? null;
  const onClockName = mode === 'live' ? live?.slots.find((s) => s.team_id === onClockTeam)?.team_name : null;

  // Your roster for needs: this draft's picks, plus your current players in rookie drafts.
  const myCounts = useMemo(() => {
    const c: Record<string, number> = {};
    const add = (pos?: string) => pos && (c[pos] = (c[pos] || 0) + 1);
    for (const k of d.mine) add(byKey.get(k)?.position);
    if (d.pool === 'rookies') for (const p of evaluation?.players || []) add(p.position);
    return c;
  }, [d.mine, d.pool, byKey, evaluation?.players]);
  const slots = (settings?.slots || {}) as Record<string, number>;
  const need = (p: string) => {
    const starters = (slots[p] || 0) + (['RB', 'WR', 'TE'].includes(p) ? (slots.FLEX || 0) / 3 : 0) + (p === 'QB' ? slots.SUPER_FLEX || 0 : 0);
    const have = myCounts[p] || 0;
    if (p === 'K' || p === 'DEF') return have >= (slots[p] || 1) ? 0.2 : current > total - d.teams * 2 ? 1 : 0.3; // last two rounds
    if (have < Math.floor(starters)) return 1.12;
    if (have >= Math.ceil(starters) + 2) return 0.88;
    return 1;
  };

  // Players already on a roster in this league can't be drafted in a rookie draft.
  const rostered = useMemo(() => {
    const set = new Set<string>();
    const add = (p: { id: string; sleeper_id?: string | null }) => {
      set.add(p.id);
      if (p.sleeper_id) set.add(p.sleeper_id);
      if (/^\d+$/.test(p.id) && lr?.platform === 'mfl') set.add(`mfl:${p.id}`);
    };
    for (const t of evaluation?.league_teams || []) for (const p of [...t.starters, ...t.bench, ...(t.reserves || [])]) add(p as any);
    for (const p of evaluation?.players || []) add(p as any);
    return set;
  }, [evaluation, lr?.platform]);
  // Rookie drafts: the room's expected order comes from real rookie drafts (ADP), when this class has it.
  const [adp, setAdp] = useState<Map<string, number> | null>(null);
  useEffect(() => {
    if (d.pool !== 'rookies') return setAdp(null);
    fetch(`/api/rookies/adp?fmt=${settings?.superflex ? 'sf' : '1qb'}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setAdp(j?.players?.length ? new Map(j.players.map((p: { player_id: string; adp: number }) => [p.player_id, p.adp])) : null))
      .catch(() => setAdp(null));
  }, [d.pool, settings?.superflex]);
  const pickedSet = useMemo(() => {
    const s = new Set(d.picked.filter(Boolean) as string[]);
    if (d.pool === 'rookies' && mode === 'manual') for (const k of rostered) s.add(k);
    return s;
  }, [d.picked, d.pool, mode, rostered]);
  const available = useMemo(() => {
    const list = (board?.players || []).filter((p) => !pickedSet.has(keyOf(p)) && (d.pool === 'all' || p.rookie));
    // Expected order of the room: market value (FantasyCalc), else our value.
    const adpOf = (p: BoardPlayer) => (adp && p.sleeper_id ? adp.get(p.sleeper_id) : undefined);
    const byMarket = [...list].sort((a, b) => {
      const x = adpOf(a);
      const y = adpOf(b);
      if (x != null || y != null) return (x ?? 999) - (y ?? 999);
      return (b.market ?? b.value) - (a.market ?? a.value);
    });
    const mRank = new Map(byMarket.map((p, i) => [keyOf(p), i + 1]));
    const k = nextMine && !onClock ? nextMine - current : afterThat ? afterThat - current : 0;
    return list
      .map((p) => {
        const avail = availability(mRank.get(keyOf(p)) ?? 999, k);
        const score = p.value * need(p.position);
        return { p, avail, score };
      })
      .sort((a, b) => b.score - a.score);
  }, [board, pickedSet, d.pool, nextMine, afterThat, current, onClock, myCounts, adp]); // eslint-disable-line react-hooks/exhaustive-deps

  // Recommendation: the best score; between near-equals (within 6%), the one less likely to last until your next pick.
  const best = available[0];
  const pick =
    best &&
    available
      .slice(0, 6)
      .filter((x) => x.score >= best.score * 0.94)
      .sort((a, b) => a.avail - b.avail)[0];
  const canWait = available.slice(0, 25).filter((x) => x !== pick && x.avail >= 0.7 && x.score >= (best?.score ?? 0) * 0.85).slice(0, 3);
  const shown = available.filter((x) => (pos === 'All' || x.p.position === pos) && (!search || x.p.name.toLowerCase().includes(search.toLowerCase()))).slice(0, 40);

  const markManual = (p: BoardPlayer) => {
    if (done) return;
    setManual({ ...manual, picks: [...manual.picks, keyOf(p)] });
    setSearch('');
  };
  const nameOf = (k: string | null, i: number) => (k ? byKey.get(k)?.name : null) ?? d.names?.[i]?.name ?? 'Unknown player';

  if (!evaluation) return null;
  if (boardError) return <p role="alert" className="text-down">{boardError}</p>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2 items-center">
        {canLive && (
          <button type="button" aria-pressed={mode === 'live'} onClick={() => setMode('live')} className={`rounded-full border px-3 py-1 font-semibold text-[13px] ${mode === 'live' ? 'border-ink bg-ink text-paper' : 'border-line text-muted'}`}>
            Live from {lr?.platform === 'mfl' ? 'MFL' : lr?.platform === 'espn' ? 'ESPN' : 'Sleeper'}
          </button>
        )}
        <button type="button" aria-pressed={mode === 'manual'} onClick={() => setMode('manual')} className={`rounded-full border px-3 py-1 font-semibold text-[13px] ${mode === 'manual' ? 'border-ink bg-ink text-paper' : 'border-line text-muted'}`}>
          In person (manual)
        </button>
      </div>

      {mode === 'manual' && noLive && <p className="text-[13px] text-muted">{noLive}</p>}
      {mode === 'live' && liveError && <p className="text-[14px] text-down">{liveError}</p>}
      {mode === 'live' && !live && !liveError && (
        <p className="flex items-center gap-2 text-muted">
          <Loader2 className="w-4 h-4 animate-spin" /> Finding your league’s draft
        </p>
      )}
      {mode === 'live' && live && (
        <p className="text-[13px] text-muted">
          {live.rookies_only ? 'Rookie draft' : 'Draft'} · {live.teams} teams · {live.rounds} rounds · {live.type.replace(/_/g, ' ')} ·{' '}
          {live.status === 'drafting' ? 'live, updates every 5 seconds' : live.status.replace('_', ' ')}
          {live.my_slot ? ` · you pick ${live.my_slot}${['st', 'nd', 'rd'][live.my_slot - 1] ?? 'th'}` : ' · your draft slot isn’t set yet'}
        </p>
      )}
      {mode === 'manual' && (
        <section className="rounded-xl border border-line bg-card p-3 space-y-2 text-[13px]" aria-label="Draft setup">
          <div className="flex flex-wrap gap-3 items-end">
            {(
              [
                ['Teams', 'teams', 4, 32],
                ['Rounds', 'rounds', 1, 40],
                ['Your slot', 'mySlot', 1, manual.teams],
              ] as const
            ).map(([label, k, min, max]) => (
              <label key={k} className="flex flex-col">
                <span className="text-muted font-semibold">{label}</span>
                <input
                  type="number"
                  min={min}
                  max={max}
                  value={manual[k]}
                  onChange={(e) => setManual({ ...manual, [k]: Math.max(min, Math.min(max, Number(e.target.value) || min)) })}
                  className="field !w-20 mt-1"
                />
              </label>
            ))}
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={manual.snake} onChange={(e) => setManual({ ...manual, snake: e.target.checked })} /> Snake
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={manual.pool === 'rookies'} onChange={(e) => setManual({ ...manual, pool: e.target.checked ? 'rookies' : 'all' })} /> Rookies only
            </label>
          </div>
          <div className="flex gap-3">
            <button type="button" className="btn-quiet" disabled={!manual.picks.length} onClick={() => setManual({ ...manual, picks: manual.picks.slice(0, -1) })}>
              <Undo2 className="w-4 h-4 inline -mt-0.5 mr-1" aria-hidden /> Undo last pick
            </button>
            <button
              type="button"
              className="btn-quiet"
              disabled={!manual.picks.length}
              onClick={() => window.confirm('Clear every pick and start this draft over?') && setManual({ ...manual, picks: [] })}
            >
              Start over
            </button>
          </div>
          <p className="text-muted">Tap a player below each time anyone picks. Saved on this device, so you can close the app mid-draft.</p>
        </section>
      )}

      {loading || !board ? (
        <p className="flex items-center gap-2 text-muted">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading player values
        </p>
      ) : (
        <>
          {board.limited && (
            <p className="text-[13px] text-gold">Sign in to see every player. Signed out, the board only includes the top players and your league’s rosters.</p>
          )}
          <section className="rounded-xl border border-line bg-card p-4 space-y-2" aria-live="polite">
            {done ? (
              <p className="font-semibold">Draft complete.</p>
            ) : (
              <>
                <p className="text-[13px] text-muted">
                  Pick {current} of {total} (round {Math.ceil(current / d.teams)}) ·{' '}
                  {onClock ? <span className="font-semibold text-gold">you’re on the clock</span> : nextMine ? `your next pick: ${nextMine} (${nextMine - current} away)` : 'no more picks for you'}
                  {!onClock && onClockName ? ` · ${onClockName} is picking` : ''}
                </p>
                {pick && (
                  <div>
                    <div className="text-[12px] font-semibold text-muted">{onClock ? 'Take' : 'Your best pick right now'}</div>
                    <div className="display text-[28px] text-ink leading-tight">
                      {pick.p.name} <span className="text-[15px] text-muted">{pick.p.position} {pick.p.team ?? ''}</span>
                    </div>
                    <p className="text-[13px] text-muted">
                      Value {fmt(pick.p.value)}
                      {need(pick.p.position) > 1 ? ` · fills a ${pick.p.position} starter spot` : ''}
                      {!onClock && nextMine ? ` · ${Math.round(pick.avail * 100)}% chance he’s there at your pick` : ''}
                    </p>
                  </div>
                )}
                {canWait.length > 0 && (
                  <p className="text-[13px] text-muted">Likely to last until your next pick: {canWait.map((x) => `${x.p.name} (${Math.round(x.avail * 100)}%)`).join(', ')}.</p>
                )}
              </>
            )}
          </section>

          <section className="space-y-2">
            <div className="flex flex-wrap gap-2 items-center">
              {POS.map((p) => (
                <button key={p} type="button" aria-pressed={pos === p} onClick={() => setPos(p)} className={`rounded-full border px-3 py-1 font-semibold text-[13px] ${pos === p ? 'border-ink bg-ink text-paper' : 'border-line text-muted'}`}>
                  {p}
                </button>
              ))}
              <input type="search" placeholder="Find a player" value={search} onChange={(e) => setSearch(e.target.value)} className="field !w-44 ml-auto" aria-label="Find a player" />
            </div>
            <ul className="divide-y divide-line border-y border-line">
              {shown.map(({ p, avail }) => (
                <li key={keyOf(p)} className="flex items-center gap-3 py-2 text-[14px]">
                  <span className="w-9 text-[12px] font-semibold text-muted">{p.position}</span>
                  <span className="flex-1 min-w-0">
                    <span className="block font-semibold truncate">{p.name}</span>
                    <span className="block text-[12px] text-muted">
                      {p.team ?? 'FA'}
                      {p.age ? ` · ${Math.floor(p.age)}` : ''}
                      {!onClock && nextMine ? ` · ${Math.round(avail * 100)}% there at your pick` : ''}
                    </span>
                  </span>
                  <span className="font-semibold w-14 text-right">{fmt(p.value)}</span>
                  {mode === 'manual' && !done && (
                    <button type="button" className="btn-quiet shrink-0" onClick={() => markManual(p)} aria-label={`Mark ${p.name} as drafted`}>
                      Drafted
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section className="grid sm:grid-cols-2 gap-6">
            <div>
              <h2 className="display text-[20px] text-ink">Your picks</h2>
              <ul className="text-[14px] mt-1">
                {d.mine.length ? d.mine.map((k, i) => <li key={i}>{(k && byKey.get(k)?.name) || 'Player'}</li>) : <li className="text-muted">None yet.</li>}
              </ul>
            </div>
            <div>
              <h2 className="display text-[20px] text-ink">Latest picks</h2>
              <ol className="text-[13px] mt-1 text-muted">
                {d.picked
                  .map((k, i) => ({ k, i }))
                  .slice(-8)
                  .reverse()
                  .map(({ k, i }) => (
                    <li key={i}>
                      {i + 1}. {nameOf(k, i)}
                    </li>
                  ))}
              </ol>
            </div>
          </section>
        </>
      )}
    </div>
  );
};
