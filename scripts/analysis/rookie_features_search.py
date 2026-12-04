#!/usr/bin/env python3
"""
Feature search for the rookie model, on the development years only (2016-2022 walk-forward; holdout untouched).
Per position: start from draft slot alone, add the candidate that most improves (pooled AUC + rank correlation with
three-year points) / 2, stop when nothing adds at least MIN_GAIN. Then try regularization strengths.

Usage: python3 rookie_features_search.py <nflverse dir> [--pre]   (--pre: no draft slot, for the college board)
"""
import argparse, math, os, sys
import numpy as np
from scipy.stats import spearmanr
from sklearn.metrics import roc_auc_score

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rookie_backtest import load_rows, fit_predict, label, DEV, FIRST_TRAIN
from prospect_lib import POSITIONS

CANDIDATES = ['draft_age', 'breakout_age', 'dominator', 'final_share', 'yprr_proxy', 'rec_share', 'rush_share', 'ypc',
              'scrim_pg', 'best_scrim_pg', 'rush_td_share', 'usage', 'pass_usage', 'stars', 'rating', 'power', 'weight',
              'height', 'early_declare', 'athletic_z', 'speed_z', 'burst_z', 'agility_z', 'tested', 'log_board', 'seasons',
              'best_rec_ypa', 'rec_ypg', 'best_rec_ypg', 'rec_yd_share', 'best_rec_yd_share', 'rec_td_share', 'years_productive',
              'late_x_dominator', 'late_x_breakout', 'late_x_best_rec_ypa',
              'early_x_draft_age', 'early_x_declare', 'early_x_breakout', 'early_x_best_rec_ypa',
              'day2_x_weight', 'day2_x_height', 'day2_x_productive',
              'vacated_targets', 'vacated_carries', 'team_pass_rate', 'qb_epa', 'pos_ahead', 'vacated_opp',
              'final_tgt_share', 'best_tgt_share', 'final_ypt', 'best_ypt', 'final_catch', 'final_rz_share', 'best_rz_share',
              'final_third_share', 'career_targets', 'tgt_breakout_age']
MIN_GAIN = 0.004


def prep(rows):
    for r in rows:
        r['log_board'] = math.log(r['pre_draft_rank']) if r['pre_draft_rank'] else math.log(400)
        if r['height'] in (None, ''): r['height'] = 0
        late = min(max((math.log(r['pick']) - math.log(32)) / (math.log(250) - math.log(32)), 0), 1)  # 0 = 1st round, 1 = 7th
        r['late_x_dominator'] = late * r['dominator']
        r['late_x_breakout'] = late * (r['breakout_age'] - 20)
        r['late_x_best_rec_ypa'] = late * r['best_rec_ypa']
        r['vacated_opp'] = r['vacated_carries'] if r['pos'] == 'RB' else r['vacated_targets']
        r.setdefault('tgt_breakout_age', r.get('tgt_breakout_age_est', 23))
        early = 1.0 if r['pick'] <= 40 else 0.0
        day2 = 1.0 if 33 <= r['pick'] <= 110 else 0.0
        r['early_x_draft_age'] = early * (r['draft_age'] - 22)
        r['early_x_declare'] = early * r['early_declare']
        r['early_x_breakout'] = early * (r['breakout_age'] - 20)
        r['early_x_best_rec_ypa'] = early * (r['best_rec_ypa'] - 2)
        r['day2_x_weight'] = day2 * (r['weight'] - 200)
        r['day2_x_height'] = day2 * ((r['height'] or 72) - 72)
        r['day2_x_productive'] = day2 * r['years_productive']
    return rows


def score(rows, pos, feats, draft, C=0.15, years=DEV):
    ys, rs, pts = [], [], []
    for T in years:
        test = [r for r in rows if r['year'] == T and r['pos'] == pos]
        train = [r for r in rows if FIRST_TRAIN <= r['year'] <= T - 3 and r['pos'] == pos]
        if not test or not train: continue
        if not feats and draft:
            s = np.array([-r['pick'] for r in test], dtype=float)
        else:
            s = fit_predict(train, test, feats, draft, C)
        order = np.argsort(np.argsort(-s)) / max(len(test) - 1, 1)
        ys += [label(r) for r in test]; rs += list(-order); pts += [r['pts3'] for r in test]
    a = roc_auc_score(ys, rs)
    sp = spearmanr(rs, pts).correlation
    return (a + sp) / 2, a, sp


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('nflv'); ap.add_argument('--pre', action='store_true')
    a = ap.parse_args()
    rows = prep(load_rows(a.nflv))
    draft = not a.pre
    POST_ONLY = ('late_x', 'early_x', 'day2_x', 'vacated', 'team_pass_rate', 'qb_epa', 'pos_ahead', 'log_board')
    cands = [c for c in CANDIDATES if not (a.pre and c.startswith(POST_ONLY))]  # pre-draft: nothing that needs the draft
    if a.pre:  # college players have estimated ages only
        cands = [{'draft_age': 'draft_age_est', 'breakout_age': 'breakout_age_est', 'tgt_breakout_age': 'tgt_breakout_age_est'}.get(c, c) for c in cands]
    chosen = {}
    for pos in POSITIONS:
        feats = [] if draft else ['stars']
        best, auc, sp = score(rows, pos, feats, draft)
        print(f'\n{pos} start {feats or ["draft slot"]}: {best:.3f} (auc {auc:.3f}, rank corr {sp:.3f})')
        while True:
            trials = []
            for c in cands:
                if c in feats: continue
                trials.append((score(rows, pos, feats + [c], draft), c))
            (s, au, spc), c = max(trials)
            if s - best < MIN_GAIN: break
            feats.append(c); best = s
            print(f'  + {c:14} {s:.3f} (auc {au:.3f}, rank corr {spc:.3f})')
        for C in (0.05, 0.15, 0.5, 2.0):
            print(f'  C={C}: {score(rows, pos, feats, draft, C)[0]:.3f}')
        chosen[pos] = feats
    print('\nchosen', chosen)
