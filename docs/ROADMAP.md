# Dynasty AI Evaluator — Code Review & Roadmap

_Review of the AI Studio export, 21 Oct 2026. Code: github.com/seanbaker0203-wq/Dynasty-futures- (first commit = untouched export)._

## What the app actually is

- **Stack:** React 19 + Vite + Tailwind front end, one Express server (`server.ts`, ~1,550 lines) in TypeScript, Gemini for AI trade ideas. About 17,700 lines total.
- The `backend/` Python folder (FastAPI) is **dead code** — nothing calls it. Delete it.
- 8 tabs: Ingest, Dynasty Core, League Radar, Sit/Start, Optimization, Head-to-Head, Trade Builder, Market Radar.
- The Roster DNA math (`src/lib/rosterMath.ts`) is reasonable: lineup-aware starters, a **fixed** league baseline (so teams are comparable), age-curve half-life, classifications. Keep it.

## Critical problems (the numbers are wrong for real leagues)

| # | Problem | Where | Effect |
|---|---------|-------|--------|
| 1 | **45 of 57 seed player IDs point to the wrong Sleeper player** (e.g. `9220` is Evan Hull, seeded as Jahmyr Gibbs; `9226` is De'Von Achane, seeded as C.J. Stroud) | `src/data/seedPlayers.ts` | Sleeper rosters get the wrong players' values |
| 2 | **Only 57 players have values.** Sleeper players outside that list are silently **dropped**; MFL players get a flat placeholder by position (every unknown QB = 2,100, WR = 1,350…) | `server.ts` `resolvePlayersForRoster`, `handleMFLSync` | Power rankings and DNA scores for real leagues are mostly made-up |
| 3 | Values labelled "KTC" are hand-typed, not from KeepTradeCut | seed + 69 "KTC" labels | Misleading; also a brand/ToS problem |
| 4 | **Sit/Start invents projections** from a formula and labels them ESPN / Yahoo / FantasyPros / Footballguys; opponents are picked by hash | `src/lib/consensusProjections.ts` | Fabricated data attributed to real companies — must not ship |
| 5 | **Market Radar movement is hand-written** (e.g. "Nabers +18.5% in 30 days") | `src/lib/marketTrends.ts` | Fake trends presented as real |
| 6 | Failed sync **silently swaps in a fake demo league** | `src/context/RosterContext.tsx` | User thinks they're seeing their league |
| 7 | **"MFL OAuth" doesn't exist.** MFL uses username/password → session cookie, or a per-league API key. OAuth URL and hardcoded AI Studio Cloud Run URL can never work | `server.ts` `/api/auth/mfl/*`, `MFLAuthModal.tsx` | Dead button; asks user for keys that don't exist |
| 8 | TLS verification always off (`rejectUnauthorized: false`), and MFL passwords accepted in GET query strings | `server.ts` `fetchWithSslControl`, MFL GET route | Security issues before going public |
| 9 | MFL Superflex never detected (`SUPER_FLEX: 0` always); Sleeper slot counts default to 1–2 even when the league has 0 of a position; no TE-premium handling | `server.ts` settings parsing | Wrong lineup → wrong starter value |
| 10 | Years hardcoded (2026/2027/2029) in ~177 places | everywhere | Breaks next season |
| 11 | Trade history, sync history only in browser `localStorage` | several | Lost on another device; no accounts |

## Fix: an honest, live data layer (DynastyProcess)

`github.com/dynastyprocess/data` (reachable from here, updated **daily** — last scrape 16 Oct 2026):

- `values-players.csv` — 422 players with **1QB and Superflex values**, age, ECR.
- `values-picks.csv` — rookie pick values.
- `db_playerids.csv` — 12,500-row ID crosswalk: **Sleeper ↔ MFL ↔ FantasyPros ↔ KTC ↔ ESPN ↔ Yahoo**. 415/422 valued players have a Sleeper ID, 417 an MFL ID → **no more fuzzy name matching**.

Caveats: values are derived from FantasyPros expert rankings; repo is GPL-3. Fine for an MVP and personal/league use. **Before charging money**, confirm commercial terms or build our own value model on top (blend + our trade-data signal).

## Status — 21 Oct 2026

**Live:** https://dynasty-futures.onrender.com (Render free plan, auto-deploys on every push to `main`). Verified: health check, both data feeds loaded, league 37804 syncs and renders.


**Phase 1 done** (commits `23ee22e`, `0c9ae57`). Verified against real leagues:
- MFL 37804 *Nothin' But Babies & Memories* (public, 10 teams, 1QB, half PPR, salary/contract league): all 385 rostered players resolve by id, sync in ~1.5 s.
- Sleeper Superflex (*Hollywood Randos*) and 1QB (*Ballers Dynasty*) public leagues: correct format detection, username → team, traded picks.

**Found while testing — next up**
1. ~~Re-calibrate classifications~~ — done (`810d2db`): labels and trade stance graded within each league (lineup, age runway, picks).
2. **Pick values assume 12 teams.** Scale for league size (picks in a 10-team league are worth more).
3. ~~MFL lists "2026" picks as still to come~~ — resolved: league 37804 drafts in person and adds players manually, so MFL never consumes the picks. Picks before the next calendar draft are now ignored (`b83c0c8`). Sean's team is franchise **0010** (*Injured Reserve 4 Lyfe*).
4. **Salary/contract leagues.** League 37804 has salaries and contract years; value should account for contract cost. Big differentiator — few tools do this.
5. AI trade finder's "predicted Gross Liquidity delta" still uses the old fixed 22,500 baseline (`src/lib/aiTradeFinder.ts`).
6. Explanatory copy on League Radar still mentions 2027/2028 by name.
7. ~~Phone layout~~ — shell done: 4 destinations (My team · League · Trade · Connect), bottom tab bar on phones, no horizontal scroll on any screen at 390 px.
8. ~~Visual pass~~ — done: "Front office" design system (`docs/DESIGN.md`), light + dark, every screen rebuilt phone-first. Front end went from ~17,700 to ~3,700 lines; JS bundle 984 KB → 300 KB.
   **Removed from the UI for now** (code is in git history before the design-pass commit): AI Trade Architect, trade history log, 3-season projection chart, market heatmap. AI trade ideas come back in Phase 3 built on manager profiles; the `/api/trade/ai-suggest` endpoint still exists.
9. The "prime years left" model gives RBs a 26.5 age cliff, so swapping a 30-year-old RB for a 24-year-old RB can show little change. Revisit age curves (per-position value curves rather than a single cliff).

## Futures Value release — 22 Oct 2026

- **Futures Value** (our own value, `docs/VALUES.md`): 40% projection model, 30% FantasyCalc trade market, 30% FantasyPros
  experts, tuned per league format. Replaces raw DynastyProcess values everywhere (rosters, picks, trades, rankings).
- **Values page**: our rankings with market / experts / model side by side, edge vs market, owner in your league,
  5-season projected role, KTC link. **Movers**: buy low, sell high, 30-day market risers/fallers, 4-week expert movers.
- **Plan page** (My team): projected lineup and league rank for each of the next 5 seasons, moves to plan by
  season (sell before fall-off, positional holes with buy-low targets, picks to restock), roster timeline grid.
- Expert value history: 26 weeks bundled (`scripts/build-expert-history.mjs`), extended from GitHub at runtime.

- **Measured aging curves** (14 seasons, blended with published research) and **rookie pick outcomes by slot**; picks
  now count in the season outlook (with diminishing returns) and the Plan shows each pick's value now vs at draft time.

**Next for values:** store our own daily Futures Value snapshots (pick appreciation into the draft, longer history);
injury/depth-chart awareness; rookie-draft order from real rookie ADP instead of NFL draft order; FantasyCalc permission
before charging.

## Roadmap

### Phase 1 — Make the numbers true ✅
1. Nightly job pulls DynastyProcess → `players.json` keyed by Sleeper ID and MFL ID; values by format (1QB / SF).
2. Load the **full** Sleeper player DB for names/ages/teams; every rostered player resolves by ID. Unvalued players = 0 and shown as "no market value", never a guess.
3. Correct league settings: Superflex/2QB detection for both platforms, TE premium, real slot counts, league size.
4. Real pick values from `values-picks.csv`; derive the current/next draft year from today's date, not constants.
5. Remove or clearly label fabricated features: Sit/Start (hide until real projections), Market Radar (switch to **our own daily value snapshots** — start storing them now), "KTC" labels → "Market value".
6. Show sync errors honestly; no silent demo fallback. Keep demo mode only behind an explicit "Try a demo league" button.
7. MFL: delete OAuth; support public leagues (no login), per-league **API key**, or username/password via POST with TLS verification on.

### Phase 2 — Phone-ready core experience
- Cut to 4 tabs: **My Team · League · Trade · Settings**. Merge Optimization into My Team; H2H into League.
- Mobile-first layout (bottom tab bar, cards not wide tables).
- League power-rankings **share image** for group chats (free marketing).
- Do-not-trade / trade-at-premium tags on players.

### Phase 3 — The differentiator
- ✅ **Manager profiles** from three seasons of league trades (Sleeper + MFL): activity, partners, picks gained/spent, age of players bought vs sold, positions targeted, record on today's values. Tags: Trades a lot, Collects/Spends picks, Buys veterans/youth, Usually wins trades, Often overpays, Hasn't traded in a year. (`server/leagues/history.ts`, `server/model/managers.ts`, `POST /api/league/history`)
- ✅ **Trade report cards** (League → Trades): every trade graded on today's Futures Values, plus a "who wins their trades" leaderboard. Used picks are valued as a same-round pick in the next draft.
- ✅ **Trade finder** (Trade → Ideas, `src/lib/tradeFinder.ts`): value-fair 1-for-1 and 2-for-1 deals (2-for-1 asks ~10%+ premium) that raise your five-season outlook, ranked by both teams' outlook change, the partner's direction and trading profile; salary-cap safe; "Open in trade builder".
- ✅ **Targeted search** in Ideas: pick one of your players or picks to trade away and/or the positions you want back;
  the finder builds fair 1-for-1, 2-for-1 (you add a pick or player) and 1-for-2 (they add a pick or smaller piece)
  deals, ranked by your five-season change minus any overpay. Small lineup losses are allowed when you chose the move.
- ✅ **Multi-asset search**: choose several of your players/picks; the finder mixes them (up to three at once, plus a small
  add-on of at most half their value; never K/DEF).
- ✅ **Value gaps** (Trade → Value gaps, `src/lib/referenceValues.ts`): pick the values your league mates use —
  FantasyCalc market, FantasyPros experts, or a privately imported list (paste the KTC rankings page; parsed by name,
  mapped onto our scale by rank; saved in `user_settings.reference_values`). Lists: sell (they value yours higher),
  buy (cheaper on their values), hold (they'd lowball you). Trade builder shows the deal on their values; Ideas can
  require "looks fair on their values" and rank by how much you gain on ours.
  KTC is never fetched automatically: no public API; get permission before any automated use.
- Next: draft the trade message for the user to send.
- Contention-window forecast built on the existing 3-season simulation, fed by real values.

### Phase 4 — Launch
- Accounts + database (Postgres on Render/Railway, or Supabase) for saved leagues, tags, trade history, value history.
- Deploy on Render or Railway (~$5–20/mo). Domain. PWA install on phones.
- Beta with your league + 5–10 others before building payments.

## Running it
- `npm install`, then `npm run dev` → http://localhost:3000. Optional `GEMINI_API_KEY` for AI trade ideas.
- Production: `npm run build` then `NODE_ENV=production npm start` (Render/Railway). Server needs outbound access to `api.sleeper.app`, `*.myfantasyleague.com`, `raw.githubusercontent.com`.
- In the Claude workspace only: start with `NODE_USE_ENV_PROXY=1` so the server's fetches use the sandbox proxy.

## Private notebook + personal values — 22 Oct 2026
- **My team → Rules** (`src/screens/RulesScreen.tsx`): private notes (pin, tags, edit). Signed in = Supabase `user_rules`
  (owner-only row security); signed out = this device only, moved to the account on first sign-in.
- **Personal value adjustments** (`src/lib/personalValues.ts`, stored in `user_settings`): premium/discount on picks by
  drafts away (with a "match the market's time discount" shortcut from the league's own pick prices), and a discount on
  your players who aren't in your best projected lineup. Shown only to that user: "On your values" in the trade builder
  and a "From your rules" section in Trade → Ideas. Never changes league/market values.
- Accounts: Supabase email sign-in link (`src/context/AccountContext.tsx`); keys served by `/api/config` from env.

## Start/sit — 22 Oct 2026
- **My team → This week** (`src/screens/WeekScreen.tsx`, `server/sources/weekly.ts`, `POST /api/projections/week`):
  Sleeper's weekly projections (Rotowire), scored for the league (std / half / PPR, +0.5 per TE catch with TE premium),
  MFL ids mapped through the DynastyProcess crosswalk and team codes for defenses. Best legal lineup by slot, close calls
  within 1.5 pts, backups for questionable starters, bench with byes. Weeks: this week plus the next two.

## Pick board + player links — 24 Oct 2026
- **League → Picks** (`src/screens/PicksBoardScreen.tsx`): the pick spreadsheet as a grid. One year at a time: rows =
  original team, columns = rounds, cell = current owner's initials (yours gold, one highlighted team dark, picks still
  with their original team grey). **Totals**: picks per team per year (green/red = more/fewer than rounds), firsts, and
  pick value with a small bar. Team initials editable (saved on the device).
- **Read & watch** on each player (Values → tap a player; `src/data/contentSources.ts`): Footballguys (subscriber;
  site search until we have their player-id map), FantasyPros, KTC, YouTube, Pro Football Reference.

### Content partners (business plan)
- Every source is one entry in `CONTENT_SOURCES`; `partner: true` sorts it first and labels it "Partner"; `ref` adds a
  referral/affiliate code to every link; links carry `rel="sponsored"`.
- Deep links to subscriber articles need the partner's player ids (e.g. Footballguys `ChasJa00`). Ask partners for an
  id map or feed (player → article URLs, rankings); store it per partner and key by Sleeper/MFL id.
- Later: move the list to a Supabase `content_partners` table so partners can be added without a deploy; track clicks
  per partner for revenue reporting; disclose partner links in the app.

## Protecting the product — 24 Oct 2026
- Repo is **private**. `LICENSE`: proprietary, all rights reserved; `package.json` license `UNLICENSED`.
- **Terms of Service** and **Privacy Policy** in the app (`src/screens/LegalScreen.tsx`, links at the bottom of every page,
  consent lines on Connect and sign-in). Drafts: fill in `LEGAL` (state, contact) and have a lawyer review before charging.
- **Server-only logic**: trade finder (`server/model/tradeFinder.ts`), "from your rules" ideas
  (`server/model/personalIdeas.ts`) and the season outlook (`server/model/outlook.ts`) no longer ship to the browser.
  New endpoints: `POST /api/trade/ideas`, `/api/trade/personal-ideas`, `/api/trade/impact`. The server keeps each synced
  league's evaluation for 3 hours (re-syncs if needed).
- **Identity + limits** (`server/security.ts`): Supabase access token → user; otherwise IP. Sliding 10-minute limits per
  route (signed out / signed in): all API 600/2000, sync 20/80, board 30/150, history 10/40, projections 60/240,
  ideas 40/300, impact 200/1200, AI 5/30.
- **Full rankings need sign-in** when accounts are on (Supabase env set): signed-out callers get the top 150 plus
  players in the league they synced.
- Open question for a lawyer: DynastyProcess data is GPL-3 licensed; confirm how it can be used in a paid, closed product
  (or replace it with licensed data) before charging.

## NFL contracts in values — 28 Oct 2026
- Every player's NFL deal (OverTheCap via nflverse): years, $/yr, guarantees, dead money and cap saved if cut by season,
  cut-risk year, fifth-year option, free-agency year (`server/model/contracts.ts`, `data/nfl-contracts.json`).
- Measured effects of free agency and releases (by position/age) and how often big deals end early
  (`data/contract-effects.json`), applied to five-season projections. See docs/VALUES.md.
- Shown as a quiet "FA 2027" / "Cut risk 2027" tag on players, a contract section with the dead-money table in
  Values, and "Contract watch" in the trade builder.
- To do: refresh the data on a schedule (weekly in season); add OverTheCap to the permissions list before charging.

## Redraft mode — 29 Oct 2026
- **One app, mode follows the league.** `LeagueSettings.format` = dynasty / keeper / redraft (Sleeper `settings.type`,
  ESPN keeper count, Yahoo keeper flag; MFL and Fleaflicker default and can be changed). A league switcher at the top
  lists saved leagues grouped by type, with a type selector that overrides the platform and reloads.
- **Rest-of-season values** (`server/model/ros.ts`): 50% our weekly projections from now through the fantasy playoffs
  (Sleeper/Rotowire, league scoring, playoff weeks 1.5×, byes zero, points above a replacement starter, rank-mapped to
  the market scale), 50% FantasyCalc redraft market. K/DEF at 30% (streamed). Same Board shape, so every tool works.
- **Redraft screens:** My team → This week / Season (playoff odds from 4,000 simulations of the real schedule incl.
  median games, remaining games with win chances, playoff-week strength) / Waivers (points per week added to your
  lineup, FAAB bid guide) / Rules. League, Values, Trade adapted (no picks, ages, five-season views).
- **Platforms:** ESPN (public, or private with espn_s2 + SWID per request), Yahoo (OAuth; refresh token in an
  encrypted httpOnly cookie, nothing stored server-side; needs YAHOO_CLIENT_ID/SECRET), Fleaflicker (public API).
  Player ids mapped to Sleeper via the DynastyProcess crosswalk, then name + position against Sleeper's directory; team
  codes normalized (JAC→JAX). **Tested live 29 Oct:** ESPN public league (1667721), Fleaflicker active league (316893)
  incl. schedule, records, FAAB. Yahoo awaits the app keys in Render. Trade history is Sleeper/MFL only for now.
- **Player links:** Footballguys (direct, PFR-style ids), FantasyPros, ESPN, Yahoo, CBS, NFL.com, PFR, KTC (dynasty).
- Next: live-test ESPN/Yahoo/Fleaflicker; FAAB guide from league bid history; live draft assistant (before August).

## Yahoo, weather, league norms — 30 Oct to 2 Nov 2026
- **Yahoo:** sign-in works; fantasy data is refused (403) until Yahoo approves the app in its Fantasy API access program
  (applied 31 Oct; Yahoo quotes 1–2 weeks, others report 3 weeks to 2+ months). The app explains this to users.
- **Weather alerts** on This week: NWS forecast for each outdoor game window; projections adjusted by position from
  measured 2016–2025 effects (docs/VALUES.md). Not yet confirmed against live forecasts.
- **League norms:** QB depth advice and backup-QB value follow what each league actually carries and trades.
- Fixed: ESPN/Fleaflicker/Yahoo players showed as "Bye" on This week.

## Own trade market, portfolio, watchlist, trade tracker — 4 Nov 2026
- **Trade database:** 77,528 real dynasty trades from 5,711 public Sleeper leagues (snowball crawl; no usernames).
  Values → Trades (search by player or pick) and each player's recent trades. A daily GitHub workflow
  (.github/workflows/market-data.yml) re-checks known leagues and finds new ones; state in the Actions cache,
  seeded from data/market-seed. MFL trades can't be collected this way.
- **Our trade values** fitted from those trades (docs/VALUES.md): rank correlation with FantasyCalc 0.91 Superflex,
  0.89 1QB. Shown as "Our trade data"; not in Futures Value yet. Candidate replacement for the FantasyPros share.
- **Portfolio** (My team → Portfolio): every player you own across saved leagues, valued in each league's format.
- **Watchlist** (Values → Watchlist): value since you added him; account or device storage (needs
  `user_settings.watchlist`: re-run supabase/schema.sql).
- **Trade tracker** (Trade → My trades): your trades across saved Sleeper/MFL leagues on today's values.
- Data permissions: see the project doc data-permissions.md (KTC import likely conflicts with KTC's terms; OverTheCap
  data needs a license; FantasyCalc free under 1,000 monthly users with attribution, no trade-calculator substitute).

### Decided / next
- **No weekly team email in season** (managers check the app several times a week). Later: an off-season digest,
  monthly or twice a month, going weekly around the NFL draft and training camp.
- **Rookie report** — built 4 Dec 2026 with athleticism and account-synced scouting reports (see below). Still to do
  before the 2027 draft (late April): landing-spot updates after the draft.
- Public value-chart and market-report pages (search traffic); draft assistant before August.

## Contention tools, targeted trades, league history — 11 to 18 Nov 2026
- **Playoff run** (My team, 11 Nov). Every player's fantasy-playoff schedule is graded from the fantasy points his
  playoff opponents allow, and the screen shows:
  - your playoff lineup
  - upgrades ranked by points a week over the starter they'd replace
  - "Build for later": injured or underperforming players on losing teams
  - the easiest schedules by position

  Trade-deadline countdown added 16 Nov. The deadline comes from Sleeper (week), ESPN and Yahoo (dates); MFL users
  set it themselves. After the deadline, upgrades switch to free agents. Tested by Sean 16 Nov.
- **Rebuild mode** (My team, 11 Nov): sell veterans past their position's sell age to teams with winning records, for
  picks and players 24 or younger, scored on seasons two to five. "Check an offer" flags sideways starter-for-starter
  swaps. Tested by Sean 16 Nov.
- **Trade ideas** (Trade → Ideas):
  - "Trade for" any player or pick on another team, with 1-, 2- and 3-piece packages (12 Nov; tested by Sean 16 Nov)
  - "Picks" under Looking for (12 Nov)
  - "Show different ideas" skips every package already shown until none are left (16 Nov)
- **League → History** (18 Nov), MFL and Sleeper:
  - champions from the playoff bracket
  - all-time standings
  - highest weekly scores, blowouts, lowest scores
  - head to head
  - notes on scoring and lineup changes between eras

  Teams are followed through name changes (Sleeper: by owner). It closes the main feature gap with Roster Audit (see
  competitor-roster-audit.md).
- **Landing page** (18 Nov) now leads with what isn't free elsewhere: trade ideas for your roster, contend or rebuild,
  salary-cap leagues, every platform.
- **Name:** "Dynasty Futures" and "Fantasy Futures" are taken. Sean's checks found **Chase Rings** clear on USPTO,
  the App Store and Google Play. Proposed tagline: "Always contend." Waiting on the domain purchase before renaming.

## From the first tester's feedback — 18 Nov 2026 (see user-feedback.md)
- **Usage on player pages:** weekly snap share, trend, and rank among teammates by snaps (nflverse/PFR). Sleeper
  depth charts are stored but not shown because they're stale.
- **RB aging by tier** (docs/VALUES.md): elite backs hold through 28, other starters drop at 27. Non-elite backs
  aged 25+ now fall a little faster in the model.
- **Draft-class strength** from ~100k trades since 2024: 2027 class +9%, 2026 −7%, 2028 −8%. Shown on League → Picks.
- **Next from this feedback:**
  1. athleticism percentiles from combine data
  2. devy rankings (needs college data plus a recruiting-rankings source)
  3. ask the tester what felt complicated in redraft

## Rookies and the prospect model — 4 Dec 2026
- **College data:** CollegeFootballData.com (commercial use allowed; raw data stays in this private repo). Monthly
  GitHub Action `college-data.yml` pulls 2008 onward and rebuilds `data/prospects.json` (`scripts/analysis/prospects.py`).
- **Model:** odds a QB/RB/WR/TE becomes a fantasy starter (top-24 RB/WR, top-12 QB/TE points per game in his first
  three seasons), trained on the 2012–2023 draft classes. Features: best and final share of team production, breakout
  age (estimated from recruiting class), receiving yards per team pass attempt (QB: yards per attempt in starting
  seasons), rushing share, recruiting stars, power conference, weight; plus draft slot after the draft.
- **Tested on classes it hadn't seen:** AUC with draft slot QB .83, RB .79, WR .80, TE .86 (draft slot alone .82/.80/.83/.86);
  college-only QB .69, RB .68, WR .67, TE .79. Honest read: after the draft, draft slot carries most of the signal;
  college production mostly helps before the draft and with late-round sleepers.
- **Values → Rookies:** drafted rookies (last two classes) ranked by hit odds and Futures Value together, with rookie ADP,
  league owner, rookies who already had a starter season marked "Hit", and the three closest past college profiles;
  next-class college prospects ranked within position ("odds if drafted").
- **Gaps:** prospects board can't know who will declare; ages are estimated.

### Athleticism and scouting reports — 4 Dec 2026
- **Combine data** (nflverse, from Pro Football Reference; 2000 to 2026). Athletic scores out of 10 against every
  tester at the position since 2000: size-adjusted speed (speed score), burst (vertical, broad), agility (3-cone,
  shuttle), and their average. Shown on every rookie and prospect.
- **Measured effect:** athleticism improves the pre-draft odds for QB (.655 → .69 on tested players), RB (.647 → .67) and
  TE (.752 → .784); nothing for WR; no gain once draft slot is known (teams already price it in). Players who skip
  the combine hit less often at RB (18% vs 29%) and TE (7% vs 16%). Prospects switch to the athletic model once
  their combine results are in (late February).
- **Scouting reports** (any rookie or prospect): tier (Elite, Starter, Flex, Stash, Pass), six 1–5 trait grades per
  position with notes, overall (average or your own), film watched, summary. Saved to the account (Supabase
  `scout_reports`, owner-only) or this browser when signed out; first-version notes migrate automatically.
- **My board:** your graded players by class and tier, flagged where you're well above or below the model.
  **Print portfolio:** a summary board, then one page per player (grades, notes, model, college and athletic
  profile, comps); print or save as PDF.
- Next: share a portfolio (read-only link), import film notes, and a separate scouting product for teams (see
  user-feedback / video-grading idea).

### Rookie model v2 and the 10-draft backtest — 4 Dec 2026 (see docs/ROOKIE_MODEL.md)
- Walk-forward backtest of the 2016–2025 drafts (draft-day information only; 2023–2025 held out). NFL results now from
  nflverse back to 2005, exact ages from birth dates, college data back to 2004 (usable from 2010).
- Final exam (2023–2025): v2 .869 vs draft order .878, experts .879, **v2 + market .881**; top-24 rookies who hit per
  class 11.0 (v2) and 11.3 (v2 + market) vs 10.3 experts, 10.0 draft order. 2019–2025 vs experts: v2 + market +0.6
  (ahead in 78% of resamples).
- Findings: draft slot dominates WR; rushing (QB), productive seasons + receiving (RB), early breakout + size (TE) add
  signal; landing spot and athleticism don't predict three-year results. College-only prospect board is well below a
  scouting board (.75 vs .83).
- App: v2 calibrated odds, "How accurate?" page, landing spot as context, better comps (draft slot and size).
- Next: better college receiving data (targets/routes) tested in the backtest; use scouting-report grades as features
  once a few classes are graded; rookie ADP as the market input; longer-horizon targets.
