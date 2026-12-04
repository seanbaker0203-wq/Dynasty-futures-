import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer } from 'lucide-react';
import { useAccount } from '../context/AccountContext';
import { track } from '../lib/track';
import {
  RUBRIC,
  TIERS,
  averageGrade,
  blankReport,
  broad,
  inches,
  overallOf,
  saveReport,
  useScoutReports,
  type ProspectCard,
  type ScoutReport,
  type Tier,
} from '../lib/scouting';

const pct = (x: number) => `${Math.round(x * 100)}%`;
const TOP: Record<string, number> = { QB: 12, RB: 24, WR: 24, TE: 12 };
const TIER_STYLE: Record<Tier, string> = {
  Elite: 'bg-gold text-paper border-gold',
  Starter: 'bg-ink text-paper border-ink',
  Flex: 'bg-ink-soft text-ink border-line',
  Stash: 'bg-paper text-ink border-line',
  Pass: 'bg-paper text-muted border-line',
};

/** Athletic profile: 0-10 scores against every combine tester at the position since 2000, plus the measurements. */
export const AthleticProfile: React.FC<{ c: ProspectCard }> = ({ c }) => {
  const a = c.athletic;
  if (!a)
    return (
      <p className="text-[12px] text-muted">
        {c.model === 'post' ? "Didn't test at the combine." : `Combine results arrive in late February ${c.year}.`}
      </p>
    );
  const t = a.tests;
  const bits = [
    t.ht && t.wt ? `${inches(t.ht)}, ${t.wt} lb` : '',
    t.forty ? `${t.forty.toFixed(2)} forty` : '',
    t.vertical ? `${t.vertical}" vertical` : '',
    t.broad ? `${broad(t.broad)} broad` : '',
    t.cone ? `${t.cone.toFixed(2)} 3-cone` : '',
    t.shuttle ? `${t.shuttle.toFixed(2)} shuttle` : '',
    t.speed_score ? `speed score ${t.speed_score}` : '',
  ].filter(Boolean);
  const Score: React.FC<{ label: string; v?: number; big?: boolean }> = ({ label, v, big }) => (
    <div>
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className={`font-semibold ${big ? 'display text-[20px]' : ''}`}>{v == null ? '–' : v.toFixed(1)}</dd>
    </div>
  );
  return (
    <div>
      <dl className="grid grid-cols-4 gap-3">
        <Score label="Athletic score" v={a.athletic} big />
        <Score label="Speed (for his size)" v={a.speed} />
        <Score label="Burst (jumps)" v={a.burst} />
        <Score label="Agility" v={a.agility} />
      </dl>
      <p className="text-[12px] text-muted mt-1">{bits.join(' · ')}. Scores out of 10 against every {c.pos} tested at the combine since 2000.</p>
    </div>
  );
};

