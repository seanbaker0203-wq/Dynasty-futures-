import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Loader2 } from 'lucide-react';
import { useRoster } from '../context/RosterContext';
import { useBoard } from '../lib/useBoard';
import { fmt } from '../lib/leagueStats';
import { track } from '../lib/track';
import { useOwnership } from './ValuesScreen';
import type { BoardPlayer } from '../types';
import { useAccount } from '../context/AccountContext';
import { useScoutSync, type ProspectCard } from '../lib/scouting';
import { AthleticProfile, MyBoard, ReportBadge, ReportEditor } from '../components/Scouting';
import { RookieAccuracy } from '../components/RookieAccuracy';

type Card = ProspectCard;
interface Metric {
  players: number;
  hits: number;
  pre: { loco_auc: number };
  post: { loco_auc: number };
}
interface Prospects {
  built: string;
  hit_definition: string;
  training_classes: string;
  metrics: Record<string, Metric>;
  rookies: Card[];
  prospects: Card[];
}
type Tab = 'rookies' | 'college' | 'board' | 'accuracy';
const POS = ['All', 'QB', 'RB', 'WR', 'TE'] as const;
const TOP: Record<string, number> = { QB: 12, RB: 24, WR: 24, TE: 12 };
const pct = (x: number) => `${Math.round(x * 100)}%`;

const Row: React.FC<{
  c: Card;
  rank: number;
  board?: BoardPlayer;
  adp?: number;
  owner?: string;
  mine?: boolean;
}> = ({ c, rank, board, adp, owner, mine }) => {
  const [open, setOpen] = useState(false);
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
            <ReportBadge id={c.college_id} />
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
          <span className="block text-[11px] text-muted">{board ? `value ${fmt(board.value)}` : c.model === 'post' ? 'hit odds' : 'if drafted'}</span>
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
              <dd className="text-[11px] text-muted">{c.model === 'post' ? 'from his birth date' : 'estimated from recruiting class'}</dd>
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
          {c.model === 'post' && c.landing && (
            <p className="text-[13px]">
              <span className="text-muted">Landing spot ({c.nfl_team}): </span>
              {c.pos === 'RB' ? `${pct(c.landing.vacated_carries)} of last year's carries left` : `${pct(c.landing.vacated_targets)} of last year's targets left`}
              {c.landing.pos_ahead ? `; the team also drafted ${c.landing.pos_ahead} ${c.pos} ahead of him` : ''}. Age {c.draft_age} as a rookie.{' '}
              <span className="text-muted text-[12px]">Shown for context: in our tests, landing spot didn't predict three-year results.</span>
            </p>
          )}
          <div>
            <p className="text-[12px] text-muted mb-1">{c.model === 'post' ? 'Closest past picks (college profile, size and draft slot)' : 'Closest college profiles among past draft picks'}</p>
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
          <div>
            <p className="text-[12px] text-muted mb-1">Athleticism</p>
            <AthleticProfile c={c} />
          </div>
          <ReportEditor c={c} />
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
  const { client, session } = useAccount();
  useScoutSync(client, session?.user.id);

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

  const cards = new Map([...data.rookies, ...data.prospects].map((c) => [c.college_id, c]));
  const list = tab === 'rookies' ? rookies : tab === 'college' ? college : [];
  const nextClass = data.prospects[0]?.year;

  return (
    <div className="space-y-5">
      <div className="flex gap-2 flex-wrap">
        {(
          [
            ['rookies', 'Drafted rookies'],
            ['college', nextClass ? `${nextClass} prospects` : 'College prospects'],
            ['board', 'My board'],
            ['accuracy', 'How accurate?'],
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
      {tab === 'accuracy' ? (
        <RookieAccuracy />
      ) : tab === 'board' ? (
        <MyBoard cards={cards} />
      ) : (
        <>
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
          ? 'The last two rookie classes, ranked by our hit odds and the market (Futures Value) together: in ten years of backtesting, model plus market edged out expert rankings. '
          : `College players who could enter the ${nextClass} draft, ranked by college production alone. That's a rough guide: before the draft, real scouting ranks prospects much better than stats do, so pair it with your own reports. Each number is the chance he becomes a fantasy starter if he's drafted; most won't be. `}
        A hit is a top-{pos === 'All' ? '24 RB/WR or top-12 QB/TE' : `${TOP[pos]} ${pos}`} points-per-game season in his first three years. Learned from the {data.training_classes} draft
        classes; see "How accurate?" for how it did on the last ten drafts.{' '}
        Open any player to see his athletic profile and write your own scouting report.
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
              />
            );
          })}
        </ol>
      )}
        </>
      )}
      <p className="text-[11px] text-muted">
        College data provided by CollegeFootballData.com; combine measurements from Pro Football Reference via nflverse. Updated {data.built}.
      </p>
    </div>
  );
};
