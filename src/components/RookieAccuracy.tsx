import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

type Pos = 'QB' | 'RB' | 'WR' | 'TE' | 'ALL';
type Score = Record<Pos, { auc: number | null; spearman_pts?: number; n?: number; hits?: number }>;
interface ClassCard {
  holdout: boolean;
  market_timing: 'pre' | 'post' | null;
  auc: Record<string, number | null>;
  hits: number;
  players: number;
  model_top12: { name: string; pos: string; pick: number; odds: number; hit: number; best_rank: number | null }[];
  disagreements: { name: string; pos: string; pick: number; model_rank: number; market_rank: number; hit: number; best_rank: number | null }[];
}
interface Backtest {
  built: string;
  years: number[];
  dev_years: number[];
  holdout_years: number[];
  market_years: number[];
  hit_definition: string;
  all_years: Record<string, Score>;
  holdout: Record<string, Score>;
  market_years_only: Record<string, Score>;
  top24: Record<string, { hits_per_class: number; pts_per_class: number }>;
  top24_holdout: Record<string, { hits_per_class: number; pts_per_class: number }>;
  vs_market_bootstrap: Record<string, { diff: number; lo90: number; hi90: number; p_better: number }>;
  classes: Record<string, ClassCard>;
}

const ROWS: [string, string][] = [
  ['v2', 'Our model'],
  ['market', 'Expert consensus'],
  ['draft_slot', 'NFL draft order'],
  ['v2+market', 'Our model + market'],
];
const POS: Pos[] = ['QB', 'RB', 'WR', 'TE', 'ALL'];
const pct = (x: number | null | undefined) => (x == null ? '–' : (x * 100).toFixed(1));

