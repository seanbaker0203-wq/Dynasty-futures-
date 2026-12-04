#!/usr/bin/env python3
"""
Ten-draft walk-forward backtest of the rookie model (2016-2025 NFL drafts).

Honest by construction: to rank class T, a model learns only from classes whose three-year results were known by
that draft (classes <= T-3), using only college data through each player's final college season, combine results
and (post-draft model) draft slot. Nothing from after the draft leaks in.

Outcome ("hit"): a top-24 RB/WR or top-12 QB/TE half-PPR points-per-game season (8+ games) in the first three NFL
seasons; for the 2025 class, which has played 1.8 seasons, the first two. Also scored on total half-PPR points in the
first three seasons (rank correlation).

Benchmarks:
  draft slot      NFL draft order alone
  market          FantasyPros dynasty rookie rankings (expert consensus) taken right after each NFL draft
                  (2019, 2021-2025; 2020 only exists from just before the draft). Internal yardstick only.
  pre-draft board ESPN's pre-draft big board rank (from CFBD), for the pre-draft model

Development years 2016-2022; 2023-2025 are a holdout that is scored once, after the model is chosen.

Usage: python3 rookie_backtest.py <nflverse dir> <dynastyprocess files dir> [--spec NAME] [--holdout] [--out file.json]
"""
import argparse, collections, csv, gzip, json, math, os, re, sys
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from scipy.stats import spearmanr

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from prospect_lib import College, Combine, NflOutcomes, Landing, add_landing, drafted_rows, norm, TOP, POSITIONS

DEV = list(range(2016, 2023))
HOLDOUT = [2023, 2024, 2025]
FIRST_TRAIN = 2010

# ---------- model specs (feature sets per position) ----------
BASE = {'QB': ['yprr_proxy', 'rush_share', 'breakout_age', 'stars', 'power'],
        'RB': ['dominator', 'yprr_proxy', 'breakout_age', 'stars', 'power', 'weight'],
        'WR': ['dominator', 'breakout_age', 'yprr_proxy', 'stars', 'power'],
        'TE': ['dominator', 'breakout_age', 'yprr_proxy', 'stars', 'power']}
V2 = {'QB': ['rush_share', 'weight'], 'RB': ['years_productive', 'yprr_proxy', 'rating'], 'WR': ['stars'],
      'TE': ['breakout_age', 'weight', 'tested', 'rush_share', 'draft_age']}
PRE_V2 = {'QB': ['stars', 'best_scrim_pg', 'draft_age_est'],
          'RB': ['stars', 'scrim_pg', 'draft_age_est', 'yprr_proxy', 'weight'],
          'WR': ['stars', 'early_declare', 'best_rec_ypa', 'speed_z'],
          'TE': ['stars', 'breakout_age_est', 'athletic_z', 'tested']}
PRE_V2_NO_COMBINE = {p: [f for f in v if f not in ('speed_z', 'athletic_z', 'tested')] for p, v in PRE_V2.items()}
SPECS = {
    'pre_v2': {'feats': PRE_V2, 'draft': False},
    'pre_v2_nocombine': {'feats': PRE_V2_NO_COMBINE, 'draft': False},
    'v2': {'feats': V2, 'draft': True},
    'v2_more': {'feats': V2, 'draft': True, 'train_lag': 2},
    'capital': {'feats': {p: [] for p in POSITIONS}, 'draft': True},
    'live': {'feats': BASE, 'draft': True},  # the model live in the app on 4 Dec 2026
    'live_pre': {'feats': BASE, 'draft': False},
}


def spec_feats(spec, pos):
    return SPECS[spec]['feats'][pos]


def matrix(rows, feats, draft):
    m = [[float(r[k]) for k in feats] + ([math.log(r['pick'])] if draft else []) for r in rows]
    return np.array(m, dtype=float).reshape(len(rows), len(feats) + (1 if draft else 0))


def train_label(r, T):
    return r['hit3'] if r['year'] <= T - 3 else r['hit2']


