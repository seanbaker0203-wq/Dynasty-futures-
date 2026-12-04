#!/usr/bin/env python3
"""
Prospect model: odds that a college QB/RB/WR/TE becomes a fantasy starter, learned from past draft classes.

Hit = a top-24 (RB/WR) or top-12 (QB/TE) half-PPR points-per-game finish (8+ games) in the first three NFL seasons.
Training classes: 2012-2023 drafts (each has three NFL seasons in Sleeper's stats).

Features (college data from CollegeFootballData.com, data/college/):
  dominator      best season share of team receiving yards + receiving TDs (WR/TE); share of team scrimmage yards (RB)
  breakout_age   approx. age of first season with a 20% (WR/TE) / 15% (RB) share; age is estimated from the recruiting
                 class (18.5 in the fall of the high-school class year), the same way for past players and prospects
  final_share    last season's share (production in the final year)
  yprr_proxy     final season receiving yards per team pass attempt (WR/TE/RB) or yards per attempt (QB)
  rush_share     final season share of team rushing yards (RB, QB)
  stars          recruiting stars (0 when unranked)
  power          final season in a power conference
  weight         listed weight (drafted players only; prospects get the position average)
  draft capital  log of overall pick (post-draft model only; undrafted = 300)
No combine data in CFBD: athleticism is not in the model yet.

Two models per position: pre-draft (college only) for current college players, post-draft (adds draft capital) for
drafted rookies. Leave-one-class-out cross validation; we report AUC and Brier for each, and for draft capital alone.

Usage: python3 prospects.py <history dir with Sleeper stats> <db_playerids.csv> [out=data/prospects.json]
"""
import csv, gzip, json, math, os, sys, collections
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score, brier_score_loss

HIST, IDS = sys.argv[1], sys.argv[2]
ROOT = os.path.join(os.path.dirname(__file__), '..', '..')
OUT = sys.argv[3] if len(sys.argv) > 3 else os.path.join(ROOT, 'data', 'prospects.json')
COL = os.path.join(ROOT, 'data', 'college')
FIRST, LAST = 2008, json.load(open(os.path.join(COL, 'manifest.json')))['current_season']
POWER = {'SEC', 'Big Ten', 'B1G', 'Big 12', 'ACC', 'Pac-12'}
POSMAP = {'Quarterback': 'QB', 'Running Back': 'RB', 'Wide Receiver': 'WR', 'Tight End': 'TE'}
TOP = {'QB': 12, 'RB': 24, 'WR': 24, 'TE': 12}
BREAK = {'RB': 0.15, 'WR': 0.20, 'TE': 0.20, 'QB': None}


def load(name):
    p = os.path.join(COL, f'{name}.json.gz')
    return json.load(gzip.open(p, 'rt')) if os.path.exists(p) else []


# ---------- college seasons ----------
team = {}  # (year, team) -> stat -> value
for y in range(FIRST, LAST + 1):
    for r in load(f'team_{y}'):
        team.setdefault((y, r['team']), {})[r['statName']] = float(r['statValue'] or 0)

pl = collections.defaultdict(lambda: collections.defaultdict(dict))  # id -> year -> fields
meta = {}
for y in range(FIRST, LAST + 1):
    for cat in ('passing', 'rushing', 'receiving'):
        for r in load(f'player_{cat}_{y}'):
            pid = str(r['playerId'])
            s = pl[pid][y]
            s['team'], s['conf'] = r['team'], r['conference']
            try: s[f"{cat}_{r['statType']}"] = float(r['stat'])
            except (TypeError, ValueError): pass
            meta[pid] = {'name': r['player'], 'pos': r['position'], 'team': r['team']}

recruit = {}  # id -> (class year, stars, rating)
by_name = {}
for y in range(FIRST - 4, LAST + 2):
    for r in load(f'recruits_{y}'):
        rec = (r['year'], r.get('stars') or 0, r.get('rating') or 0)
        if r.get('athleteId'): recruit[str(r['athleteId'])] = rec
        by_name.setdefault((r['name'].lower(), r.get('committedTo')), rec)


