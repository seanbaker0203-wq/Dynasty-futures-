import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Loader2 } from 'lucide-react';
import { useRoster } from '../context/RosterContext';
import { useBoard } from '../lib/useBoard';
import { fmt } from '../lib/leagueStats';
import { track } from '../lib/track';
import { useOwnership } from './ValuesScreen';
import type { BoardPlayer } from '../types';

interface Comp {
  name: string;
  year: number;
  pick: number;
  best_rank: number | null;
  hit: boolean;
}
interface Card {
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
  model: 'pre' | 'post';
  profile: { dominator: number; breakout_age: number; final_share: number; yprr_proxy: number; rush_share: number };
  comps: Comp[];
}
interface Metric {
  players: number;
  hits: number;
  pre: { auc: number };
  post: { auc: number };
  capital_only: { auc: number };
}
interface Prospects {
  built: string;
  hit_definition: string;
  training_classes: string;
  metrics: Record<string, Metric>;
  rookies: Card[];
  prospects: Card[];
}
type Tab = 'rookies' | 'college';
const POS = ['All', 'QB', 'RB', 'WR', 'TE'] as const;
const TOP: Record<string, number> = { QB: 12, RB: 24, WR: 24, TE: 12 };
const pct = (x: number) => `${Math.round(x * 100)}%`;

// Your own scouting notes, kept in this browser.
const noteKey = (id: string) => `df:scout:${id}`;
const readNote = (id: string): { grade: number; text: string } => {
  try {
    return JSON.parse(localStorage.getItem(noteKey(id)) || 'null') || { grade: 0, text: '' };
  } catch {
    return { grade: 0, text: '' };
  }
};

const Notes: React.FC<{ id: string; onChange: () => void }> = ({ id, onChange }) => {
  const [n, setN] = useState(() => readNote(id));
  const save = (next: typeof n) => {
    setN(next);
    try {
      if (!next.grade && !next.text.trim()) localStorage.removeItem(noteKey(id));
      else localStorage.setItem(noteKey(id), JSON.stringify(next));
    } catch {
      /* storage off: notes last for this visit */
    }
    onChange();
  };
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-[13px]">
        <span className="text-muted">Your grade</span>
        {[1, 2, 3, 4, 5].map((g) => (
          <button
            key={g}
            type="button"
            onClick={() => save({ ...n, grade: n.grade === g ? 0 : g })}
            aria-pressed={n.grade === g}
            className={`w-7 h-7 rounded-full border text-[12px] font-semibold ${n.grade >= g ? 'bg-gold text-paper border-gold' : 'border-line text-muted'}`}
          >
            {g}
          </button>
        ))}
      </div>
      <textarea
        value={n.text}
        onChange={(e) => setN({ ...n, text: e.target.value })}
        onBlur={() => save(n)}
        rows={3}
        placeholder="Your notes: film, fit, landing spot…"
        className="w-full rounded-lg border border-line bg-paper p-2 text-[14px]"
      />
      <p className="text-[11px] text-muted">Saved in this browser.</p>
    </div>
  );
};

