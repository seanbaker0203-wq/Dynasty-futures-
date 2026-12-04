#!/usr/bin/env python3
"""
Live rookie and prospect model -> data/prospects.json (Values -> Rookies).

Hit = a top-24 RB/WR or top-12 QB/TE half-PPR points-per-game season (8+ games) in the first three NFL seasons.
Trained on the 2010 to (latest - 2) draft classes; NFL results from nflverse.

  post-draft model (drafted rookies)   v2 features + draft slot; chosen and tested in the 10-draft walk-forward
                                       backtest (scripts/analysis/rookie_backtest.py, docs/ROOKIE_MODEL.md)
  pre-draft model (college prospects)  college production only (athletic scores are shown, not used). In the
                                       backtest it ranks prospects well below a real scouting board: shown as a
                                       rough guide next to your own scouting.
Odds are recalibrated (Platt scaling on leave-one-class-out predictions) so a 30% means about 30%.

Usage: python3 prospects.py <sleeper history dir> <db_playerids.csv> <out json> <nflverse dir> [backtest json]
  nflverse dir: draft_picks.csv, players.csv, combine.csv, stats_player_reg_<year>.csv
"""
import csv, collections, datetime, json, math, os, sys
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from prospect_lib import (College, Combine, NflOutcomes, Landing, add_landing, drafted_rows, norm, TOP, POSITIONS)
from rookie_backtest import V2, BASE

HIST, IDS, OUT, NFLV = sys.argv[1:5]
BACKTEST = sys.argv[5] if len(sys.argv) > 5 else None
C_REG = 0.15
ATH_PRE = set()  # 4 Dec 2026 retest with nflverse outcomes back to 2010: athleticism no longer adds to pre-draft odds
FIRST_TRAIN = 2010

col = College()
cb = Combine(os.path.join(NFLV, 'combine.csv'))
out = NflOutcomes(NFLV)
rows = drafted_rows(col, cb, out, NFLV, FIRST_TRAIN)
add_landing(rows, Landing(NFLV), NFLV)
avg_w = {p: float(np.mean([r['weight'] for r in rows if r['pos'] == p and r['weight']])) for p in POSITIONS}
for r in rows:
    if not r['weight']: r['weight'] = avg_w[r['pos']]
latest_draft = max(r['year'] for r in rows)
TRAIN_LAST = latest_draft - 2  # these classes have at least two NFL seasons
label = lambda r: r['hit3'] if r['seasons_seen'] >= 3 else r['hit2']

# Sleeper ids (for values, ADP and league owners in the app)
ids = {}
for r in csv.DictReader(open(IDS)):
    if r['espn_id'] not in ('', 'NA') and r['sleeper_id'] not in ('', 'NA'): ids[r['espn_id']] = r['sleeper_id']
sp = json.load(open(os.path.join(HIST, 'sleeper_players_full.json')))
by_nm = {}
for sid, p in sp.items():
    if p.get('espn_id'): ids.setdefault(str(p['espn_id']), sid)
    by_nm.setdefault((norm(p.get('full_name')), p.get('position')), sid)


def fset(pos, kind):
    if kind == 'post': return V2[pos]
    return BASE[pos] + (['athletic_z'] if kind == 'pre_ath' else [])


def mat(rs, pos, kind, clip=None):
    feats = fset(pos, kind)
    m = np.array([[float(r[k]) for k in feats] + ([math.log(r['pick'])] if kind == 'post' else []) for r in rs], dtype=float)
    m = m.reshape(len(rs), len(feats) + (1 if kind == 'post' else 0))
    if clip is None: clip = (np.percentile(m, 2, axis=0), np.percentile(m, 98, axis=0))
    return np.clip(m, *clip), clip


models, metrics = {}, {}
lg = lambda p: np.log(np.clip(p, 1e-4, 1 - 1e-4) / (1 - np.clip(p, 1e-4, 1 - 1e-4)))