def fit_predict(train, test, feats, draft, C=0.15, label='hit3', T=None):
    A, B = matrix(train, feats, draft), matrix(test, feats, draft)
    if A.shape[1] == 0: return np.zeros(len(test))
    lo, hi = np.percentile(A, 2, axis=0), np.percentile(A, 98, axis=0)
    A, B = np.clip(A, lo, hi), np.clip(B, lo, hi)
    mu, sd = A.mean(0), A.std(0) + 1e-9
    y = np.array([train_label(r, T) if T else r[label] for r in train])
    clf = LogisticRegression(C=C, max_iter=3000).fit((A - mu) / sd, y)
    return clf.predict_proba((B - mu) / sd)[:, 1]


def label(r):
    return r['hit3'] if r['seasons_seen'] >= 3 else r['hit2']


# ---------- market benchmark ----------
def parse_archive_name(s):
    """'Jonathan TaylorJ. Taylor Wisconsin' -> 'Jonathan Taylor' (full name runs straight into the short name)."""
    ms = [m for m in re.finditer(r"([A-Z][a-z]?)\.\s", s) if m.start() > 0 and s[m.start() - 1] != ' ']
    return s[: ms[-1].start()] if ms else s


def market_ranks(dp_dir):
    """class year -> {(norm name, pos): rank} from FantasyPros rookie ECR right after the draft."""
    out = {}
    arch = os.path.join(dp_dir, 'archives', 'fantasypros')
    for y, fname, timing in ((2019, 'rookies-20190507.csv', 'post'), (2020, 'rookies-20200421.csv', 'pre')):
        p = os.path.join(arch, fname)
        if not os.path.exists(p): continue
        d = {}
        for r in csv.DictReader(open(p, encoding='utf-8-sig')):
            if not r.get('Pos') or not r.get('Rookies (Team)'): continue
            pos = re.sub(r'\d+', '', r['Pos'])
            d[(norm(parse_archive_name(r['Rookies (Team)'])), pos)] = int(r['Rank'])
        out[y] = {'ranks': d, 'timing': timing}
    import pandas as pd
    df = pd.read_csv(os.path.join(dp_dir, 'db_fpecr.csv.gz'), low_memory=False)
    df = df[df.page_type == 'dynasty-rk']
    for y in range(2021, 2026):
        snap = df[(df.scrape_date >= f'{y}-05-01') & (df.scrape_date <= f'{y}-08-31')]
        if snap.empty: continue
        first = snap.scrape_date.min()
        s = snap[snap.scrape_date == first]
        out[y] = {'ranks': {(norm(r.player), re.sub(r'\d+', '', str(r.pos))): float(r.ecr) for r in s.itertuples()}, 'timing': 'post', 'date': first}
    return out


def market_lookup(ranks, name, pos):
    """Exact name + position, then name alone, then first initial + last name (nicknames: Tank/Nathaniel Dell)."""
    n = norm(name)
    if (n, pos) in ranks: return ranks[(n, pos)]
    by_name = [v for (k, _), v in ranks.items() if k == n]
    if len(by_name) == 1: return by_name[0]
    parts = [w for w in re.sub(r'\b(jr|sr|ii|iii|iv)\.?$', '', name.lower()).split() if w]
    if len(parts) >= 2:
        last, init = norm(parts[-1]), parts[0][0]
        cand = [v for (k, p), v in ranks.items() if p == pos and k.endswith(last) and k.startswith(init)]
        if len(cand) == 1: return cand[0]
        cand = [v for (k, p), v in ranks.items() if p == pos and k.endswith(last)]  # nickname, unique last name
        if len(cand) == 1: return cand[0]
    return None


# ---------- evaluation ----------
def auc(y, s):
    y = np.asarray(y)
    return float(roc_auc_score(y, s)) if 0 < y.sum() < len(y) else None