def shares(pid, pos):
    """Per-season shares for one player."""
    out = {}
    for y, s in sorted(pl[pid].items()):
        t = team.get((y, s['team']))
        if not t: continue
        ry, rtd = s.get('receiving_YDS', 0), s.get('receiving_TD', 0)
        uy, utd = s.get('rushing_YDS', 0), s.get('rushing_TD', 0)
        tp, ttd = max(t.get('netPassingYards', 0), 1), max(t.get('passingTDs', 0), 1)
        tr, tscr = max(t.get('rushingYards', 0), 1), max(t.get('netPassingYards', 0) + t.get('rushingYards', 0), 1)
        if pos in ('WR', 'TE'): dom = (ry / tp + rtd / ttd) / 2
        elif pos == 'RB': dom = (uy + ry) / tscr
        else: dom = s.get('passing_YDS', 0) / tp
        out[y] = {'dom': dom, 'rec_ypa': ry / max(t.get('passAttempts', 0), 1), 'rush_share': uy / tr,
                  'ypa': s.get('passing_YPA', 0), 'att': s.get('passing_ATT', 0), 'conf': s['conf'], 'team': s['team'],
                  'yds': ry + uy + s.get('passing_YDS', 0)}
    return out


def features(pid, pos, name=None, through=None):
    sh = shares(pid, pos)
    if through: sh = {y: v for y, v in sh.items() if y <= through}
    if not sh: return None
    years = sorted(sh)
    rec = recruit.get(pid) or by_name.get(((name or meta.get(pid, {}).get('name', '')).lower(), sh[years[0]]['team']))
    start = rec[0] if rec and rec[0] <= years[0] else years[0]
    age = lambda y: 18.5 + (y - start)
    thr = BREAK[pos]
    if pos == 'QB':
        qual = [y for y in years if sh[y]['att'] >= 150]
        brk = age(qual[0]) if qual else age(years[-1]) + 1.5
    else:
        hit = [y for y in years if sh[y]['dom'] >= thr]
        brk = age(hit[0]) if hit else age(years[-1]) + 1.5  # never broke out: penalized
    last = sh[years[-1]]
    if pos == 'QB':  # efficiency only from real starting seasons
        q = [sh[y] for y in years if sh[y]['att'] >= 150]
        qb_ypa = q[-1]['ypa'] if q else 6.5
        qb_att = last['att']
    return {'dominator': max(v['dom'] for v in sh.values()), 'breakout_age': brk, 'final_share': last['dom'],
            'yprr_proxy': qb_ypa if pos == 'QB' else last['rec_ypa'], 'final_att': qb_att if pos == 'QB' else 0, 'rush_share': last['rush_share'],
            'stars': (rec[1] if rec else 0) or 0, 'power': 1.0 if last['conf'] in POWER else 0.0,
            'seasons': len(years), 'last_season': years[-1], 'age_now': age(years[-1]), 'team': last['team'],
            'conf': last['conf'], 'start': start}


# ---------- NFL outcomes (Sleeper) ----------
ids = {}
for r in csv.DictReader(open(IDS)):
    if r['espn_id'] not in ('', 'NA') and r['sleeper_id'] not in ('', 'NA'): ids[r['espn_id']] = r['sleeper_id']
sp = json.load(open(os.path.join(HIST, 'sleeper_players_full.json')))
by_nm = {}
norm = lambda n: ''.join(ch for ch in (n or '').lower().replace(' jr.', '').replace(' iii', '').replace(' ii', '') if ch.isalnum())
for sid, p in sp.items():
    if p.get('espn_id'): ids.setdefault(str(p['espn_id']), sid)
    by_nm.setdefault((norm(p.get('full_name')), p.get('position')), sid)
