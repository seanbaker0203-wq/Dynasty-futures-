#!/usr/bin/env python3
"""Breaking alerts: find big NFL news for dynasty-relevant players since the last check.

  python3 scripts/alerts/detect.py --out /tmp/alerts --snapshot /tmp/alerts-state/snapshot.json
  python3 scripts/alerts/render.py --out /tmp/alerts --event 0   # after the agent writes takes.json

Compares Sleeper's player directory with snapshot.json, kept on the alerts-state branch (not main, so hourly
updates don't redeploy the app), (team and injury status of the ~400 most valuable
players in our Superflex trade values). An event is:
  - a team change for a top-300 player (trade, signing or release; the agent finds out which and sources it)
  - a move to IR / PUP / suspension for a top-200 player
  - a new "Out" for a top-75 player
Each event carries our market context from before the news: value and rank, position rank, trades in the last
seven days, and the depth chart he joins or leaves. The first run only writes the snapshot.
"""
import argparse, json, os, sys, time, urllib.request
from collections import Counter

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
LONG = {'IR', 'PUP', 'Suspended'}


def main(out, SNAP):
    os.makedirs(out, exist_ok=True)
    P = json.load(urllib.request.urlopen('https://api.sleeper.app/v1/players/nfl', timeout=120))
    TV = json.load(open(os.path.join(ROOT, 'data/trade-values.json')))['superflex']
    vals = {k: v['value'] for k, v in TV['values'].items() if not k.startswith('P') and k in P}
    ranked = sorted(vals, key=lambda k: -vals[k])
    rank = {k: i for i, k in enumerate(ranked, 1)}
    pos_rank = {}
    for pos in ('QB', 'RB', 'WR', 'TE'):
        for i, k in enumerate([k for k in ranked if P[k].get('position') == pos], 1):
            pos_rank[k] = i
    watch = ranked[:400]
    now = {k: {'team': P[k].get('team'), 'injury': P[k].get('injury_status')} for k in watch}

    old = json.load(open(SNAP)) if os.path.exists(SNAP) else None
    events = []
    if old:
        trades = json.load(open(os.path.join(ROOT, 'data/market-trades.json')))['trades']
        week_ago = time.time() * 1000 - 7 * 86400e3
        traded = Counter(i for t in trades if t[0] >= week_ago for s in (t[5], t[6]) for i in s)
        def depth(team, pos, skip):
            if not team:
                return []
            mates = [(k, p) for k, p in P.items() if p.get('team') == team and p.get('position') == pos and k != skip and p.get('depth_chart_order')]
            mates.sort(key=lambda kp: kp[1]['depth_chart_order'])
            return [{'id': k, 'name': p.get('full_name'), 'depth': p['depth_chart_order'], 'value': vals.get(k), 'injury': p.get('injury_status')} for k, p in mates[:3]]
        for k in watch:
            o = old['players'].get(k)
            if not o:
                continue
            p, r, n = P[k], rank[k], now[k]
            kind = None
            if o['team'] != n['team'] and r <= 300:
                kind = 'released' if not n['team'] else ('signed' if not o['team'] else 'team_change')
            elif n['injury'] in LONG and o['injury'] not in LONG and r <= 200:
                kind = 'long_injury'
            elif n['injury'] == 'Out' and o['injury'] != 'Out' and o['injury'] not in LONG and r <= 75:
                kind = 'out'
            if not kind:
                continue
            events.append({'kind': kind, 'id': k, 'name': p.get('full_name'), 'pos': p.get('position'), 'age': p.get('age'),
                           'from_team': o['team'], 'to_team': n['team'], 'old_injury': o['injury'], 'injury': n['injury'],
                           'body_part': p.get('injury_body_part'), 'news_updated': p.get('news_updated'),
                           'value': vals[k], 'rank': r, 'pos_rank': pos_rank.get(k), 'trades_7d': traded.get(k, 0),
                           'new_depth': depth(n['team'], p.get('position'), k) if kind in ('team_change', 'signed') else [],
                           'old_depth': depth(o['team'], p.get('position'), k) if kind != 'signed' else [],
                           'values_asof': TV['asof']})
        events.sort(key=lambda e: e['rank'])
    os.makedirs(os.path.dirname(SNAP), exist_ok=True)
    json.dump({'checked': int(time.time()), 'players': now}, open(SNAP, 'w'), separators=(',', ':'))
    json.dump(events, open(os.path.join(out, 'events.json'), 'w'), indent=1)
    if not old:
        print('first run: snapshot written, no alerts')
    print(f'{len(events)} events:', '; '.join(f"#{e['rank']} {e['name']} {e['kind']} {e['from_team']}->{e['to_team']} {e['old_injury']}->{e['injury']}" for e in events))


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default='/tmp/alerts')
    ap.add_argument('--snapshot', required=True, help='snapshot.json in the alerts-state branch worktree')
    a = ap.parse_args()
    main(a.out, a.snapshot)
