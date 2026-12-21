import React, { useEffect } from 'react';
import { RosterProvider, useRoster, type DashboardViewMode } from './context/RosterContext';
import { ConnectScreen } from './screens/ConnectScreen';
import { TeamScreen } from './screens/TeamScreen';
import { MovesScreen } from './screens/MovesScreen';
import { LeagueScreen } from './screens/LeagueScreen';
import { CompareScreen } from './screens/CompareScreen';
import { FreeAgentsScreen } from './screens/FreeAgentsScreen';
import { TradeScreen } from './screens/TradeScreen';
import { TradesScreen } from './screens/TradesScreen';
import { PicksBoardScreen } from './screens/PicksBoardScreen';
import { IdeasScreen } from './screens/IdeasScreen';
import { GapsScreen } from './screens/GapsScreen';
import { PrivacyScreen, TermsScreen } from './screens/LegalScreen';
import { AboutScreen } from './screens/AboutScreen';
import { NewsletterNotice } from './components/Newsletter';
import { ProProvider, usePro } from './context/ProContext';
import { BillingNotice, ProLock, ProScreen } from './screens/ProScreen';
import { AFTER_SIGNIN_KEY, EmailSettingsScreen } from './screens/EmailSettingsScreen';

/** Small, always-available links to the legal pages. */
const LegalLinks: React.FC = () => {
  const { setActiveView } = useRoster();
  return (
    <p className="pt-6 text-[12px] text-muted flex flex-wrap gap-x-3 gap-y-1">
      <span>© 2026 Chase Rings</span>
      <button type="button" className="underline underline-offset-2" onClick={() => setActiveView('about')}>
        How it works
      </button>
      <button type="button" className="underline underline-offset-2" onClick={() => setActiveView('pro')}>
        Chase Rings Pro
      </button>
      <button type="button" className="underline underline-offset-2" onClick={() => setActiveView('email')}>
        Email settings
      </button>
      <button type="button" className="underline underline-offset-2" onClick={() => setActiveView('terms')}>
        Terms
      </button>
      <button type="button" className="underline underline-offset-2" onClick={() => setActiveView('privacy')}>
        Privacy
      </button>
      <a className="underline underline-offset-2" href="mailto:support@chaserings.com">
        Contact
      </a>
    </p>
  );
};
import { ValuesScreen } from './screens/ValuesScreen';
import { MoversScreen } from './screens/MoversScreen';
import { PlanScreen } from './screens/PlanScreen';
import { RulesScreen } from './screens/RulesScreen';
import { WeekScreen } from './screens/WeekScreen';
import { SeasonScreen } from './screens/SeasonScreen';
import { WaiversScreen } from './screens/WaiversScreen';
import { AccountProvider } from './context/AccountContext';
import { LeagueBar } from './components/LeagueBar';
import { MarketScreen } from './components/MarketTrades';
import { PortfolioScreen } from './screens/PortfolioScreen';
import { WatchlistScreen } from './screens/WatchlistScreen';
import { MyTradesScreen } from './screens/MyTradesScreen';
import { PlayoffScreen } from './screens/PlayoffScreen';
import { LineupReportScreen } from './screens/LineupReportScreen';
import { RecordsScreen } from './screens/RecordsScreen';
import { DraftScreen } from './screens/DraftScreen';
import { FeedbackButton } from './components/Feedback';
import { track } from './lib/track';
import { RebuildScreen } from './screens/RebuildScreen';
import { RookiesScreen } from './screens/RookiesScreen';
import { useAccount } from './context/AccountContext';
import { ArrowLeftRight, LineChart, Link2, Shield, Trophy } from 'lucide-react';
import yahooLogo from './assets/yahoo-logo.svg';

type Destination = 'team' | 'league' | 'values' | 'trade' | 'connect';

const DESTINATIONS: { id: Destination; label: string; icon: React.FC<{ className?: string }>; views: DashboardViewMode[] }[] = [
  { id: 'team', label: 'My team', icon: Shield, views: ['single', 'week', 'season', 'waivers', 'playoffs', 'lineupreport', 'rebuild', 'plan', 'optimization', 'portfolio', 'rules'] },
  { id: 'league', label: 'League', icon: Trophy, views: ['league', 'compare', 'trades', 'picks', 'freeagents', 'records', 'draft'] },
  { id: 'values', label: 'Values', icon: LineChart, views: ['values', 'movers', 'market', 'rookies', 'watchlist'] },
  { id: 'trade', label: 'Trade', icon: ArrowLeftRight, views: ['trade', 'ideas', 'gaps', 'mytrades'] },
  { id: 'connect', label: 'Connect', icon: Link2, views: ['ingest', 'terms', 'privacy', 'about', 'email', 'pro'] },
];

