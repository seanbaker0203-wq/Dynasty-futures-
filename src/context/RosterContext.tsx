import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { track, setTrackPlatform } from '../lib/track';
import { RosterEvaluationResult, SyncRequest, Platform, LeagueHistory, LeagueFormat } from '../types';
import { apiPost } from '../lib/api';
import { SEED_PLAYERS } from '../data/seedPlayers';
import { DEMO_ROSTERS } from '../data/demoRosters';
import { RosterDNAMathEngine } from '../lib/rosterMath';
import { generateDemoLeagueTeams } from '../lib/demoLeague';

export type DashboardViewMode =
  | 'rookies'
  | 'playoffs'
  | 'draft'
  | 'lineupreport'
  | 'records'
  | 'rebuild'
  | 'watchlist'
  | 'mytrades'
  | 'portfolio'
  | 'market'
  | 'ingest'
  | 'single'
  | 'plan'
  | 'rules'
  | 'week'
  | 'values'
  | 'movers'
  | 'optimization'
  | 'league'
  | 'compare'
  | 'freeagents'
  | 'trades'
  | 'picks'
  | 'trade'
  | 'ideas'
  | 'gaps'
  | 'season'
  | 'waivers'
  | 'about'
  | 'email'
  | 'pro'
  | 'terms'
  | 'privacy';

/** A trade to open in the builder (asset ids like "player:123" / "pick:2027-1-0004"). */
export interface TradeDraft {
  partnerId: string;
  give: string[];
  get: string[];
}

interface RosterContextType {
  evaluation: RosterEvaluationResult | null;
  comparisonEvaluation: RosterEvaluationResult | null;
  setComparisonEvaluation: (result: RosterEvaluationResult | null) => void;
  activeView: DashboardViewMode;
  setActiveView: (view: DashboardViewMode) => void;
  isLoading: boolean;
  isComparisonLoading: boolean;
  error: string | null;
  comparisonError: string | null;
  activePlatform: Platform;
  /** True when the current data is the built-in sample, not a real league */
  isDemo: boolean;
  syncRoster: (req: SyncRequest) => Promise<void>;
  syncComparisonRoster: (req: SyncRequest) => Promise<void>;
  /** Re-evaluate the synced league from another team's point of view (makes it "my team") */
  selectMyTeam: (franchiseId: string) => Promise<void>;
  /** Load another team in the synced league as the comparison / trade partner */
  compareWithLeagueTeam: (franchiseId: string) => Promise<void>;
  loadDemoRoster: (type: 'juggernaut' | 'contender' | 'rebuild') => void;
  /** Load the public sample league (a real Sleeper league, read-only, not saved to your leagues) */
  loadSampleLeague: () => Promise<void>;
  /** True when the loaded league is the public sample league */
  isSample: boolean;
  loadComparisonDemo: (type: 'juggernaut' | 'contender' | 'rebuild') => void;
  clearRoster: () => void;
  clearComparisonRoster: () => void;
  syncHistory: SavedLeague[];
  /** Open another saved league (switches dynasty/redraft mode with it) */
  switchLeague: (league: SavedLeague) => Promise<void>;
  /** Change this league's type (dynasty / keeper / redraft) and reload it */
  setLeagueFormat: (format: LeagueFormat) => Promise<void>;
  /** Forget a saved league on this device */
  forgetLeague: (league: SavedLeague) => void;
  /** dynasty (default), keeper or redraft: from the open league */
  format: LeagueFormat;
  /** Team picked as trade partner / comparison from the league screens */
  partnerId: string | null;
  setPartnerId: (id: string | null) => void;
  /** League trade history, report cards and manager profiles (loaded on demand) */
  history: LeagueHistory | null;
  historyLoading: boolean;
  historyError: string | null;
  loadHistory: () => void;
  tradeDraft: TradeDraft | null;
  /** Identifies the synced league + team for server-side tools (null for sample data) */
  leagueRequest: () => { platform: Platform; league_id: string; franchise_id: string; mfl_api_key?: string; espn_s2?: string; swid?: string; format?: LeagueFormat } | null;
  openTrade: (draft: TradeDraft) => void;
  clearTradeDraft: () => void;
}

const RosterContext = createContext<RosterContextType | undefined>(undefined);

const HISTORY_KEY = 'dynasty_sync_history';

/** A league you've connected, remembered on this device (never passwords, keys or cookies). */
export interface SavedLeague extends SyncRequest {
  league_name?: string;
  team_name?: string;
}

/** Only non-secret fields are remembered between visits. */
const toHistoryEntry = (req: SavedLeague): SavedLeague => ({
  platform: req.platform,
  league_id: req.league_id,
  username: req.platform === 'sleeper' ? req.username : undefined,
  franchise_id: req.franchise_id,
  format: req.format,
  league_name: req.league_name,
  team_name: req.team_name,
});

async function postSync(req: SyncRequest): Promise<RosterEvaluationResult> {
  const endpoint = `/api/sync/${req.platform}`;
  return apiPost<RosterEvaluationResult>(endpoint, req);
}