pos_rank = {}  # (year, sleeper id) -> positional PPG rank
for y in range(2012, LAST + 1):
    f = os.path.join(HIST, f'stats_{y}.json')
    if not os.path.exists(f): continue
    st = json.load(open(f))
    groups = collections.defaultdict(list)
    for sid, s in st.items():
        gp = s.get('gp') or 0
        pos = (sp.get(sid) or {}).get('position')
        if gp >= 8 and pos in TOP: groups[pos].append(((s.get('pts_half_ppr') or 0) / gp, sid))
    for pos, g in groups.items():
        for i, (_, sid) in enumerate(sorted(g, reverse=True)): pos_rank[(y, sid)] = i + 1

FEATS = ['dominator', 'breakout_age', 'final_share', 'yprr_proxy', 'rush_share', 'stars', 'power', 'weight']
USE = {'QB': ['yprr_proxy', 'rush_share', 'breakout_age', 'stars', 'power'],
       'RB': ['dominator', 'yprr_proxy', 'breakout_age', 'stars', 'power', 'weight'],
       'WR': ['dominator', 'breakout_age', 'yprr_proxy', 'stars', 'power'],
       'TE': ['dominator', 'breakout_age', 'yprr_proxy', 'stars', 'power']}
C_REG = 0.15
rows = []
draft_all = {}
for y in range(FIRST + 1, LAST + 2):
    for d in load(f'draft_{y}'):
        pos = POSMAP.get(d['position'])
        if not pos: continue
        draft_all[str(d['collegeAthleteId'])] = d
        f = features(str(d['collegeAthleteId']), pos, d['name'], through=y - 1)
        if not f: continue
        sid = ids.get(str(d['collegeAthleteId'])) or ids.get(str(d.get('nflAthleteId'))) or by_nm.get((norm(d['name']), pos))
        ranks = [pos_rank.get((yy, sid)) for yy in (y, y + 1, y + 2)] if sid else []
        best = min([r for r in ranks if r] or [999])
        rows.append({**f, 'name': d['name'], 'pos': pos, 'year': y, 'pick': d['overall'], 'round': d['round'],
                     'weight': d.get('weight') or 0, 'sleeper_id': sid, 'best_rank': best if best < 999 else None,
                     'hit': 1 if best <= TOP[pos] else 0, 'college_id': str(d['collegeAthleteId'])})

avg_w = {p: np.mean([r['weight'] for r in rows if r['pos'] == p and r['weight']]) for p in TOP}
for r in rows:
    if not r['weight']: r['weight'] = avg_w[r['pos']]


CLIP = {}
for p_ in TOP:
    hist = [r for r in rows if r['pos'] == p_ and 2012 <= r['year'] <= 2023]
    CLIP[p_] = {k: (float(np.percentile([r[k] for r in hist], 2)), float(np.percentile([r[k] for r in hist], 98))) for k in FEATS}


def X(rs, draft, feats=None):
    feats = feats or USE[rs[0]['pos']]
    m = [[min(max(r[k], CLIP[r['pos']][k][0]), CLIP[r['pos']][k][1]) for k in feats] for r in rs]
    if draft: m = [row + [math.log(r.get('pick') or 300)] for row, r in zip(m, rs)]
    return np.array(m, dtype=float)


models, metrics = {}, {}
for pos in TOP:
    train = [r for r in rows if r['pos'] == pos and 2012 <= r['year'] <= 2023]
    y = np.array([r['hit'] for r in train])
    metrics[pos] = {'players': len(train), 'hits': int(y.sum())}
    for kind, use_draft, cols in (('pre', False, None), ('post', True, None), ('capital_only', True, [-1])):
        preds = np.zeros(len(train))
        for yr in range(2012, 2024):  # leave one class out
            te = np.array([r['year'] == yr for r in train])
            if te.sum() == 0: continue
            Xa = X(train, use_draft)
            if cols: Xa = Xa[:, cols]
            mu, sd = Xa[~te].mean(0), Xa[~te].std(0) + 1e-9
            clf = LogisticRegression(C=C_REG, max_iter=2000).fit((Xa[~te] - mu) / sd, y[~te])
            preds[te] = clf.predict_proba((Xa[te] - mu) / sd)[:, 1]
        metrics[pos][kind] = {'auc': round(float(roc_auc_score(y, preds)), 3), 'brier': round(float(brier_score_loss(y, preds)), 4)}
        if kind != 'capital_only':
            Xa = X(train, use_draft)
            mu, sd = Xa.mean(0), Xa.std(0) + 1e-9
            clf = LogisticRegression(C=C_REG, max_iter=2000).fit((Xa - mu) / sd, y)
            models[(pos, kind)] = (clf, mu, sd)
            metrics[pos][kind]['weights'] = {k: round(float(c), 3) for k, c in zip(USE[pos] + (['draft_capital'] if use_draft else []), clf.coef_[0])}