const ScoreTable: React.FC<{ s: Record<string, Score>; title: string; note: string }> = ({ s, title, note }) => {
  const best = (p: Pos) => Math.max(...ROWS.map(([k]) => s[k]?.[p]?.auc ?? 0));
  return (
    <div>
      <h3 className="display text-[18px] text-ink">{title}</h3>
      <p className="text-[12px] text-muted mb-2">{note}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-[13px] border-collapse min-w-[420px]">
          <thead>
            <tr className="border-b border-line text-left text-muted text-[11px]">
              <th className="py-1 font-normal">Ranking</th>
              {POS.map((p) => (
                <th key={p} className="font-normal text-right w-14">
                  {p === 'ALL' ? 'All' : p}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS.filter(([k]) => s[k]).map(([k, label]) => (
              <tr key={k} className="border-b border-line">
                <td className="py-1.5 font-semibold">{label}</td>
                {POS.map((p) => {
                  const v = s[k]?.[p]?.auc ?? null;
                  return (
                    <td key={p} className={`text-right tabular-nums ${v != null && v === best(p) ? 'text-up font-semibold' : ''}`}>
                      {pct(v)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

/** How the rookie model did on the last ten NFL drafts, each ranked using only what was known on draft day. */
export const RookieAccuracy: React.FC = () => {
  const [d, setD] = useState<Backtest | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [year, setYear] = useState<string | null>(null);
  useEffect(() => {
    fetch('/api/rookies/backtest')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('No accuracy report yet'))))
      .then((j: Backtest) => {
        setD(j);
        setYear(String(j.years[j.years.length - 1]));
      })
      .catch((e) => setErr(e.message));
  }, []);
  if (err) return <p className="text-muted">{err}</p>;
  if (!d)
    return (
      <p className="flex items-center gap-2 text-muted py-6">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading…
      </p>
    );
  const first = d.years[0];
  const last = d.years[d.years.length - 1];
  const b = d.vs_market_bootstrap['v2+market'];
  const c = year ? d.classes[year] : null;
  return (
    <div className="space-y-8 text-[14px]">
      <div className="space-y-2">
        <p>
          We replayed the last ten NFL drafts ({first}–{last}). For each class the model learned only from earlier classes whose results were already
          known, and used only what was public on draft day: college production, combine, age and draft slot. Then we checked who actually became a
          fantasy starter: {d.hit_definition}.
        </p>
        <p className="text-muted text-[13px]">
          Numbers below are the share of the time each ranking put a player who hit above one who didn't (50 = a coin flip, 100 = perfect). Expert
          consensus is published dynasty rookie rankings from right after each draft ({d.market_years[0]}–{d.market_years[d.market_years.length - 1]};
          2020 only from just before it).
        </p>
      </div>

      <ScoreTable
        s={d.holdout}
        title={`Final exam: ${d.holdout_years[0]}–${d.holdout_years[d.holdout_years.length - 1]}`}
        note="These classes were held back while we built the model and scored once at the end."
      />
      <ScoreTable
        s={d.market_years_only}
        title={`Head to head with the experts: ${d.market_years.join(', ')}`}
        note={`Our model plus the market beat expert consensus by ${(b.diff * 100).toFixed(1)} points (likely range ${(b.lo90 * 100).toFixed(1)} to ${(b.hi90 * 100).toFixed(1)}; ahead in ${Math.round(b.p_better * 100)}% of resamples). Small, but consistent.`}
      />
      <ScoreTable
        s={d.all_years}
        title={`All ten drafts: ${first}–${last}`}
        note={`Includes ${d.dev_years[0]}–${d.dev_years[d.dev_years.length - 1]}, the years we used to choose features, so it flatters the model a little.`}
      />

      <div>
        <h3 className="display text-[18px] text-ink">If you'd drafted the top 24 rookies each year</h3>
        <p className="text-[12px] text-muted mb-2">Average starters found per class, and their combined fantasy points over three seasons.</p>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {ROWS.filter(([k]) => d.top24[k]).map(([k, label]) => (
            <div key={k} className="rounded-lg border border-line p-3">
              <p className="text-[11px] text-muted">{label}</p>
              <p className="display text-[22px] text-ink">{d.top24[k].hits_per_class.toFixed(1)}</p>
              <p className="text-[11px] text-muted">
                {d.top24[k].pts_per_class.toLocaleString()} pts · final exam {d.top24_holdout[k]?.hits_per_class.toFixed(1) ?? '–'}
              </p>
            </div>
          ))}
        </div>
      </div>

      <div>
        <h3 className="display text-[18px] text-ink">Class report cards</h3>
        <div className="flex gap-2 flex-wrap my-2">
          {d.years.map((y) => (
            <button
              key={y}
              type="button"
              aria-pressed={year === String(y)}
              onClick={() => setYear(String(y))}
              className={`px-3 py-1 rounded-full text-[12px] border ${year === String(y) ? 'bg-gold/15 border-gold text-ink' : 'border-line text-muted'}`}
            >
              {y}
            </button>
          ))}
        </div>
        {c && (
          <div className="space-y-4">
            <p className="text-[13px] text-muted">
              {c.hits} of {c.players} drafted QB/RB/WR/TE hit. Ranking score: our model {pct(c.auc.v2)}, draft order {pct(c.auc.draft_slot)}
              {c.auc.market != null ? `, experts ${pct(c.auc.market)}${c.market_timing === 'pre' ? ' (pre-draft)' : ''}` : ''}.
              {c.holdout ? ' Final-exam year.' : ''}
            </p>
            <div className="grid sm:grid-cols-2 gap-6">
              <div>
                <p className="text-[12px] text-muted mb-1">The model's top 12 that spring</p>
                <ol className="divide-y divide-line border-y border-line">
                  {c.model_top12.map((p, i) => (
                    <li key={p.name} className="flex items-center gap-2 py-1.5 text-[13px]">
                      <span className="w-5 text-muted text-[11px]">{i + 1}</span>
                      <span className="flex-1 min-w-0 truncate">
                        {p.name} <span className="text-muted text-[11px]">{p.pos} · pick {p.pick}</span>
                      </span>
                      <span className={`text-[12px] ${p.hit ? 'text-up font-semibold' : 'text-muted'}`}>
                        {p.hit ? `hit · ${p.pos}${p.best_rank}` : p.best_rank ? `${p.pos}${p.best_rank}` : 'miss'}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
              <div>
                <p className="text-[12px] text-muted mb-1">Biggest disagreements with the experts</p>
                {c.disagreements.length ? (
                  <ul className="divide-y divide-line border-y border-line">
                    {c.disagreements.map((p) => (
                      <li key={p.name} className="py-1.5 text-[13px]">
                        <span className="flex justify-between gap-2">
                          <span className="truncate">
                            {p.name} <span className="text-muted text-[11px]">{p.pos} · pick {p.pick}</span>
                          </span>
                          <span className={`text-[12px] shrink-0 ${p.hit ? 'text-up font-semibold' : 'text-muted'}`}>{p.hit ? `hit · ${p.pos}${p.best_rank}` : 'miss'}</span>
                        </span>
                        <span className="block text-[11px] text-muted">
                          Our model had him #{p.model_rank}; the experts had him {p.market_rank > p.model_rank ? 'much lower' : 'much higher'} ·{' '}
                          {(p.model_rank < p.market_rank) === !!p.hit ? 'model was right' : 'experts were right'}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[13px] text-muted">No expert rankings saved for this class.</p>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
      <p className="text-[11px] text-muted">
        NFL results through this week count; the newest class has played under two seasons, so it's judged on its first two. NFL stats from nflverse.
        Updated {d.built}.
      </p>
    </div>
  );
};
