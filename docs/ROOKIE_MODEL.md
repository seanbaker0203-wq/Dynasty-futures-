# Rookie model: the 10-draft backtest

_Built 4 Dec 2026. Code: `scripts/analysis/prospect_lib.py` (data and features), `rookie_backtest.py` (backtest),
`rookie_features_search.py` (feature search), `prospects.py` (live model). Results: `data/rookie-backtest.json`, shown
in the app under Values → Rookies → How accurate?. Rebuilt monthly by `.github/workflows/college-data.yml`._

## The question

Does our rookie model pick fantasy starters better than (a) NFL draft order and (b) the dynasty market, measured on
the last ten NFL drafts (2016–2025)?

**Hit** = a top-24 RB/WR or top-12 QB/TE half-PPR points-per-game season (8+ games) in a player's first three NFL
seasons. The 2025 class has played 1.8 seasons, so it is judged on its first two. We also check rank correlation with
total fantasy points over three seasons.

## How the test stays honest

- **Walk forward.** To rank class T, the model learns only from classes whose three-year results were known by that
  draft (T−3 and earlier, back to 2010). Nothing from after the draft leaks in.
- **Draft-day inputs only.** College stats through the final college season (CollegeFootballData), combine
  (nflverse/PFR), exact age from birth date, recruiting rating, and draft slot.
- **Holdout.** Features were chosen on 2016–2022. The 2023–2025 classes were held back and scored once at the end.
  (Exception, disclosed: the pre-draft board's holdout was looked at once before its final choice.)
- **Benchmarks.** NFL draft order, all ten classes. Expert consensus rookie rankings from right after each draft
  (FantasyPros via DynastyProcess's archive; 2019, 2021–2025; 2020 only from just before the draft). Internal yardstick
  only: the app shows aggregate scores and directions, never the experts' player-level ranks. ESPN's pre-draft big
  board (from CFBD) for the pre-draft model.
- **NFL results** from nflverse (2005 onward), linked to each pick by draft year and pick number, with a last-name
  check. Players matched: 99%+ of QB/RB/WR/TE picks since 2010.

Known soft spots: combine z-scores are standardized against all years (a monotone rescale; no effect on rankings within
a year); landing-spot departures read next season's rosters (not used by the model); small samples (about 13 hits per
class).

## Results

AUC = how often a ranking puts a player who hit above one who didn't (0.5 = coin flip, 1 = perfect).

**Final exam, 2023–2025 (never touched while building):**

| Ranking | QB | RB | WR | TE | All | Top-24 rookies who hit, per class |
|---|---|---|---|---|---|---|
| Old model (live until today) | .869 | .769 | .879 | .897 | .842 | 9.7 |
| **New model (v2)** | .844 | .822 | .902 | .924 | .869 | **11.0** |
| NFL draft order | .844 | .851 | .902 | .930 | .878 | 10.0 |
| Expert consensus | .844 | .858 | .893 | .941 | .879 | 10.3 |
| **Model + market** | .844 | .849 | .906 | .941 | **.881** | **11.3** |

**All years with an expert benchmark (2019–2025, 531 players, 96 hits):** model .860, experts .862, draft order .853,
model + market .871. Bootstrap (1,000 resamples within each class), compared with the experts:

- **Model + market:** +0.6 points (90% range −0.7 to +2.0); ahead in 78% of resamples.
- **Model alone:** −1.4 points; ahead in 19%.
- **Draft order:** −3.5 points; ahead in 1%.

**By class (model vs draft order vs experts):** the model's best year was 2022 (.848 vs .702 vs .771: it had Jake
Ferguson 17th when the experts had him far lower; he finished TE9). Its worst relative year was 2020 (.866 vs .953 vs
.915), a class where draft order was almost perfect.

**Calibration.** Raw odds were too cautious at both ends (players given ~7% hit 1–2% of the time; 35–50% hit ~52–65%).
The live model now rescales its odds against left-out classes (Platt scaling).

## What predicts a rookie hit (and what doesn't)

| Position | Adds to draft slot (kept) | Tested, didn't hold up |
|---|---|---|
| QB | rushing share of team, weight | athleticism, landing spot |
| RB | productive college seasons, receiving yards per team pass attempt, recruiting rating | landing spot (vacated carries), athleticism |
| WR | recruiting stars (barely) | breakout age, dominator, yards per team attempt, age, athleticism, landing spot |
| TE | breakout age (from birth date), weight, attending the combine, rushing share, age | landing spot |

- **Draft slot is the strongest single signal everywhere,** and almost the whole story for WRs. Within the first
  round, younger WRs and early declares hit more (age AUC 0.69, early declare 0.73), but that didn't survive
  year-by-year testing with the training data available at each draft.
- **Landing spot doesn't predict three-year outcomes.** Vacated targets/carries, team pass rate, QB play and draft
  competition all made predictions worse. It may matter for year one; we show it as context only.
- **Athleticism** helps for pre-draft TE/RB in older samples, but not once draft slot is known, and not in the
  2010+ walk-forward. Shown, not used in the odds.
