import React, { useEffect, useState } from 'react';
import { apiPost } from '../lib/api';
import { useRoster } from '../context/RosterContext';
import { PlayerRow } from '../components/PlayerRow';

const POSITIONS = ['All', 'QB', 'RB', 'WR', 'TE'];

interface BlindBidGuide {
  kind: 'salary' | 'faab';
  minimum: number;
  increment: number;
  my_balance: number | null;
  claims: number;
  top_bids: { name: string; bid: number; date: string; team: string }[];
  balances: { team: string; balance: number; mine: boolean }[];
  suggestions: Record<string, { low: number; high: number; comps: { name: string; bid: number; date: string }[] }>;
  notes: string[];
}
const money = (x: number) => `$${Number.isInteger(x) ? x : x.toFixed(2)}`;

export const FreeAgentsScreen: React.FC = () => {
  const { evaluation, isDemo, leagueRequest } = useRoster();
  const [pos, setPos] = useState('All');
  const [guide, setGuide] = useState<BlindBidGuide | null>(null);
  const lr = leagueRequest();
  const lrKey = lr ? `${lr.platform}:${lr.league_id}:${lr.franchise_id}` : '';
  // Blind-bid guide from the league's own winning bids (MFL, Sleeper).
  useEffect(() => {
    setGuide(null);
    if (!lr || (lr.platform !== 'mfl' && lr.platform !== 'sleeper')) return;
    const ac = new AbortController();
    apiPost<BlindBidGuide | null>('/api/waivers/blind-bid', lr, ac.signal)
      .then(setGuide)
      .catch(() => {});
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lrKey]);
  const all = evaluation?.free_agents || [];
  const list = pos === 'All' ? all : all.filter((p) => p.position === pos);

  return (
    <div className="space-y-4">
      <p className="text-[14px] text-muted">
        {isDemo
          ? 'Sample data.'
          : 'Players with a market value that nobody in your league rosters, best first. Deep stashes without a market value are not listed.'}
      </p>
      {guide && guide.claims > 0 && (
        <details className="rounded-lg border border-line bg-card px-3 py-2.5 text-[13px]">
          <summary className="font-semibold cursor-pointer">
            Blind bidding in your league{guide.my_balance != null ? `: you have ${money(guide.my_balance)} to bid` : ''}
          </summary>
          <div className="space-y-2 mt-2">
            <p className="text-muted">
              {guide.claims} winning bids since last season. Each player below shows what your league paid for players of similar value.
            </p>
            {guide.notes.map((n, i) => (
              <p key={i} className="text-muted">
                {n}
              </p>
            ))}
            <div>
              <span className="font-semibold">Biggest bids:</span> {guide.top_bids.map((b) => `${b.name} ${money(b.bid)} (${b.date})`).join(' · ')}
            </div>
            <div>
              <span className="font-semibold">Most to bid:</span>{' '}
              {guide.balances.slice(0, 5).map((b, i) => (
                <span key={i} className={b.mine ? 'font-semibold text-text' : ''}>
                  {i > 0 && ' · '}
                  {b.mine ? 'You' : b.team.trim()} {money(b.balance)}
                </span>
              ))}
            </div>
          </div>
        </details>
      )}
      <div className="flex gap-2 overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0" role="group" aria-label="Position">
        {POSITIONS.map((p) => (
          <button
            key={p}
            type="button"
            aria-pressed={pos === p}
            onClick={() => setPos(p)}
            className={`shrink-0 rounded-full border px-3.5 py-1 font-semibold text-[14px] ${
              pos === p ? 'border-ink bg-ink text-paper' : 'border-line text-muted'
            }`}
          >
            {p}
          </button>
        ))}
      </div>
      {list.length === 0 ? (
        <p className="py-6 text-muted">No valued free agents{pos !== 'All' ? ` at ${pos}` : ''} right now.</p>
      ) : (
        <div className="divide-y divide-line border-y border-line">
          {list.map((p) => {
            const g = guide?.suggestions[p.id];
            return (
              <div key={p.id}>
                <PlayerRow player={p} />
                {g && (
                  <p className="text-[12px] text-muted pb-2 -mt-1 sm:px-3" title={g.comps.map((c) => `${c.name} ${money(c.bid)} (${c.date})`).join(', ')}>
                    Bid {g.low === g.high ? money(g.high) : `${money(g.low)}–${money(g.high)}`} · your league paid {g.comps.map((c) => `${money(c.bid)} for ${c.name}`).join(', ')}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