def evaluate(rows, years, specs, market, pre=False):
    """Walk forward over `years`. Returns per-year, per-position and pooled metrics for each spec and benchmark."""
    res = {'by_year': {}, 'pooled': {}, 'calibration': {}, 'topN': {}, 'players': {}}
    pooled = collections.defaultdict(lambda: collections.defaultdict(lambda: {'y': [], 's': [], 'pts': []}))
    top = collections.defaultdict(lambda: collections.defaultdict(lambda: {'hits': 0, 'pts': 0.0, 'n': 0}))
    calib = collections.defaultdict(list)
    for T in years:
        test = [r for r in rows if r['year'] == T]
        scores = {}
        for spec in specs:
            lag = SPECS[spec].get('train_lag', 3)
            train = [r for r in rows if FIRST_TRAIN <= r['year'] <= T - lag]
            s = np.zeros(len(test))
            for pos in POSITIONS:
                idx = [i for i, r in enumerate(test) if r['pos'] == pos]
                tr = [r for r in train if r['pos'] == pos]
                if not idx or not tr: continue
                p = fit_predict(tr, [test[i] for i in idx], spec_feats(spec, pos), SPECS[spec]['draft'], C=SPECS[spec].get('C', 0.15), T=T)
                for i, v in zip(idx, p): s[i] = v
            scores[spec] = s
        scores['draft_slot'] = np.array([-r['pick'] for r in test], dtype=float)
        if pre: scores['espn_board'] = np.array([-(r['pre_draft_rank'] or 400) for r in test], dtype=float)
        if T in market:
            mk = market[T]['ranks']
            scores['market'] = np.array([-(market_lookup(mk, r['name'], r['pos']) or 200) for r in test], dtype=float)
        if 'market' in scores:
            pr = lambda v: np.argsort(np.argsort(v)) / max(len(v) - 1, 1)
            for spec in specs:
                scores[f'{spec}+market'] = (pr(scores[spec]) + pr(scores['market'])) / 2
            scores['slot+market'] = (pr(scores['draft_slot']) + pr(scores['market'])) / 2
        if pre:
            pr = lambda v: np.argsort(np.argsort(v)) / max(len(v) - 1, 1)
            for spec in specs:
                scores[f'{spec}+espn'] = (pr(scores[spec]) + pr(scores['espn_board'])) / 2
        ylab = [label(r) for r in test]
        pts = [r['pts3'] for r in test]
        res['by_year'][T] = {}
        for k, s in scores.items():
            res['by_year'][T][k] = {'auc_all': auc(ylab, s)}
            for pos in POSITIONS:
                idx = [i for i, r in enumerate(test) if r['pos'] == pos]
                if not idx: continue
                pooled[k][pos]['y'] += [ylab[i] for i in idx]
                pooled[k][pos]['s'] += [float(s[i]) for i in idx]
                pooled[k][pos]['pts'] += [pts[i] for i in idx]
                # within-class rank of the score (comparable across years)
                order = np.argsort(np.argsort(-s[idx]))
                pooled[k][pos].setdefault('r', [])
                pooled[k][pos]['r'] += list((order / max(len(idx) - 1, 1)).tolist())
            # rookie-draft view: the top 12 / 24 / 36 rookies by this ranking (all positions, 1QB)
            for n in (12, 24, 36):
                pick = np.argsort(-s)[:n]
                top[k][n]['hits'] += sum(ylab[i] for i in pick)
                top[k][n]['pts'] += sum(pts[i] for i in pick)
                top[k][n]['n'] += 1
        for spec in specs:
            for r, p in zip(test, scores[spec]): calib[spec].append((float(p), label(r)))
        res['players'][T] = [{'name': r['name'], 'pos': r['pos'], 'pick': r['pick'], 'hit': label(r), 'best_rank': r['best_rank'],
                              'pts3': round(r['pts3'], 1), **{k: round(float(scores[k][i]), 4) for k in scores}} for i, r in enumerate(test)]
    for k, d in pooled.items():
        res['pooled'][k] = {}
        for pos, v in d.items():
            # pooled AUC uses within-class percentile ranks so years with different score scales mix fairly
            res['pooled'][k][pos] = {'auc': auc(v['y'], [-x for x in v['r']]),
                                     'spearman_pts': float(spearmanr([-x for x in v['r']], v['pts']).correlation),
                                     'n': len(v['y']), 'hits': int(sum(v['y']))}
        ys = sum((v['y'] for v in d.values()), [])
        rs = sum(([-x for x in v['r']] for v in d.values()), [])
        res['pooled'][k]['ALL'] = {'auc': auc(ys, rs), 'n': len(ys)}
    for k, d in top.items():
        res['topN'][k] = {n: {'hits_per_class': round(v['hits'] / v['n'], 2), 'pts_per_class': round(v['pts'] / v['n'])} for n, v in d.items()}
    for spec, pairs in calib.items():
        buckets = [(0, .1), (.1, .2), (.2, .35), (.35, .5), (.5, .7), (.7, 1.01)]
        res['calibration'][spec] = [{'range': f'{int(a*100)}-{min(int(b*100),100)}%', 'n': len(g), 'predicted': round(float(np.mean([p for p, _ in g])), 3), 'actual': round(float(np.mean([h for _, h in g])), 3)}
                                    for a, b in buckets for g in [[(p, h) for p, h in pairs if a <= p < b]] if g]
    return res