def train(pos, kind):
    tr = [r for r in rows if r['pos'] == pos and FIRST_TRAIN <= r['year'] <= TRAIN_LAST and (kind != 'pre_ath' or r['tested'])]
    y = np.array([label(r) for r in tr])
    A, clip = mat(tr, pos, kind)
    mu, sd = A.mean(0), A.std(0) + 1e-9
    # leave-one-class-out predictions, for the calibration curve and a quick check
    oof = np.zeros(len(tr))
    for yr in sorted({r['year'] for r in tr}):
        te = np.array([r['year'] == yr for r in tr])
        m2, s2 = A[~te].mean(0), A[~te].std(0) + 1e-9
        c = LogisticRegression(C=C_REG, max_iter=3000).fit((A[~te] - m2) / s2, y[~te])
        oof[te] = c.predict_proba((A[te] - m2) / s2)[:, 1]
    clf = LogisticRegression(C=C_REG, max_iter=3000).fit((A - mu) / sd, y)
    platt = LogisticRegression(C=100, max_iter=2000).fit(lg(oof).reshape(-1, 1), y)
    models[(pos, kind)] = (clf, mu, sd, clip, platt)
    names = fset(pos, kind) + (['draft_slot'] if kind == 'post' else [])
    m = metrics.setdefault(pos, {})
    if kind == 'pre': m.update({'players': len(tr), 'hits': int(y.sum())})
    m[kind] = {'loco_auc': round(float(roc_auc_score(y, oof)), 3), 'players': len(tr),
               'weights': {k: round(float(w), 3) for k, w in zip(names, clf.coef_[0])}}


for pos in POSITIONS:
    for kind in ('pre', 'post') + (('pre_ath',) if pos in ATH_PRE else ()):
        train(pos, kind)


def odds(r, kind):
    clf, mu, sd, clip, platt = models[(r['pos'], kind)]
    A, _ = mat([r], r['pos'], kind, clip)
    p = clf.predict_proba((A - mu) / sd)[:, 1]
    return float(platt.predict_proba(lg(p).reshape(-1, 1))[:, 1][0])


# Athletic 0-10 scores: percentile among every combine tester at the position since 2000.
ath_dist = collections.defaultdict(lambda: collections.defaultdict(list))
for (nm, yr, pos_), m in cb.by.items():
    a = cb.athletic(pos_, m)
    if a:
        for k in ('speed_z', 'burst_z', 'agility_z', 'athletic_z'):
            if a.get(k) is not None: ath_dist[pos_][k].append(a[k])
for d in ath_dist.values():
    for k in d: d[k].sort()


def ath_card(pos, a):
    if not a: return None
    out_ = {}
    for k in ('speed_z', 'burst_z', 'agility_z', 'athletic_z'):
        v = a.get(k)
        if v is None: continue
        d = ath_dist[pos][k]
        out_[k.replace('_z', '')] = round(10 * float(np.searchsorted(d, v)) / max(len(d), 1), 1)
    t = a['tests']
    out_['tests'] = {k: t[k] for k in ('forty', 'vertical', 'broad', 'cone', 'shuttle', 'ht', 'wt') if t.get(k) is not None}
    if t.get('speed_score'): out_['tests']['speed_score'] = round(t['speed_score'], 1)
    return out_


# Comps: nearest past draft picks on the college profile.
# Drafted players are also matched on draft slot (counted double) and weight; prospects on college profile only.
COMP_F = ['dominator', 'breakout_age_est', 'final_share', 'yprr_proxy', 'rush_share', 'stars', 'power']
COMP_POST = COMP_F + ['weight', 'log_pick']
COMP_W = {'log_pick': 2.0}
pool_by_pos = {p: [h for h in rows if h['pos'] == p and FIRST_TRAIN <= h['year'] <= TRAIN_LAST] for p in POSITIONS}
for h in rows: h['log_pick'] = math.log(h['pick'])
comp_stats = {}
for p, pool in pool_by_pos.items():
    for key, fl in (('pre', COMP_F), ('post', COMP_POST)):
        A = np.array([[float(h[k]) for k in fl] for h in pool])
        comp_stats[(p, key)] = (A, A.mean(0), A.std(0) + 1e-9, np.array([COMP_W.get(k, 1.0) for k in fl]), fl)


def comps(r, n=3):
    A, mu, sd, w, fl = comp_stats[(r['pos'], 'post' if r.get('pick') else 'pre')]
    v = (np.array([float(r[k]) for k in fl]) - mu) / sd
    d = np.sqrt(((((A - mu) / sd - v) * w) ** 2).sum(1))
    res = []
    for i in np.argsort(d):
        h = pool_by_pos[r['pos']][i]
        if h['college_id'] == r['college_id']: continue
        res.append({'name': h['name'], 'year': h['year'], 'pick': h['pick'], 'best_rank': h['best_rank'], 'hit': bool(label(h))})
        if len(res) == n: break
    return res