const destinationOf = (view: DashboardViewMode): Destination =>
  DESTINATIONS.find((d) => d.views.includes(view))?.id ?? 'connect';

/** Section switch inside a destination, e.g. Overview / Moves. */
const SubTabs: React.FC<{ options: { view: DashboardViewMode; label: string; count?: number }[] }> = ({ options }) => {
  const { activeView, setActiveView } = useRoster();
  return (
    <div role="tablist" className="flex gap-5 sm:gap-6 border-b border-line overflow-x-auto [scrollbar-width:none] -mx-4 px-4 sm:mx-0 sm:px-0">
      {options.map((o) => {
        const active = activeView === o.view;
        return (
          <button
            key={o.view}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => setActiveView(o.view)}
            className={`shrink-0 whitespace-nowrap -mb-px pb-2.5 pt-1 border-b-2 font-semibold transition-colors ${
              active ? 'border-gold text-ink' : 'border-transparent text-muted hover:text-text'
            }`}
          >
            {o.label}
            {!!o.count && <span className="ml-1.5 text-muted font-medium">{o.count}</span>}
          </button>
        );
      })}
    </div>
  );
};

const AppContent: React.FC = () => {
  const { activeView, setActiveView, evaluation, format, syncHistory, leagueRequest } = useRoster();
  const { locked: proLocked } = usePro();
  const redraft = format === 'redraft';
  const multiLeague = syncHistory.length >= 2;
  const { watchlist } = useAccount();
  const current = destinationOf(activeView);
  const go = (d: Destination) => setActiveView(redraft && d === 'team' ? 'week' : DESTINATIONS.find((x) => x.id === d)!.views[0]);
  const locked = (d: Destination) => d !== 'connect' && !evaluation;

  // Every screen opens at the top (the browser would otherwise keep the old scroll position on reload and on switching).
  useEffect(() => {
    try {
      if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
    } catch {
      // ignore
    }
  }, []);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [activeView, evaluation?.roster?.external_league_id]);
  // chaserings.com/email-settings opens Email settings; so does coming back from a sign-in link asked for there.
  const { email: accountEmail } = useAccount();
  useEffect(() => {
    try {
      const path = window.location.pathname;
      if (path === '/email-settings' || path === '/pro') {
        window.history.replaceState(null, '', '/' + window.location.search);
        setActiveView(path === '/pro' ? 'pro' : 'email');
      }
    } catch {
      // ignore
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!accountEmail) return;
    try {
      const back = localStorage.getItem(AFTER_SIGNIN_KEY);
      if (back === 'email' || back === 'pro') {
        localStorage.removeItem(AFTER_SIGNIN_KEY);
        setActiveView(back);
      }
    } catch {
      // ignore
    }
  }, [accountEmail]); // eslint-disable-line react-hooks/exhaustive-deps
  // Which screens get used (first-party, anonymous; see src/lib/track.ts).
  useEffect(() => {
    track('view', { view: activeView });
  }, [activeView]);

  const navButton = (d: (typeof DESTINATIONS)[number], variant: 'top' | 'bottom') => {
    const Icon = d.icon;
    const active = current === d.id;
    return (
      <button
        key={d.id}
        type="button"
        onClick={() => go(d.id)}
        disabled={locked(d.id)}
        aria-current={active ? 'page' : undefined}
        className={
          variant === 'top'
            ? `px-3 py-2 flex items-center gap-2 font-semibold border-b-2 transition-colors disabled:opacity-35 ${
                active ? 'border-gold text-ink' : 'border-transparent text-muted hover:text-ink'
              }`
            : `flex-1 min-w-0 flex flex-col items-center gap-0.5 pt-2.5 pb-2 text-[11px] font-semibold transition-colors disabled:opacity-35 ${
                active ? 'text-ink' : 'text-muted'
              }`
        }
      >
        <Icon className={variant === 'top' ? 'w-4 h-4' : `w-[22px] h-[22px] ${active ? 'text-gold' : ''}`} />
        {d.label}
      </button>
    );
  };

  const wide = current === 'trade' || current === 'league' || current === 'values' || activeView === 'plan';

  return (
    <div className="min-h-screen flex flex-col overflow-x-clip">
      <header className="bg-paper/90 backdrop-blur border-b border-line sticky top-0 z-40">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <button type="button" onClick={() => go(evaluation ? 'team' : 'connect')} className="display text-[22px] text-ink uppercase">
            Chase Rings
          </button>
          <div className="flex items-center gap-4 self-stretch">
            <nav aria-label="Main" className="hidden md:flex items-center gap-2 self-stretch">
              {DESTINATIONS.map((d) => navButton(d, 'top'))}
            </nav>
            <FeedbackButton view={activeView} platform={leagueRequest()?.platform} />
          </div>
        </div>
      </header>

      <main className={`flex-1 w-full mx-auto px-4 sm:px-6 py-4 sm:py-6 pb-28 md:pb-10 space-y-5 ${wide ? 'max-w-5xl' : 'max-w-3xl'}`}>
        <NewsletterNotice />
        {evaluation && current !== 'connect' && <LeagueBar />}

        {current === 'connect' && activeView === 'ingest' && <ConnectScreen onDone={() => go('team')} />}
        <BillingNotice />
        {activeView === 'pro' && (
          <>
            <button type="button" className="text-[14px] font-semibold text-muted underline underline-offset-2" onClick={() => go(evaluation ? 'team' : 'connect')}>
              ← Back
            </button>
            <ProScreen />
          </>
        )}
        {activeView === 'email' && (
          <>
            <button type="button" className="text-[14px] font-semibold text-muted underline underline-offset-2" onClick={() => go(evaluation ? 'team' : 'connect')}>
              ← Back
            </button>
            <EmailSettingsScreen />
          </>
        )}
        {activeView === 'about' && (
          <>
            <button type="button" className="text-[14px] font-semibold text-muted underline underline-offset-2" onClick={() => go(evaluation ? 'team' : 'connect')}>
              ← Back
            </button>
            <AboutScreen />
          </>
        )}
        {(activeView === 'terms' || activeView === 'privacy') && (
          <>
            <button type="button" className="text-[14px] font-semibold text-muted underline underline-offset-2" onClick={() => go(evaluation ? 'team' : 'connect')}>
              ← Back
            </button>
            {activeView === 'terms' ? <TermsScreen /> : <PrivacyScreen />}
          </>
        )}

        {current === 'team' && (
          <>
            <SubTabs
              options={
                redraft
                  ? [
                      { view: 'week', label: 'This week' },
                      { view: 'season', label: 'Season' },
                      { view: 'waivers', label: 'Waivers', count: evaluation?.redraft?.waivers.filter((w) => w.upgrade_ros >= 1).length || undefined },
                      { view: 'playoffs', label: 'Playoff run' },
                      ...(['mfl', 'sleeper'].includes(leagueRequest()?.platform ?? '') ? ([{ view: 'lineupreport', label: 'Report card' }] as const) : []),
                      ...(multiLeague ? ([{ view: 'portfolio', label: 'Portfolio' }] as const) : []),
                      { view: 'rules', label: 'Rules' },
                    ]
                  : [
                      { view: 'single', label: 'Overview' },
                      { view: 'week', label: 'This week' },
                      { view: 'plan', label: 'Plan' },
                      { view: 'optimization', label: 'Moves', count: evaluation?.remediations?.length },
                      { view: 'playoffs', label: 'Playoff run' },
                      ...(['mfl', 'sleeper'].includes(leagueRequest()?.platform ?? '') ? ([{ view: 'lineupreport', label: 'Report card' }] as const) : []),
                      { view: 'rebuild', label: 'Rebuild' },
                      ...(multiLeague ? ([{ view: 'portfolio', label: 'Portfolio' }] as const) : []),
                      { view: 'rules', label: 'Rules' },
                    ]
              }
            />
            {activeView === 'season' && <SeasonScreen />}
            {activeView === 'waivers' && <WaiversScreen />}
            {activeView === 'rules' && <RulesScreen />}
            {activeView === 'portfolio' && (proLocked('portfolio') ? <ProLock view="portfolio" /> : <PortfolioScreen />)}
            {activeView === 'playoffs' && (proLocked('playoffs') ? <ProLock view="playoffs" /> : <PlayoffScreen />)}
            {activeView === 'lineupreport' && (proLocked('lineupreport') ? <ProLock view="lineupreport" /> : <LineupReportScreen />)}
            {activeView === 'rebuild' && (proLocked('rebuild') ? <ProLock view="rebuild" /> : <RebuildScreen />)}
            {activeView === 'week' && <WeekScreen />}
            {activeView === 'single' && <TeamScreen />}
            {activeView === 'plan' && (proLocked('plan') ? <ProLock view="plan" /> : <PlanScreen />)}
            {activeView === 'optimization' && (proLocked('optimization') ? <ProLock view="optimization" /> : <MovesScreen />)}
          </>
        )}

        {current === 'league' && (
          <>
            <SubTabs
              options={[
                { view: 'league', label: 'Rankings' },
                { view: 'compare', label: 'Compare' },
                { view: 'trades', label: 'Trades' },
                ...(redraft
                  ? []
                  : ([
                      { view: 'picks', label: 'Picks' },
                      { view: 'freeagents', label: 'Free agents' },
                    ] as const)),
                ...(['mfl', 'sleeper'].includes(leagueRequest()?.platform ?? '') ? ([{ view: 'records', label: 'History' }] as const) : []),
                { view: 'draft', label: 'Draft' },
              ]}
            />
            {activeView === 'trades' && <TradesScreen />}
            {activeView === 'picks' && <PicksBoardScreen />}
            {activeView === 'league' && <LeagueScreen />}
            {activeView === 'compare' && <CompareScreen />}
            {activeView === 'freeagents' && <FreeAgentsScreen />}
            {activeView === 'records' && (proLocked('records') ? <ProLock view="records" /> : <RecordsScreen />)}
            {activeView === 'draft' && (proLocked('draft') ? <ProLock view="draft" /> : <DraftScreen />)}
          </>
        )}

        {current === 'values' && (
          <>
            <SubTabs
              options={[
                { view: 'values', label: 'Rankings' },
                { view: 'movers', label: 'Movers' },
                ...(redraft ? [] : ([{ view: 'market', label: 'Trades' }, { view: 'rookies', label: 'Rookies' }] as const)),
                { view: 'watchlist', label: 'Watchlist', count: watchlist.length || undefined },
              ]}
            />
            {activeView === 'values' ? (
              <ValuesScreen />
            ) : activeView === 'market' ? (
              <MarketScreen superflex={!!evaluation?.settings?.superflex} />
            ) : activeView === 'rookies' ? (
              <RookiesScreen />
            ) : activeView === 'watchlist' ? (
              <WatchlistScreen />
            ) : (
              <MoversScreen />
            )}
          </>
        )}

        {current === 'trade' && (
          <>
            <SubTabs
              options={[
                { view: 'trade', label: 'Builder' },
                { view: 'ideas', label: 'Ideas' },
                { view: 'gaps', label: 'Value gaps' },
                { view: 'mytrades', label: 'My trades' },
              ]}
            />
            {activeView === 'ideas' ? (
              proLocked('ideas') ? <ProLock view="ideas" /> : <IdeasScreen />
            ) : activeView === 'gaps' ? (
              proLocked('gaps') ? <ProLock view="gaps" /> : <GapsScreen />
            ) : activeView === 'mytrades' ? (
              proLocked('mytrades') ? <ProLock view="mytrades" /> : <MyTradesScreen />
            ) : (
              <TradeScreen />
            )}
          </>
        )}
        <p className="text-[12px] text-muted pt-2">
          Market values by{' '}
          <a href="https://fantasycalc.com" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-ink">
            FantasyCalc
          </a>
          . Futures Value blends them with our own projections and real trades from public{' '}
          <a href="https://sleeper.com" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-ink">
            Sleeper
          </a>{' '}
          leagues; player info and trending adds also from Sleeper. Player matching via{' '}
          <a href="https://github.com/dynastyprocess/data" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-ink">
            DynastyProcess
          </a>
          .
        </p>
        {leagueRequest()?.platform === 'yahoo' && (
          <p className="text-[12px] text-muted flex items-center gap-2">
            <a href="https://sports.yahoo.com/fantasy/" target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 hover:text-ink">
              <img src={yahooLogo} alt="Yahoo" className="h-4 w-auto" />
              <span className="underline underline-offset-2">Fantasy data provided by Yahoo Fantasy</span>
            </a>
          </p>
        )}
        <LegalLinks />
      </main>


      <nav
        aria-label="Main"
        className="md:hidden fixed bottom-0 inset-x-0 z-50 bg-card border-t border-line flex pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_rgba(15,61,46,0.06)]"
      >
        {DESTINATIONS.map((d) => navButton(d, 'bottom'))}
      </nav>
    </div>
  );
};

export default function App() {
  return (
    <AccountProvider>
      <RosterProvider>
        <ProProvider>
        <AppContent />
        </ProProvider>
      </RosterProvider>
    </AccountProvider>
  );
}