- **The market (experts) beats draft order** (+3.5 points). Our model carries information the market misses, mostly at
  QB and TE: blending the two is the best ranking we have.

## Before the draft (college prospect board)

| Ranking | Dev 2016–2022 | Holdout 2023–2025 |
|---|---|---|
| Current live college model | .678 | .746 |
| Tuned college model | .763 | .670 (overfit) |
| ESPN pre-draft big board | .802 | .831 |

College production alone ranks prospects well below a real scouting board. The app keeps the simpler college model,
labels it a rough guide, and puts your own scouting reports next to it. **The gap between stats and the scouting
board is the case for film-based scouting**, both your reports and the AI scouting idea below.

## What's in the app now

- Drafted rookies: v2 odds (calibrated), ranked together with Futures Value (market), exact rookie age, landing spot
  as context, closest past picks matched on college profile, size and draft slot.
- College prospects: college-only odds, labeled a rough guide.
- "How accurate?": final exam, head-to-head with experts, all ten drafts, top-24 results, class report cards with the
  model's top 12 and its biggest disagreements with the experts.

## Paid college data: what we checked (4 Dec 2026)

**Free target data first.** We built college target data from play-by-play for every season 2008–2026
(`scripts/analysis/college_targets.py`; sportsdataverse ESPN play-by-play, research use only): targets, share of team
targets, yards per target, catch rate, red-zone and third-down shares, and age at a 20% target-share breakout.
All 1,042 drafted RB/WR/TE since 2010 matched. Spot checks: Jefferson 132 targets (24%) in 2019, Nabers 34% in 2023.

| Test | Result |
|---|---|
| Post-draft model + target data | No real gain: WR +0.011 in one setting, TE +0.005, RB worse. Draft slot already prices it in. |
| College-only board + target data | Better on 2016–2022, **worse on 2023–2025** (RB .688 → .673, WR .741 → .710), TE unchanged. Not kept. |

Raw signal exists (first-round WRs: yards per target .64, early target breakout .66; TEs: target and third-down share
.62–.73), but it doesn't add to what the model and draft slot already know.

**Paid sources.**

| Source | Price | College stats | Commercial use |
|---|---|---|---|
| PFF Pro | $199.99/yr, API included | Grades, routes, yards per route run, 2014+ | **No.** Consumer plans are personal use only; commercial needs an enterprise license (sales). |
| Sports Info Solutions DataHub Pro | NCAA $999.99/yr or $149.99/mo; NFL + NCAA $1,399.99/yr | Charting (routes, coverage filters); CSV export, top 200 per leaderboard | Not stated; API and business use through sales@sportsinfosolutions.com. |
| CollegeFootballData tiers | $1 / $5 / $10 a month | Same stats as free, more calls, live data, GraphQL | Yes, every tier. |

**Recommendation.** Don't buy route data yet. Target share, its free cousin, didn't improve the model, so yards per route
run is unlikely to move it much; and the consumer plans can't be used in the product anyway. If we want to be sure, one
month of SIS NCAA ($149.99) is enough to export historical receiving leaderboards and run them through this backtest
for internal research, before any licensing conversation. The bigger lever before the draft is **expected draft
position** (a consensus big board): ESPN's board scores .83 vs .75 for college stats. Finding a licensable big board,
plus your own scouting grades, is the better investment.

## How to make it very good

In order of expected gain:

1. **Expected draft position before the draft.** A licensable consensus big board (or mock-draft consensus) as an input
   to the prospect board; draft slot is the strongest signal we have, and ESPN's board beats college stats .83 to .75.
   (College target data was tested 4 Dec 2026 and didn't help; route data is unlikely to; see above.)
2. **Your scouting reports as data.** Every graded trait, tier and note is saved per player. After a few classes, the
   backtest can test which of your grades add to the model (the same way we tested features). That turns your film
   work into a measured edge.
3. **Rookie ADP as the market input everywhere** (we have Sleeper rookie drafts for 2025–2026; keep collecting each
   May), and a fixed model + market blend weight chosen by the backtest rather than 50/50.
4. **Longer horizon targets:** dynasty value at year 3 and career points, not only "top-24 once", so the model also
   rewards durable starters.
5. **Re-run every spring** after the draft, scoring the newest class's year-one results.

## The AI scouting business (seed notes)

This work produces the pieces a scouting product needs:

- a measured definition of success (the backtest harness, reusable for any grading system)
- a structured grading rubric per position (traits 1–5, tiers, film log)
- labeled history: 1,200+ drafted players with outcomes

The open question is the film signal. The pre-draft gap (stats .75 vs a scouting board .83) is what film-based
evaluation is worth, and it's the market an AI scouting tool would compete in. A sensible path:

1. Collect structured human grades at scale through the Chase Rings rubric.
2. Measure which graded traits predict outcomes, using this backtest.
3. Only then train models to produce those trait grades from video (a separate company, licensed film, team and
   college customers).

Step 2 is the proof that makes step 3 fundable.