/** Your scouting report on one player: tier, 1-5 trait grades with notes, film watched, overall, notes. */
export const ReportEditor: React.FC<{ c: ProspectCard }> = ({ c }) => {
  const { reports, status } = useScoutReports();
  const { session } = useAccount();
  const saved = reports[c.college_id];
  const [r, setR] = useState<ScoutReport>(() => ({ ...blankReport(c), ...(saved || {}), name: c.name, pos: c.pos, class_year: c.year }));
  const [openNote, setOpenNote] = useState<string | null>(null);
  useEffect(() => {
    if (saved && saved.updated_at > r.updated_at) setR({ ...saved, name: c.name, pos: c.pos, class_year: c.year });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved?.updated_at]);
  const commit = (next: ScoutReport) => {
    setR(next);
    saveReport(next);
    track('scout_report_saved', { props: { pos: c.pos } });
  };
  const avg = averageGrade(r);
  return (
    <div className="space-y-4 border-t border-line pt-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h3 className="display text-[18px] text-ink">Your scouting report</h3>
        <span className="text-[11px] text-muted">
          {status.error ?? (session ? (status.synced ? 'Saved to your account' : 'Saving to your account…') : 'Saved in this browser. Sign in to keep reports on every device.')}
        </span>
      </div>

      <div className="flex gap-2 flex-wrap" role="group" aria-label="Tier">
        {TIERS.map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={r.tier === t}
            onClick={() => commit({ ...r, tier: r.tier === t ? null : t })}
            className={`px-3 py-1 rounded-full text-[12px] font-semibold border ${r.tier === t ? TIER_STYLE[t] : 'border-line text-muted'}`}
          >
            {t}
          </button>
        ))}
      </div>

      <ul className="space-y-2">
        {RUBRIC[c.pos].map((tr) => (
          <li key={tr.key}>
            <div className="flex items-center gap-3 flex-wrap">
              <span className="w-40 min-w-0">
                <span className="block text-[14px] font-semibold">{tr.label}</span>
                <span className="block text-[11px] text-muted leading-tight">{tr.hint}</span>
              </span>
              <span className="flex gap-1">
                {[1, 2, 3, 4, 5].map((g) => (
                  <button
                    key={g}
                    type="button"
                    aria-label={`${tr.label} ${g} of 5`}
                    aria-pressed={r.grades[tr.key] === g}
                    onClick={() => commit({ ...r, grades: { ...r.grades, [tr.key]: r.grades[tr.key] === g ? 0 : g } })}
                    className={`w-8 h-8 rounded-full border text-[12px] font-semibold ${(r.grades[tr.key] || 0) >= g ? 'bg-gold text-paper border-gold' : 'border-line text-muted'}`}
                  >
                    {g}
                  </button>
                ))}
              </span>
              <button type="button" onClick={() => setOpenNote(openNote === tr.key ? null : tr.key)} className="text-[12px] text-muted underline">
                {r.trait_notes[tr.key]?.trim() ? 'Edit note' : 'Note'}
              </button>
            </div>
            {(openNote === tr.key || r.trait_notes[tr.key]?.trim()) && (
              <input
                value={r.trait_notes[tr.key] || ''}
                onChange={(e) => setR({ ...r, trait_notes: { ...r.trait_notes, [tr.key]: e.target.value } })}
                onBlur={() => commit(r)}
                placeholder={`What you saw: ${tr.label.toLowerCase()}`}
                className="mt-1 w-full rounded-lg border border-line bg-paper p-2 text-[13px]"
              />
            )}
          </li>
        ))}
      </ul>

      <div className="flex items-center gap-3 flex-wrap text-[14px]">
        <label htmlFor={`ov-${c.college_id}`} className="font-semibold">
          Overall
        </label>
        <select
          id={`ov-${c.college_id}`}
          value={r.overall ?? ''}
          onChange={(e) => commit({ ...r, overall: e.target.value ? Number(e.target.value) : null })}
          className="rounded-lg border border-line bg-paper px-2 py-1"
        >
          <option value="">{avg ? `Average of traits (${avg.toFixed(1)})` : 'Average of traits'}</option>
          {[5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1].map((g) => (
            <option key={g} value={g}>
              {g.toFixed(1)}
            </option>
          ))}
        </select>
      </div>

      <input
        value={r.games}
        onChange={(e) => setR({ ...r, games: e.target.value })}
        onBlur={() => commit(r)}
        placeholder="Film watched: e.g. 2026 vs Oregon, Penn State, Texas"
        className="w-full rounded-lg border border-line bg-paper p-2 text-[13px]"
      />
      <textarea
        value={r.notes}
        onChange={(e) => setR({ ...r, notes: e.target.value })}
        onBlur={() => commit(r)}
        rows={3}
        placeholder="Summary: strengths, concerns, best fit, what he needs to land in"
        className="w-full rounded-lg border border-line bg-paper p-2 text-[14px]"
      />
    </div>
  );
};

/** Badge for list rows. */
export const ReportBadge: React.FC<{ id: string }> = ({ id }) => {
  const { reports } = useScoutReports();
  const r = reports[id];
  if (!r) return null;
  const o = overallOf(r);
  return (
    <span className="ml-2 text-[11px] text-gold font-semibold">
      {r.tier ?? ''}
      {o ? ` ${o.toFixed(1)}` : ''}
    </span>
  );
};

const tierIndex = (t: Tier | null) => (t ? TIERS.indexOf(t) : TIERS.length);
const sortReports = (a: ScoutReport, b: ScoutReport) => tierIndex(a.tier) - tierIndex(b.tier) || (overallOf(b) ?? 0) - (overallOf(a) ?? 0);

