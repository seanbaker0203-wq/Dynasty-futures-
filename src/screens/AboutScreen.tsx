import React, { useEffect, useState } from 'react';
import { useRoster } from '../context/RosterContext';
import { NewsletterSignup } from '../components/Newsletter';

interface BacktestSummary {
  years: number[];
  holdout_years: number[];
  market_years: number[];
  holdout: Record<string, { ALL?: { auc: number | null } }>;
  vs_market_bootstrap: Record<string, { diff: number; p_better: number }>;
  top24_holdout: Record<string, { hits_per_class: number }>;
}

const pct1 = (x?: number | null) => (x == null ? '–' : (x * 100).toFixed(1));

/** How it works: what the numbers are, how they were tested, where the data comes from. For users and partners. */
export const AboutScreen: React.FC = () => {
  const { setActiveView, loadSampleLeague, evaluation } = useRoster();
  const [bt, setBt] = useState<BacktestSummary | null>(null);
  useEffect(() => {
    fetch('/api/rookies/backtest')
      .then((r) => (r.ok ? r.json() : null))
      .then(setBt)
      .catch(() => undefined);
  }, []);
  const H = bt?.holdout;
  const fy = bt ? `${bt.holdout_years[0]}–${bt.holdout_years[bt.holdout_years.length - 1]}` : '';

  return (
    <article className="space-y-8 text-[15px] leading-relaxed">
      <header className="space-y-2">
        <h1 className="display text-[40px] text-ink uppercase">How Chase Rings works</h1>
        <p className="text-muted max-w-[38rem]">
          Chase Rings turns dynasty values into decisions for your league: which trades to make, whether to push for a title or build for later,
          and which rookies to take. Every number below is something we built and tested ourselves.
        </p>
      </header>

      <section className="space-y-2">
        <h2 className="display text-[22px] text-ink">Futures Value</h2>
        <p>Our player and pick values, tuned to each league's format (Superflex or 1QB, TE premium, league size). It blends three sources:</p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <strong>40% our projection model:</strong> five seasons of projected fantasy points for your scoring, with measured aging curves by
            position (elite running backs age differently from the rest), NFL contracts and free-agency risk.
          </li>
          <li>
            <strong>30% the trade market:</strong> FantasyCalc's values from real trades.
          </li>
          <li>
            <strong>30% our own trade data:</strong> real dynasty trades collected daily from public Sleeper leagues, fitted into values by
            format. Draft classes are priced by how the market actually trades them.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="display text-[22px] text-ink">The rookie model, tested on ten drafts</h2>
        <p>
          We replayed the last ten NFL drafts{bt ? ` (${bt.years[0]}–${bt.years[bt.years.length - 1]})` : ''}. For each class, the model learned
          only from earlier classes and used only what was public on draft day: college production (from CollegeFootballData), combine
          testing, age and draft slot. Then we checked who actually became a fantasy starter.
        </p>
        {H && (
          <div className="rounded-xl border border-line bg-card p-4 space-y-1">
            <p className="text-[13px] text-muted">Final exam: the {fy} classes, held back until the model was built and scored once</p>
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {(
                [
                  ['Our model + market', 'v2+market'],
                  ['Our model', 'v2'],
                  ['Expert rankings', 'market'],
                  ['NFL draft order', 'draft_slot'],
                ] as const
              ).map(([label, k]) => (
                <div key={k}>
                  <dt className="text-[11px] text-muted">{label}</dt>
                  <dd className="display text-[22px] text-ink">{pct1(H[k]?.ALL?.auc)}</dd>
                  <dd className="text-[11px] text-muted">{bt?.top24_holdout[k] ? `${bt.top24_holdout[k].hits_per_class.toFixed(1)} starters in its top 24` : ''}</dd>
                </div>
              ))}
            </dl>
            <p className="text-[12px] text-muted">
              Score: how often the ranking put a player who hit above one who didn't (50 = coin flip, 100 = perfect). A hit is a top-24 RB/WR or
              top-12 QB/TE season by points per game in his first three years.
            </p>
          </div>
        )}
        <p>
          What we learned: draft slot carries most of the signal after the draft; our model adds the most at QB and TE, and blending it with the
          market beats expert rankings. Before the draft, film-based scouting beats college stats, which is why every prospect has a full
          scouting report you can fill in: traits, role, fixable weaknesses and charted counts, saved to your account and printable as a
          portfolio.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="display text-[22px] text-ink">Built for your league</h2>
        <ul className="list-disc pl-5 space-y-1">
          <li>Trade ideas that are fair on value and improve your next five seasons, ranked by how each manager in your league actually trades.</li>
          <li>Contend or rebuild: playoff-schedule upgrades before your deadline, or which veterans to sell to which teams.</li>
          <li>League history: champions, records, and every trade graded on today's values.</li>
          <li>Salary-cap and contract leagues, custom scoring, FAAB and blind-bid guides, and a draft assistant that follows a live draft.</li>
          <li>Sleeper, MyFantasyLeague, ESPN and Fleaflicker (Yahoo pending approval).</li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="display text-[22px] text-ink">Data and credits</h2>
        <ul className="list-disc pl-5 space-y-1 text-[14px]">
          <li>Market values: FantasyCalc.</li>
          <li>Trades: public Sleeper leagues (no usernames kept).</li>
          <li>NFL stats, draft picks, snap counts and combine results: nflverse (combine and snaps from Pro Football Reference).</li>
          <li>College stats, recruiting and draft data: CollegeFootballData.com.</li>
          <li>Player ID matching across platforms: DynastyProcess.</li>
        </ul>
        <p className="text-[13px] text-muted">We never store league passwords, and we don't sell your data. See Privacy.</p>
      </section>

      <NewsletterSignup source="how-it-works" />

      <div className="flex flex-wrap gap-3">
        {!evaluation && (
          <button type="button" className="btn-primary" onClick={() => loadSampleLeague()}>
            Try it on a sample league
          </button>
        )}
        <button type="button" className="btn-quiet" onClick={() => setActiveView('ingest')}>
          Load your league
        </button>
        <a className="btn-quiet" href="mailto:support@chaserings.com">
          Contact us
        </a>
      </div>
    </article>
  );
};