/** Public sample league: a real, active 12-team Superflex dynasty league on Sleeper with clean team names
 * (chosen 4 Dec 2026 from public leagues). Viewed as a contending team. */
export const SAMPLE_LEAGUE: SyncRequest = { platform: 'sleeper', league_id: '1312102028750622720', franchise_id: '2' };

export const RosterProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [evaluation, setEvaluation] = useState<RosterEvaluationResult | null>(null);
  const [comparisonEvaluation, setComparisonEvaluation] = useState<RosterEvaluationResult | null>(null);
  const [activeView, setActiveView] = useState<DashboardViewMode>('ingest');
  const [isLoading, setIsLoading] = useState(false);
  const [isComparisonLoading, setIsComparisonLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [comparisonError, setComparisonError] = useState<string | null>(null);
  const [activePlatform, setActivePlatform] = useState<Platform>('mfl');
  const [isDemo, setIsDemo] = useState(false);
  const [isSample, setIsSample] = useState(false);
  const [syncHistory, setSyncHistory] = useState<SavedLeague[]>([]);
  const [partnerId, setPartnerId] = useState<string | null>(null);
  // Last successful request, kept in memory only (may hold an MFL password or API key).
  const lastSync = useRef<SyncRequest | null>(null);
  const [history, setHistory] = useState<LeagueHistory | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const historyFor = useRef<string | null>(null);
  const [tradeDraft, setTradeDraft] = useState<TradeDraft | null>(null);

  const loadHistory = () => {
    const req = lastSync.current;
    if (!req) return;
    const key = `${req.platform}:${req.league_id}`;
    if (historyFor.current === key) return; // loaded or loading
    historyFor.current = key;
    setHistoryLoading(true);
    setHistoryError(null);
    apiPost<LeagueHistory>('/api/league/history', { platform: req.platform, league_id: req.league_id, mfl_api_key: req.mfl_api_key })
      .then((data) => {
        if (historyFor.current === key) setHistory(data);
      })
      .catch((e) => {
        if (historyFor.current !== key) return;
        historyFor.current = null;
        setHistoryError(e.message || "Couldn't load trade history.");
      })
      .finally(() => setHistoryLoading(false));
  };

  useEffect(() => {
    try {
      if (new URLSearchParams(window.location.search).get('yahoo')) setActiveView('ingest');
    } catch {
      // ignore
    }
    try {
      const saved = localStorage.getItem(HISTORY_KEY);
      if (saved) setSyncHistory((JSON.parse(saved) as SavedLeague[]).map(toHistoryEntry));
    } catch {
      // Storage unavailable (private mode); history is a convenience only.
    }
  }, []);

  const saveToHistory = (req: SavedLeague) => {
    const entry = toHistoryEntry(req);
    setSyncHistory((prev) => {
      const updated = [entry, ...prev.filter((h) => !(h.platform === entry.platform && h.league_id === entry.league_id))].slice(0, 12);
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(updated));
      } catch {
        // ignore
      }
      return updated;
    });
  };

  const syncRoster = async (req: SyncRequest, opts?: { sample?: boolean }): Promise<void> => {
    setIsLoading(true);
    setError(null);
    try {
      const result = await postSync(req);
      const myTeamId = result.roster.franchise_id;
      const sameLeague = !!lastSync.current && lastSync.current.league_id === req.league_id && lastSync.current.platform === req.platform;
      const sameFormat = sameLeague && evaluation?.settings?.format === result.settings?.format;
      if (!sameLeague) {
        historyFor.current = null;
        setHistory(null);
      }
      lastSync.current = { ...req, franchise_id: myTeamId };
      setActivePlatform(req.platform);
      setIsDemo(false);
      setIsSample(!!opts?.sample || (req.platform === SAMPLE_LEAGUE.platform && req.league_id === SAMPLE_LEAGUE.league_id));
      setEvaluation(result);
      setTrackPlatform(req.platform);
      track('league_synced', {
        props: { format: result.settings?.format ?? 'dynasty', superflex: !!result.settings?.superflex, teams: result.league_teams?.length ?? 0, new_league: !sameLeague },
      });
      setComparisonEvaluation(null);
      setPartnerId(null);
      // New league or new mode: open its home screen. Same league (refresh, switch team): stay put.
      if (!sameFormat) setActiveView(result.settings?.format === 'redraft' ? 'week' : 'single');
      const myName = result.league_franchises?.find((f) => f.franchise_id === myTeamId)?.franchise_name;
      // The sample league isn't one of yours: don't add it to your saved leagues.
      if (!(req.platform === SAMPLE_LEAGUE.platform && req.league_id === SAMPLE_LEAGUE.league_id))
        saveToHistory({ ...req, franchise_id: myTeamId, league_name: result.league_name || result.roster.league_name, team_name: myName });
    } catch (err: any) {
      setError(err.message || 'Sync failed.');
    } finally {
      setIsLoading(false);
    }
  };

  const syncComparisonRoster = async (req: SyncRequest): Promise<void> => {
    setIsComparisonLoading(true);
    setComparisonError(null);
    try {
      setComparisonEvaluation(await postSync(req));
    } catch (err: any) {
      setComparisonError(err.message || 'Sync failed.');
    } finally {
      setIsComparisonLoading(false);
    }
  };

  const switchLeague = async (league: SavedLeague) => {
    const { league_name: _n, team_name: _t, ...req } = league;
    await syncRoster(req);
  };

  const setLeagueFormat = async (format: LeagueFormat) => {
    if (!lastSync.current) return;
    await syncRoster({ ...lastSync.current, format });
  };

  const forgetLeague = (league: SavedLeague) => {
    setSyncHistory((prev) => {
      const updated = prev.filter((h) => !(h.platform === league.platform && h.league_id === league.league_id));
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(updated));
      } catch {
        // ignore
      }
      return updated;
    });
  };

  const selectMyTeam = async (franchiseId: string) => {
    if (!lastSync.current) return;
    await syncRoster({ ...lastSync.current, franchise_id: franchiseId });
  };

  const compareWithLeagueTeam = async (franchiseId: string) => {
    if (!lastSync.current) return;
    await syncComparisonRoster({ ...lastSync.current, franchise_id: franchiseId });
  };

  // Sample data for first-time visitors: always explicit, always labelled.
  const demoEvaluation = (type: 'juggernaut' | 'contender' | 'rebuild') => {
    const demo = DEMO_ROSTERS[type];
    const result = RosterDNAMathEngine.evaluateRoster(demo, SEED_PLAYERS);
    const league = generateDemoLeagueTeams(demo.franchise_name);
    return {
      ...result,
      draft_picks: league.user_draft_picks,
      league_teams: league.league_teams,
      free_agents: league.free_agents,
      warnings: ['Sample data: these are not real league rosters or current values.', ...(result.warnings || [])],
    };
  };

  const loadDemoRoster = (type: 'juggernaut' | 'contender' | 'rebuild') => {
    lastSync.current = null;
    historyFor.current = null;
    setHistory(null);
    setError(null);
    setIsDemo(true);
    setIsSample(false);
    setActivePlatform(DEMO_ROSTERS[type].platform);
    setEvaluation(demoEvaluation(type));
    setComparisonEvaluation(null);
    setActiveView('single');
  };

  const loadSampleLeague = () => {
    track('sample_league', {});
    return syncRoster({ ...SAMPLE_LEAGUE }, { sample: true });
  };

  // chaserings.com/?sample=1 (or /demo) opens straight into the sample league: a link to send people.
  useEffect(() => {
    try {
      const u = new URL(window.location.href);
      if (u.searchParams.get('sample') === '1' || u.pathname === '/demo') {
        u.searchParams.delete('sample');
        window.history.replaceState(null, '', u.pathname === '/demo' ? '/' + u.search : u.pathname + u.search);
        loadSampleLeague();
      }
    } catch {
      // ignore
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const loadComparisonDemo = (type: 'juggernaut' | 'contender' | 'rebuild') => {
    setComparisonError(null);
    setComparisonEvaluation(demoEvaluation(type));
  };

  return (
    <RosterContext.Provider
      value={{
        evaluation,
        comparisonEvaluation,
        setComparisonEvaluation,
        activeView,
        setActiveView,
        isLoading,
        isComparisonLoading,
        error,
        comparisonError,
        activePlatform,
        isDemo,
        isSample,
        loadSampleLeague,
        syncRoster,
        syncComparisonRoster,
        selectMyTeam,
        compareWithLeagueTeam,
        loadDemoRoster,
        loadComparisonDemo,
        clearRoster: () => {
          setEvaluation(null);
          setError(null);
          setIsDemo(false);
          lastSync.current = null;
        },
        clearComparisonRoster: () => {
          setComparisonEvaluation(null);
          setComparisonError(null);
        },
        syncHistory,
        switchLeague,
        setLeagueFormat,
        forgetLeague,
        format: (evaluation?.settings?.format as LeagueFormat) || 'dynasty',
        partnerId,
        setPartnerId,
        history,
        historyLoading,
        historyError,
        loadHistory,
        tradeDraft,
        leagueRequest: () => {
          const r = lastSync.current;
          if (!r || !evaluation) return null;
          return {
            platform: r.platform,
            league_id: r.league_id,
            franchise_id: evaluation.roster.franchise_id,
            mfl_api_key: r.mfl_api_key,
            espn_s2: r.espn_s2,
            swid: r.swid,
            format: r.format,
          };
        },
        openTrade: (draft) => {
          setTradeDraft(draft);
          setPartnerId(draft.partnerId);
          setActiveView('trade');
        },
        clearTradeDraft: () => setTradeDraft(null),
      }}
    >
      {children}
    </RosterContext.Provider>
  );
};

export const useRoster = (): RosterContextType => {
  const context = useContext(RosterContext);
  if (!context) throw new Error('useRoster must be used within a RosterProvider');
  return context;
};