def summary(res, keys):
    lines = []
    head = f"{'':14}" + ''.join(f'{p:>8}' for p in POSITIONS + ('ALL',)) + '   top12 hits  top24 hits  top24 pts'
    lines.append(head)
    for k in keys:
        if k not in res['pooled']: continue
        pr = res['pooled'][k]
        t = res['topN'].get(k, {})
        lines.append(f'{k:14}' + ''.join(f"{(pr.get(p, {}).get('auc') or 0):8.3f}" for p in POSITIONS + ('ALL',))
                     + f"   {t.get(12, {}).get('hits_per_class', 0):10}  {t.get(24, {}).get('hits_per_class', 0):10}  {t.get(24, {}).get('pts_per_class', 0):9}")
    lines.append('rank corr with 3-yr points: ' + '  '.join(f"{k}: " + ' '.join(f"{p}{res['pooled'][k][p]['spearman_pts']:.2f}" for p in POSITIONS if p in res['pooled'][k]) for k in keys if k in res['pooled']))
    return '\n'.join(lines)


def load_rows(nflv, combine_csv=None):
    col = College()
    cb = Combine(combine_csv or os.path.join(nflv, 'combine.csv'))
    out = NflOutcomes(nflv)
    rows = drafted_rows(col, cb, out, nflv, FIRST_TRAIN)
    add_landing(rows, Landing(nflv), nflv)
    avg_w = {p: float(np.mean([r['weight'] for r in rows if r['pos'] == p and r['weight']])) for p in POSITIONS}
    for r in rows:
        if not r['weight']: r['weight'] = avg_w[r['pos']]
    return rows