def odds(r, kind):
    clf, mu, sd = models[(r['pos'], kind)]
    return float(clf.predict_proba((X([r], kind == 'post') - mu) / sd)[:, 1][0])


# Comps: nearest past drafted players on the standardized college profile.
def comps(r, n=3):
    pool = [h for h in rows if h['pos'] == r['pos'] and 2012 <= h['year'] <= 2023]
    A = X(pool, False); mu, sd = A.mean(0), A.std(0) + 1e-9
    v = (X([r], False)[0] - mu) / sd
    d = np.sqrt((((A - mu) / sd - v) ** 2).sum(1))
    out = []
    for i in np.argsort(d)[:n]:
        h = pool[i]
        out.append({'name': h['name'], 'year': h['year'], 'pick': h['pick'], 'best_rank': h['best_rank'], 'hit': bool(h['hit'])})
    return out


def card(r, kind):
    keep = ['best_rank', 'name', 'pos', 'team', 'conf', 'seasons', 'last_season', 'stars', 'pick', 'round', 'year', 'sleeper_id', 'college_id']
    return {**{k: r.get(k) for k in keep},
            'hit_odds': round(odds(r, kind), 3), 'model': kind,
            'profile': {k: round(float(r[k]), 3) for k in ['dominator', 'breakout_age', 'final_share', 'yprr_proxy', 'rush_share']},
            'comps': comps(r)}


# 1) Drafted rookies (most recent draft) and last year's class: post-draft model.
latest_draft = max(r['year'] for r in rows)
rookies = [card(r, 'post') for r in rows if r['year'] >= latest_draft - 1]
for c in rookies:  # already finished as a starter: a hit by definition
    c['model_odds'] = c['hit_odds']
    if c['best_rank'] and c['best_rank'] <= TOP[c['pos']]: c['hit_odds'] = 1.0
rookies.sort(key=lambda c: -c['hit_odds'])

# 2) College prospects: players active in the latest season, 3+ years out of high school, not yet drafted.
board = []
for pid, yrs in pl.items():
    if LAST not in yrs or pid in draft_all: continue
    pos = meta[pid]['pos']
    if pos not in TOP: continue
    f = features(pid, pos)
    if not f or LAST - f['start'] < 2: continue
    if pos == 'QB' and f['final_att'] < 150: continue
    if pos != 'QB' and f['final_share'] < 0.10: continue
    r = {**f, 'name': meta[pid]['name'], 'pos': pos, 'weight': avg_w[pos], 'college_id': pid, 'year': LAST + 1}
    c = card(r, 'pre')
    c['draft_eligible'] = LAST + 1
    board.append(c)
board.sort(key=lambda c: -c['hit_odds'])
board = board[:250]

json.dump({'built': __import__('datetime').date.today().isoformat(), 'hit_definition': 'top-24 RB/WR or top-12 QB/TE half-PPR PPG (8+ games) in first 3 NFL seasons',
           'training_classes': '2012-2023', 'metrics': metrics, 'rookies': rookies, 'prospects': board},
          open(OUT, 'w'), separators=(',', ':'))
print(json.dumps(metrics, indent=1))
print('rookies', len(rookies), 'prospects', len(board))
for c in board[:15]: print(c['pos'], c['name'], c['team'], c['hit_odds'], [x['name'] for x in c['comps']])
print('--- rookies')
for c in rookies[:15]: print(c['year'], c['pos'], c['name'], c['pick'], c['hit_odds'])