def card(r, kind):
    keep = ['best_rank', 'name', 'pos', 'team', 'conf', 'seasons', 'last_season', 'stars', 'pick', 'round', 'year', 'college_id']
    c = {**{k: r.get(k) for k in keep},
         'hit_odds': round(odds(r, kind), 3), 'model': kind,
         'profile': {'dominator': round(r['dominator'], 3), 'breakout_age': round(r['breakout_age'], 2), 'final_share': round(r['final_share'], 3),
                     'yprr_proxy': round(r['yprr_proxy'], 3), 'rush_share': round(r['rush_share'], 3)},
         'athletic': ath_card(r['pos'], r.get('ath')), 'comps': comps(r)}
    if kind == 'post':
        c['sleeper_id'] = ids.get(r['college_id']) or by_nm.get((norm(r['name']), r['pos']))
        c['draft_age'] = round(r['draft_age'], 1)
        c['nfl_team'] = r.get('nfl_team_code')
        c['landing'] = {'vacated_targets': round(r['vacated_targets'], 2), 'vacated_carries': round(r['vacated_carries'], 2),
                        'team_pass_rate': round(r['team_pass_rate'], 2), 'pos_ahead': r['pos_ahead']}
    return c


# 1) Drafted rookies: the last two classes, post-draft model; a starter-level season already = a hit.
rookies = []
for r in rows:
    if r['year'] < latest_draft - 1: continue
    c = card(r, 'post')
    c['model_odds'] = c['hit_odds']
    if c['best_rank'] and c['best_rank'] <= TOP[c['pos']]: c['hit_odds'] = 1.0
    rookies.append(c)
rookies.sort(key=lambda c: -c['hit_odds'])

# 2) College prospects for the next draft: active last season, 3+ years out of high school, not yet drafted.
drafted_ids = {str(d['collegeAthleteId']) for picks in col.drafts.values() for d in picks}
LAST = col.last
board = []
for pid, yrs in col.pl.items():
    if LAST not in yrs or pid in drafted_ids: continue
    pos = col.meta[pid]['pos']
    if pos not in TOP: continue
    f = col.features(pid, pos)
    if not f or LAST - f['start'] < 2: continue
    if pos == 'QB' and f['final_att'] < 150: continue
    if pos != 'QB' and f['final_share'] < 0.10: continue
    r = {**f, 'name': col.meta[pid]['name'], 'pos': pos, 'weight': avg_w[pos], 'college_id': pid, 'year': LAST + 1,
         'breakout_age_est': f['breakout_age'], 'draft_age_est': f['age_now'] + 0.6}
    a = cb.athletic(pos, cb.get(r['name'], LAST + 1, pos))  # appears once his combine is in (late February)
    r['ath'], r['tested'] = a, 1.0 if a else 0.0
    for k in ('speed_z', 'burst_z', 'agility_z', 'athletic_z'): r[k] = (a or {}).get(k) or 0.0
    if a and a['tests'].get('wt'): r['weight'] = a['tests']['wt']
    c = card(r, 'pre_ath' if a and pos in ATH_PRE else 'pre')
    c['draft_eligible'] = LAST + 1
    board.append(c)
board.sort(key=lambda c: -c['hit_odds'])
board = board[:250]

result = {'built': datetime.date.today().isoformat(),
          'hit_definition': 'top-24 RB/WR or top-12 QB/TE half-PPR PPG (8+ games) in first 3 NFL seasons',
          'training_classes': f'{FIRST_TRAIN}-{TRAIN_LAST}', 'metrics': metrics, 'rookies': rookies, 'prospects': board}
if BACKTEST and os.path.exists(BACKTEST): result['backtest'] = json.load(open(BACKTEST))
json.dump(result, open(OUT, 'w'), separators=(',', ':'))
print(json.dumps(metrics, indent=1)[:1500])
print('rookies', len(rookies), 'prospects', len(board))
for c in rookies[:12]: print(c['year'], c['pos'], c['name'], c['pick'], c['hit_odds'], c.get('model_odds'), c['sleeper_id'])
for c in board[:8]: print(c['pos'], c['name'], c['team'], c['hit_odds'])