def report(rows, market):
    """Everything the app and the write-up show: 10-year scorecard, holdout, per-class report cards."""
    specs = ['v2']
    allyears = DEV + HOLDOUT
    full = evaluate(rows, allyears, specs, market)
    hold = evaluate(rows, HOLDOUT, specs, market)
    mk_years = [y for y in allyears if y in market]
    vsm = evaluate(rows, mk_years, specs, market)
    keys = ['v2', 'draft_slot', 'market', 'v2+market']
    pick = lambda res: {k: {p: {m: (round(v[m], 3) if isinstance(v.get(m), float) else v.get(m)) for m in ('auc', 'spearman_pts', 'n', 'hits')}
                            for p, v in res['pooled'][k].items()} for k in keys if k in res['pooled']}
    classes = {}
    for T in allyears:
        pl = full['players'][T]
        top = sorted(pl, key=lambda p: -p['v2'])[:12]
        disagree = []
        if 'market' in pl[0]:
            pr = lambda key: {p['name']: i for i, p in enumerate(sorted(pl, key=lambda q: -q[key]))}
            mr, vr = pr('market'), pr('v2')
            for p in pl:
                gap = mr[p['name']] - vr[p['name']]  # positive: model liked him more than the market did
                if abs(gap) >= 8 and min(mr[p['name']], vr[p['name']]) < 30:
                    # market rank kept only as a direction in the app (the expert rankings aren't ours to republish)
                    disagree.append({'name': p['name'], 'pos': p['pos'], 'pick': p['pick'], 'model_rank': vr[p['name']] + 1,
                                     'market_rank': mr[p['name']] + 1, 'hit': p['hit'], 'best_rank': p['best_rank']})
            disagree.sort(key=lambda d: -abs(d['market_rank'] - d['model_rank']))
        classes[T] = {'holdout': T in HOLDOUT, 'market_timing': market.get(T, {}).get('timing'),
                      'auc': {k: (round(v['auc_all'], 3) if v['auc_all'] else None) for k, v in full['by_year'][T].items() if k in keys},
                      'hits': sum(p['hit'] for p in pl), 'players': len(pl),
                      'model_top12': [{'name': p['name'], 'pos': p['pos'], 'pick': p['pick'], 'odds': round(p['v2'], 3), 'hit': p['hit'], 'best_rank': p['best_rank']} for p in top],
                      'disagreements': disagree[:8]}
    # bootstrap: model+market vs market, within-class resampling
    rng = np.random.default_rng(7)
    P = [dict(p, year=T) for T in mk_years for p in full['players'][T]]
    def st(sample, key):
        ys, ss = [], []
        for y in mk_years:
            g = [p for p in sample if p['year'] == y]
            if not g: continue
            v = np.array([p[key] for p in g]); r = np.argsort(np.argsort(v)) / max(len(v) - 1, 1)
            ys += [p['hit'] for p in g]; ss += list(r)
        return roc_auc_score(ys, ss)
    by = {y: [p for p in P if p['year'] == y] for y in mk_years}
    boots = collections.defaultdict(list)
    for _ in range(1000):
        s = []
        for y in mk_years:
            g = by[y]; s += [g[i] for i in rng.integers(0, len(g), len(g))]
        m = st(s, 'market')
        for k in ('v2', 'v2+market', 'draft_slot'): boots[k].append(st(s, k) - m)
    vs_market = {k: {'diff': round(float(np.mean(v)), 3), 'lo90': round(float(np.percentile(v, 5)), 3), 'hi90': round(float(np.percentile(v, 95)), 3),
                     'p_better': round(float(np.mean(np.array(v) > 0)), 2)} for k, v in boots.items()}
    return {'built': __import__('datetime').date.today().isoformat(),
            'years': allyears, 'dev_years': DEV, 'holdout_years': HOLDOUT, 'market_years': mk_years,
            'hit_definition': 'top-24 RB/WR or top-12 QB/TE half-PPR points per game (8+ games) in the first three seasons; 2025 class: first two',
            'all_years': pick(full), 'holdout': pick(hold), 'market_years_only': pick(vsm),
            'top24': {k: full['topN'][k][24] for k in keys if k in full['topN']},
            'top24_market_years': {k: vsm['topN'][k][24] for k in keys if k in vsm['topN']},
            'top24_holdout': {k: hold['topN'][k][24] for k in keys if k in hold['topN']},
            'calibration_raw': full['calibration']['v2'], 'vs_market_bootstrap': vs_market, 'classes': classes}


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('nflv'); ap.add_argument('dp')
    ap.add_argument('--specs', default='capital,live')
    ap.add_argument('--holdout', action='store_true')
    ap.add_argument('--pre', action='store_true', help='pre-draft models (no draft slot): compare with ESPN big board')
    ap.add_argument('--out')
    ap.add_argument('--report', help='write the app/report summary JSON here')
    a = ap.parse_args()
    rows = load_rows(a.nflv)
    market = market_ranks(a.dp)
    if a.report:
        rep = report(rows, market)
        for c in rep['classes'].values():  # ship only the direction of each disagreement, not the experts' rank
            for x in c['disagreements']: x['market_rank'] = x['model_rank'] + (99 if x['market_rank'] > x['model_rank'] else -99)
        json.dump(rep, open(a.report, 'w'), indent=1, default=float)
        print('report written', a.report)
        sys.exit(0)
    years = HOLDOUT if a.holdout else DEV
    specs = a.specs.split(',')
    res = evaluate(rows, years, specs, market, pre=a.pre)
    keys = specs + ['draft_slot', 'market'] + [f'{x}+market' for x in specs] + ['slot+market'] + (['espn_board'] + [f'{x}+espn' for x in specs] if a.pre else [])
    print(f"years {years[0]}-{years[-1]}  players {sum(len(v) for v in res['players'].values())}")
    print(summary(res, keys))
    mk_years = [y for y in years if y in market]
    if mk_years:
        sub = evaluate(rows, mk_years, specs, market, pre=a.pre)
        print(f'\nsame players, only years with a market benchmark ({mk_years}):')
        print(summary(sub, keys))
    if a.out: json.dump(res, open(a.out, 'w'), indent=1, default=float)