const Row: React.FC<{
  c: Card;
  rank: number;
  board?: BoardPlayer;
  adp?: number;
  owner?: string;
  mine?: boolean;
  onNote: () => void;
}> = ({ c, rank, board, adp, owner, mine, onNote }) => {
  const [open, setOpen] = useState(false);
  const note = readNote(c.college_id);
  const shareLabel = c.pos === 'RB' ? 'of team scrimmage yards' : c.pos === 'QB' ? 'of team passing yards' : 'of team receiving yards and TDs';
  return (
    <li className={mine ? 'bg-ink-soft -mx-4 px-4 sm:mx-0 sm:px-3 sm:rounded-lg' : 'sm:px-3'}>
      <button
        type="button"
        onClick={() => {
          if (!open) track('rookie_open', { props: { pos: c.pos, model: c.model } });
          setOpen(!open);
        }}
        aria-expanded={open}
        className="w-full flex items-center gap-3 py-3 text-left"
      >
        <span className="w-7 text-muted text-[12px]">{rank}</span>
        <span className="flex-1 min-w-0">
          <span className="block font-semibold truncate">
            {c.name}
            {note.grade ? <span className="ml-2 text-[11px] text-gold">★{note.grade}</span> : null}
          </span>
          <span className="block text-[12px] text-muted truncate">
            {c.pos} · {c.model === 'post' ? `${board?.team ?? c.team} · ${c.year} pick ${c.pick}` : `${c.team} · ${c.seasons} seasons · ${c.stars ? `${c.stars}★ recruit` : 'unranked recruit'}`}
            {adp ? ` · rookie ADP ${adp.toFixed(1)}` : ''}
            {c.model === 'post' && c.best_rank && c.best_rank <= TOP[c.pos] ? (
              <span className="text-up">{` · ${c.pos}${c.best_rank} season (model had ${pct(c.model_odds ?? 0)})`}</span>
            ) : null}
            {owner ? ` · ${mine ? 'yours' : owner}` : ''}
          </span>
        </span>
        <span className="text-right shrink-0">
          <span className="block display text-[20px] text-ink">{c.hit_odds >= 1 ? 'Hit' : pct(c.hit_odds)}</span>
          <span className="block text-[11px] text-muted">{board ? `value ${fmt(board.value)}` : c.model === 'pre' ? 'if drafted' : 'hit odds'}</span>
        </span>
        <ChevronDown className={`w-4 h-4 text-muted shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && (
        <div className="pb-4 pl-10 space-y-4 text-[14px]">
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <dt className="text-[11px] text-muted">Best season share</dt>
              <dd className="font-semibold">{pct(c.profile.dominator)}</dd>
              <dd className="text-[11px] text-muted">{shareLabel}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted">{c.pos === 'QB' ? 'Became a starter at' : 'Broke out at'}</dt>
              <dd className="font-semibold">about {c.profile.breakout_age.toFixed(1)}</dd>
              <dd className="text-[11px] text-muted">estimated from recruiting class</dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted">Final season share</dt>
              <dd className="font-semibold">{pct(c.profile.final_share)}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted">{c.pos === 'QB' ? 'Yards per attempt' : 'Rec. yards per team pass'}</dt>
              <dd className="font-semibold">{c.profile.yprr_proxy.toFixed(2)}</dd>
            </div>
          </dl>
          <div>
            <p className="text-[12px] text-muted mb-1">Closest college profiles among past draft picks</p>
            <ul className="space-y-1">
              {c.comps.map((m) => (
                <li key={`${m.name}${m.year}`} className="flex justify-between gap-3">
                  <span>
                    {m.name} <span className="text-muted text-[12px]">· {m.year} pick {m.pick}</span>
                  </span>
                  <span className={`text-[12px] ${m.hit ? 'text-up' : 'text-muted'}`}>
                    {m.best_rank ? `best ${c.pos}${m.best_rank}` : 'never a top finish'}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <Notes id={c.college_id} onChange={onNote} />
        </div>
      )}
    </li>
  );
};

export const RookiesScreen: React.FC = () => {
  const { evaluation } = useRoster();
  const settings = evaluation?.settings;
  const { data: board } = useBoard(settings);
  const { owners, idOf, me } = useOwnership();
  const [data, setData] = useState<Prospects | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('rookies');
  const [pos, setPos] = useState<(typeof POS)[number]>('All');
  const [adp, setAdp] = useState<Map<string, number>>(new Map());
  const [, bump] = useState(0);

  useEffect(() => {
    fetch('/api/rookies/prospects')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('Could not load rookie data'))))
      .then(setData)
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    fetch(`/api/rookies/adp?fmt=${settings?.superflex ? 'sf' : '1qb'}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setAdp(new Map((j?.players || []).map((p: { player_id: string; adp: number }) => [p.player_id, p.adp]))))
      .catch(() => undefined);
  }, [settings?.superflex]);

  const bySleeper = useMemo(() => new Map((board?.players || []).filter((p) => p.sleeper_id).map((p) => [p.sleeper_id!, p])), [board]);

  // Rookies: blend our hit odds with the market (Futures Value): average of the two ranks.
  const rookies = useMemo(() => {
    if (!data) return [];
    const list = data.rookies.filter((c) => pos === 'All' || c.pos === pos);
    const byOdds = [...list].sort((a, b) => b.hit_odds - a.hit_odds);
    const oddsRank = new Map(byOdds.map((c, i) => [c.college_id, i]));
    const valued = list.filter((c) => c.sleeper_id && bySleeper.get(c.sleeper_id));
    const byValue = [...valued].sort((a, b) => bySleeper.get(b.sleeper_id!)!.value - bySleeper.get(a.sleeper_id!)!.value);
    const valueRank = new Map(byValue.map((c, i) => [c.college_id, i]));
    const score = (c: Card) => {
      const o = oddsRank.get(c.college_id)!;
      const v = valueRank.get(c.college_id);
      return v == null ? o + list.length / 3 : (o + v) / 2; // no market value: trust the model, but rank below valued players
    };
    return [...list].sort((a, b) => score(a) - score(b));
  }, [data, pos, bySleeper]);

  // All positions: rank by where each player sits within his own position, since RBs hit more often than WRs overall.
  const college = useMemo(() => {
    if (!data) return [];
    if (pos !== 'All') return data.prospects.filter((c) => c.pos === pos);
    const pctile = new Map<string, number>();
    for (const p of ['QB', 'RB', 'WR', 'TE']) {
      const g = data.prospects.filter((c) => c.pos === p);
      g.forEach((c, i) => pctile.set(c.college_id, i / g.length));
    }
    return [...data.prospects].sort((a, b) => pctile.get(a.college_id)! - pctile.get(b.college_id)! || b.hit_odds - a.hit_odds);
  }, [data, pos]);

  if (error) return <p role="alert" className="text-down">{error}</p>;
  if (!data)
    return (
      <p className="flex items-center gap-2 text-muted py-8">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading rookies…
      </p>
    );

  const m = pos === 'All' ? null : data.metrics[pos];
  const list = tab === 'rookies' ? rookies : college;
  const nextClass = data.prospects[0]?.year;

  return (
    <div className="space-y-5">
      <div className="flex gap-2">
        {(
          [
            ['rookies', 'Drafted rookies'],
            ['college', nextClass ? `${nextClass} prospects` : 'College prospects'],
          ] as const
        ).map(([t, label]) => (
          <button
            key={t}
            type="button"
            onClick={() => {
              setTab(t);
              track('rookies_tab', { props: { tab: t } });
            }}
            aria-pressed={tab === t}
            className={`px-3 py-1.5 rounded-full text-[13px] font-semibold border ${tab === t ? 'bg-ink text-paper border-ink' : 'border-line text-muted'}`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="flex gap-2 flex-wrap">
        {POS.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => setPos(p)}
            aria-pressed={pos === p}
            className={`px-3 py-1 rounded-full text-[12px] border ${pos === p ? 'bg-gold/15 border-gold text-ink' : 'border-line text-muted'}`}
          >
            {p}
          </button>
        ))}
      </div>

      <p className="text-[13px] text-muted">
        {tab === 'rookies'
          ? 'The last two rookie classes, ranked by our hit odds and Futures Value together. '
          : `College players who could enter the ${nextClass} draft, ranked by college production alone. Each number is the chance he becomes a fantasy starter if he's drafted; most won't be. `}
        A hit is a top-{pos === 'All' ? '24 RB/WR or top-12 QB/TE' : `${TOP[pos]} ${pos}`} points-per-game season in his first three years. Learned from the {data.training_classes} draft
        classes.
        {m
          ? ` In testing on classes it hadn't seen, it ranked a ${pos} hit above a miss ${pct(tab === 'rookies' ? m.post.auc : m.pre.auc)} of the time${tab === 'rookies' ? ` (draft slot alone: ${pct(m.capital_only.auc)})` : ''}.`
          : ''}{' '}
        No combine or film yet: add your own grade and notes on any player.
      </p>

      {list.length === 0 ? (
        <p className="text-muted">No players here.</p>
      ) : (
        <ol className="divide-y divide-line border-y border-line">
          {list.slice(0, tab === 'college' && pos === 'All' ? 100 : 150).map((c, i) => {
            const bp = c.sleeper_id ? bySleeper.get(c.sleeper_id) : undefined;
            const own = bp ? owners.get(idOf(bp)) : undefined;
            return (
              <Row
                key={c.college_id}
                c={c}
                rank={i + 1}
                board={bp}
                adp={c.sleeper_id ? adp.get(c.sleeper_id) : undefined}
                owner={own?.name}
                mine={!!own && own.id === me}
                onNote={() => bump((x) => x + 1)}
              />
            );
          })}
        </ol>
      )}
      <p className="text-[11px] text-muted">College data: CollegeFootballData.com. Updated {data.built}.</p>
    </div>
  );
};