/** Your graded players, in tiers, next to the model. */
export const MyBoard: React.FC<{ cards: Map<string, ProspectCard> }> = ({ cards }) => {
  const { reports } = useScoutReports();
  const all = useMemo(() => Object.values(reports).filter((r) => r.name), [reports]);
  const classes = useMemo(() => [...new Set(all.map((r) => r.class_year))].sort((a, b) => b - a), [all]);
  const [year, setYear] = useState<number | null>(null);
  const [pos, setPos] = useState<'All' | ScoutReport['pos']>('All');
  const [printing, setPrinting] = useState(false);
  const cls = year ?? classes[0] ?? null;
  const list = all.filter((r) => r.class_year === cls && (pos === 'All' || r.pos === pos)).sort(sortReports);

  // Where you and the model disagree: your rank vs the model's rank among the same players at the position.
  const gap = useMemo(() => {
    const out = new Map<string, number>();
    for (const p of ['QB', 'RB', 'WR', 'TE'] as const) {
      const mine = all.filter((r) => r.class_year === cls && r.pos === p && cards.get(r.key)).sort(sortReports);
      const model = [...mine].sort((a, b) => cards.get(b.key)!.hit_odds - cards.get(a.key)!.hit_odds);
      mine.forEach((r, i) => out.set(r.key, model.indexOf(r) - i));
    }
    return out;
  }, [all, cls, cards]);

  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    window.addEventListener('afterprint', done);
    const t = setTimeout(() => window.print(), 300);
    return () => {
      clearTimeout(t);
      window.removeEventListener('afterprint', done);
    };
  }, [printing]);

  if (!all.length)
    return (
      <p className="text-muted text-[14px]">
        No reports yet. Open any rookie or prospect and grade him: tier, traits, film watched and notes. Your board and portfolio build from
        those reports.
      </p>
    );

  return (
    <div className="space-y-4">
      <div className="flex gap-2 flex-wrap items-center">
        {classes.map((y) => (
          <button
            key={y}
            type="button"
            aria-pressed={cls === y}
            onClick={() => setYear(y)}
            className={`px-3 py-1 rounded-full text-[12px] border ${cls === y ? 'bg-gold/15 border-gold text-ink' : 'border-line text-muted'}`}
          >
            {y} class
          </button>
        ))}
        <span className="w-px h-5 bg-line mx-1" />
        {(['All', 'QB', 'RB', 'WR', 'TE'] as const).map((p) => (
          <button
            key={p}
            type="button"
            aria-pressed={pos === p}
            onClick={() => setPos(p)}
            className={`px-3 py-1 rounded-full text-[12px] border ${pos === p ? 'bg-gold/15 border-gold text-ink' : 'border-line text-muted'}`}
          >
            {p}
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            track('scout_portfolio_print', {});
            setPrinting(true);
          }}
          className="ml-auto flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-line text-[13px] font-semibold"
        >
          <Printer className="w-4 h-4" aria-hidden /> Print portfolio
        </button>
      </div>

      <ol className="divide-y divide-line border-y border-line">
        {list.map((r, i) => {
          const c = cards.get(r.key);
          const g = gap.get(r.key) ?? 0;
          const o = overallOf(r);
          return (
            <li key={r.key} className="flex items-center gap-3 py-3">
              <span className="w-7 text-muted text-[12px]">{i + 1}</span>
              <span className="flex-1 min-w-0">
                <span className="block font-semibold truncate">{r.name}</span>
                <span className="block text-[12px] text-muted truncate">
                  {r.pos}
                  {c ? ` · ${c.model === 'post' ? `pick ${c.pick}` : c.team}` : ''}
                  {r.games ? ` · film: ${r.games}` : ''}
                </span>
              </span>
              {g >= 3 && <span className="text-[11px] text-up shrink-0">you're higher than the model</span>}
              {g <= -3 && <span className="text-[11px] text-down shrink-0">you're lower than the model</span>}
              <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border shrink-0 ${r.tier ? TIER_STYLE[r.tier] : 'border-line text-muted'}`}>{r.tier ?? 'No tier'}</span>
              <span className="text-right shrink-0 w-16">
                <span className="block display text-[20px] text-ink">{o ? o.toFixed(1) : '–'}</span>
                <span className="block text-[11px] text-muted">{c ? `model ${c.hit_odds >= 1 ? 'hit' : pct(c.hit_odds)}` : ''}</span>
              </span>
            </li>
          );
        })}
      </ol>
      {printing && cls && <Portfolio year={cls} reports={all.filter((r) => r.class_year === cls).sort(sortReports)} cards={cards} />}
    </div>
  );
};

/** Printable portfolio: a summary board, then one page per player. Only this part prints. */
const Portfolio: React.FC<{ year: number; reports: ScoutReport[]; cards: Map<string, ProspectCard> }> = ({ year, reports, cards }) => {
  const byPos = (['QB', 'RB', 'WR', 'TE'] as const).map((p) => [p, reports.filter((r) => r.pos === p)] as const).filter(([, l]) => l.length);
  return createPortal(
    <div className="print-root text-black bg-white">
      <section className="p-8">
        <h1 className="text-[28px] font-bold">{year} rookie scouting portfolio</h1>
        <p className="text-[12px] mb-6">
          Chase Rings · {new Date().toLocaleDateString()} · Grades are the scout's own; hit odds are the Chase Rings prospect model.
        </p>
        {byPos.map(([p, l]) => (
          <div key={p} className="mb-5">
            <h2 className="text-[18px] font-bold mb-1">{p}</h2>
            <table className="w-full text-[12px] border-collapse">
              <thead>
                <tr className="border-b border-black text-left">
                  <th className="py-1 w-8">#</th>
                  <th>Player</th>
                  <th>School / pick</th>
                  <th>Tier</th>
                  <th>Overall</th>
                  <th>Model</th>
                  <th>Athletic</th>
                </tr>
              </thead>
              <tbody>
                {l.map((r, i) => {
                  const c = cards.get(r.key);
                  return (
                    <tr key={r.key} className="border-b border-gray-300">
                      <td className="py-1">{i + 1}</td>
                      <td className="font-semibold">{r.name}</td>
                      <td>{c ? (c.model === 'post' ? `pick ${c.pick}` : c.team) : ''}</td>
                      <td>{r.tier ?? ''}</td>
                      <td>{overallOf(r)?.toFixed(1) ?? ''}</td>
                      <td>{c ? (c.hit_odds >= 1 ? 'hit' : pct(c.hit_odds)) : ''}</td>
                      <td>{c?.athletic?.athletic?.toFixed(1) ?? ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
      </section>
      {reports.map((r) => {
        const c = cards.get(r.key);
        const rubric = RUBRIC[r.pos];
        return (
          <section key={r.key} className="p-8 break-before-page">
            <h2 className="text-[24px] font-bold">{r.name}</h2>
            <p className="text-[13px] mb-3">
              {r.pos}
              {c ? ` · ${c.team}${c.model === 'post' ? ` · ${c.year} pick ${c.pick}` : ` · ${c.seasons} college seasons`}` : ''} · Tier: {r.tier ?? '–'} · Overall:{' '}
              {overallOf(r)?.toFixed(1) ?? '–'}
            </p>
            <table className="w-full text-[12px] border-collapse mb-3">
              <tbody>
                {rubric.map((t) => (
                  <tr key={t.key} className="border-b border-gray-300 align-top">
                    <td className="py-1 w-40 font-semibold">{t.label}</td>
                    <td className="w-12">{r.grades[t.key] ? `${r.grades[t.key]}/5` : '–'}</td>
                    <td>{r.trait_notes[t.key] || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {r.games && <p className="text-[12px] mb-2"><b>Film watched:</b> {r.games}</p>}
            {r.notes && <p className="text-[13px] mb-3 whitespace-pre-wrap">{r.notes}</p>}
            {c && (
              <div className="text-[12px] space-y-1">
                <p>
                  <b>Model:</b> {c.hit_odds >= 1 ? 'already a starter-level season' : `${pct(c.hit_odds)} chance of a top-${TOP[r.pos]} season in his first three years${c.model === 'post' ? '' : ' (if drafted)'}`}.
                </p>
                <p>
                  <b>College:</b> best season {pct(c.profile.dominator)} of team production, final season {pct(c.profile.final_share)}, broke out at about{' '}
                  {c.profile.breakout_age.toFixed(1)}.
                </p>
                {c.athletic && (
                  <p>
                    <b>Athletic:</b> {c.athletic.athletic?.toFixed(1) ?? '–'}/10 (speed {c.athletic.speed?.toFixed(1) ?? '–'}, burst {c.athletic.burst?.toFixed(1) ?? '–'}, agility{' '}
                    {c.athletic.agility?.toFixed(1) ?? '–'}).
                  </p>
                )}
                <p>
                  <b>Closest past profiles:</b>{' '}
                  {c.comps.map((m) => `${m.name} (${m.year} pick ${m.pick}, ${m.best_rank ? `best ${r.pos}${m.best_rank}` : 'no top finish'})`).join('; ')}.
                </p>
              </div>
            )}
          </section>
        );
      })}
    </div>,
    document.body,
  );
};
