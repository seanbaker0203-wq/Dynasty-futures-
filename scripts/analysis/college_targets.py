#!/usr/bin/env python3
"""
College target data from play-by-play, per player-season: targets, share of team targets, yards per target, catch
rate, red-zone (inside the 20) and third-down target shares, receiving yards share by play.

Research source: sportsdataverse espn_cfb_pbp releases (ESPN play-by-play, 2008 onward). Used to test in the
rookie backtest whether target data improves the model. For the live product, pull the same plays from
CollegeFootballData (/plays) with our key, whose terms allow commercial use.

Usage: python3 college_targets.py <first year> <last year> <out.json.gz> [work dir]
"""
import gzip, json, os, sys, subprocess
import pandas as pd

first, last, out = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
work = sys.argv[4] if len(sys.argv) > 4 else '/tmp/pbp'
os.makedirs(work, exist_ok=True)
URL = 'https://github.com/sportsdataverse/sportsdataverse-data/releases/download/espn_cfb_pbp/play_by_play_{y}.parquet'
res = {}
for y in range(first, last + 1):
    f = os.path.join(work, f'espn_{y}.parquet')
    if not os.path.exists(f):
        subprocess.run(['curl', '-fsSL', '-o', f, URL.format(y=y)], check=False)
    if not os.path.exists(f) or os.path.getsize(f) < 1000:
        print(y, 'missing'); continue
    cols = ['pos_team_id', 'receiver_player_id', 'receiver_player_name', 'target', 'pass_attempt', 'completion',
            'yds_receiving', 'yardsToEndzone', 'start.yardsToEndzone', 'down', 'start.down', 'season_type']
    have = pd.read_parquet(f, columns=None).columns
    d = pd.read_parquet(f, columns=[c for c in cols if c in have])
    t = d[(d['target'] == 1) & d['receiver_player_id'].notna()].copy()
    ytg = 'start.yardsToEndzone' if 'start.yardsToEndzone' in t else ('yardsToEndzone' if 'yardsToEndzone' in t else None)
    dn = 'start.down' if 'start.down' in t else ('down' if 'down' in t else None)
    t['rz'] = (t[ytg] <= 20).astype(int) if ytg else 0
    t['third'] = (t[dn] == 3).astype(int) if dn else 0
    t['yds'] = t['yds_receiving'].fillna(0) if 'yds_receiving' in t else 0
    t['comp'] = t['completion'].fillna(0) if 'completion' in t else 0
    team = t.groupby('pos_team_id').agg(team_targets=('target', 'size'), team_rz=('rz', 'sum'), team_third=('third', 'sum'), team_yds=('yds', 'sum'))
    pl = t.groupby(['receiver_player_id', 'pos_team_id']).agg(name=('receiver_player_name', 'first'), targets=('target', 'size'),
                                                              rz=('rz', 'sum'), third=('third', 'sum'), yds=('yds', 'sum'), rec=('comp', 'sum'))
    pl = pl.join(team, on='pos_team_id')
    n = 0
    for (pid, tid), r in pl.iterrows():
        key = str(int(pid))
        cur = res.setdefault(key, {}).get(str(y))
        if cur and cur['targets'] >= r['targets']: continue  # transferred mid-season: keep the bigger team
        res[key][str(y)] = {'name': r['name'], 'targets': int(r['targets']), 'tgt_share': round(r['targets'] / max(r['team_targets'], 1), 4),
                            'ypt': round(r['yds'] / max(r['targets'], 1), 2), 'catch': round(r['rec'] / max(r['targets'], 1), 3),
                            'rz_share': round(r['rz'] / max(r['team_rz'], 1), 4), 'third_share': round(r['third'] / max(r['team_third'], 1), 4),
                            'yd_share': round(r['yds'] / max(r['team_yds'], 1), 4)}
        n += 1
    print(y, 'plays', len(d), 'targets', len(t), 'players', n, 'ytg', ytg, 'down', dn, flush=True)
    os.remove(f)
json.dump(res, gzip.open(out, 'wt'), separators=(',', ':'))
print('players', len(res))
