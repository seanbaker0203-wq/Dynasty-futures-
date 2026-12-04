import React, { useEffect, useState } from 'react';
import { apiPost } from '../lib/api';
import { useRoster } from '../context/RosterContext';
import { NflChip, SignalTag } from '../components/ValueBits';

const POSITIONS = ['All', 'QB', 'RB', 'WR', 'TE', 'K', 'DEF'];

interface FaabGuide {
  budget: number;
  remaining: number;
  claims: number;
  contested: number;
  median_winning_share: number | null;
  top_bids: { name: string; pos: string; bid: number; week: number; team: string }[];
  budgets: { team: string; remaining: number; mine: boolean }[];
  suggestions: Record<string, { low: number; high: number; comps: { name: string; bid: number; week: number }[]; note: string | null }>;
  note: string | null;
}

/** Redraft → Waivers: free agents ranked by how much they add to your lineup, with a FAAB bid guide. */
export const WaiversScreen: React.FC = () => {
  const { evaluation, leagueRequest } = useRoster();
  const [pos, setPos] = useState('All');
  const [guide, setGuide] = useState<FaabGuide | null>(null);
  const r = evaluation?.redraft;
  const lr = leagueRequest();
  const lrKey = lr ? `${lr.platform}:${lr.league_id}:${lr.franchise_id}` : '';
  // League-history FAAB guide (Sleeper, ESPN); the general guide stays as the fallback.
  useEffect(() => {
    setGuide(null);
    if (!lr || (lr.platform !== 'sleeper' && lr.platform !== 'espn') || r?.faab_budget == null) return;
    const ac = new AbortController();
    apiPost<FaabGuide | null>('/api/waivers/faab', lr, ac.signal)
      .then(setGuide)
      .catch(() => {});
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lrKey, r?.faab_budget]);
  if (!evaluation || !r) return <p className="text-muted">Waiver tools are for redraft leagues.</p>;
  const list = r.waivers.filter((w) => pos === 'All' || w.player.position === pos);

  return (
    <div className="space-y-4">
      <p className="text-[14px] text-muted">
        Ranked by points per week each player adds to your best lineup for the rest of the season (playoff weeks count extra).
        {r.faab_remaining != null && (
          <>
            {' '}
            You have <span className="font-semibold text-text">${r.faab_remaining}</span>
            {r.faab_budget != null ? ` of $${r.faab_budget}` : ''} FAAB left. Bids are a guide, not a guarantee.
          </>
        )}
      </p>
      {guide && (
        <details className="rounded-lg border border-line bg-card px-3 py-2.5 text-[13px]">
          <summary className="font-semibold cursor-pointer">How your league bids</summary>
          <div className="space-y-2 mt-2">
            <p className="text-muted">
              {guide.claims} waiver claims this season, {guide.contested} with more than one bid.
              {guide.median_winning_share != null ? ` A typical paid claim used ${guide.median_winning_share}% of the winner’s remaining budget.` : ''} Bid ranges
              marked “league price” come from what your league paid for players projected like him, applied to your ${guide.remaining}.
            </p>
            {guide.note && <p className="text-muted">{guide.note}</p>}
            <div>
              <span className="font-semibold">Biggest bids:</span>{' '}
              {guide.top_bids.map((b) => `${b.name} $${b.bid} (wk ${b.week})`).join(' · ')}
            </div>
            <div>
              <span className="font-semibold">Budgets left:</span>{' '}
              {guide.budgets.map((b, i) => (
                <span key={i} className={b.mine ? 'font-semibold text-text' : ''}>
                  {i > 0 && ' · '}
                  {b.mine ? 'You' : b.team.trim()} ${b.remaining}
                </span>
              ))}
            </div>
          </div>
        </details>
      )}
      <div className="flex flex-wrap gap-1.5">
        {POSITIONS.map((p) => (
          <button
            key={p}
            type="button"
            aria-pressed={pos === p}
            onClick={() => setPos(p)}
            className={`rounded-full px-3.5 py-1.5 text-[14px] font-semibold border ${pos === p ? 'bg-ink text-paper border-ink' : 'border-line text-muted'}`}
          >
            {p}
          </button>
        ))}
      </div>
      {list.length === 0 ? (
        <p className="text-muted py-4">No free agent would crack your lineup{pos !== 'All' ? ` at ${pos}` : ''} right now.</p>
      ) : (
        <ol className="divide-y divide-line border-y border-line">
          {list.map((w) => (
            <li key={w.player.id} className="flex items-center gap-3 py-3">
              <span className="w-9 shrink-0 text-[12px] font-semibold text-muted">{w.player.position}</span>
              <span className="flex-1 min-w-0">
                <span className="block font-semibold truncate">{w.player.full_name}</span>
                <span className="block text-[13px] text-muted">
                  {w.player.nfl_team}
                  {w.player.futures?.ros ? `, ${w.player.futures.ros.ppg} pts/wk` : ''}
                  <SignalTag signal={w.player.futures?.signal} className="ml-2" />
                  <NflChip c={w.player.futures?.nfl_contract} className="ml-2" />
                </span>
                <span className="block text-[13px]">
                  {w.note}
                  {guide?.suggestions[w.player.id]?.note ? ` ${guide.suggestions[w.player.id].note}` : ''}
                </span>
              </span>
              <span className="text-right shrink-0">
                <span className="block font-semibold text-up">+{w.upgrade_ros.toFixed(1)}/wk</span>
                {(() => {
                  const g = guide?.suggestions[w.player.id];
                  const f = g ?? w.faab;
                  if (!f) return null;
                  const txt = f.high <= 1 ? '$0–1' : f.low === f.high ? `$${f.high}` : `$${f.low}–${f.high}`;
                  return (
                    <span className="block text-[13px] text-muted" title={g ? `Your league paid: ${g.comps.map((c) => `${c.name} $${c.bid} (wk ${c.week})`).join(', ')}` : 'General guide'}>
                      {txt}
                      {g && <span className="block text-[11px]">league price</span>}
                    </span>
                  );
                })()}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
};
