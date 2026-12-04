#!/usr/bin/env python3
"""
Rookie ADP from real Sleeper rookie drafts (scripts/collect/rookie-drafts.ts), by season and format.
Each pick is put on a 12-team scale (pick 7 in a 10-team draft = pick 8.2), so leagues of any size compare.

Usage: python3 build_rookie_adp.py <rookie_drafts.ndjson> <sleeper players json> <out.json>
"""
import json, sys, statistics as st
from collections import defaultdict

src, players_path, out = sys.argv[1:4]
players = json.load(open(players_path))
seen = set()
by = defaultdict(lambda: defaultdict(list))  # (season, fmt) -> player -> [pick12]
drafts = defaultdict(set)
for line in open(src):
    try:
        r = json.loads(line)
    except Exception:
        continue
    k = (r['league_id'], r['season'], r['pick_no'])
    if k in seen or not r.get('teams'):
        continue
    seen.add(k)
    fmt = 'sf' if r['superflex'] else '1qb'
    pick12 = (r['pick_no'] - 1) / r['teams'] * 12 + 1
    by[(r['season'], fmt)][r['player_id']].append(pick12)
    drafts[(r['season'], fmt)].add(r['league_id'])

res = {'built': None, 'seasons': {}}
for (season, fmt), d in sorted(by.items()):
    n_drafts = len(drafts[(season, fmt)])
    rows = []
    for pid, picks in d.items():
        share = len(picks) / n_drafts
        if len(picks) < 5 or share < 0.25:  # drafted in at least a quarter of drafts
            continue
        p = players.get(pid, {})
        rows.append({
            'player_id': pid,
            'name': p.get('full_name') or pid,
            'position': p.get('position'),
            'team': p.get('team'),
            'adp': round(st.median(picks), 1),
            'mean': round(st.mean(picks), 1),
            'drafted_pct': round(min(1, share) * 100),
            'drafts': len(picks),
        })
    rows.sort(key=lambda r: r['adp'])
    for i, r in enumerate(rows):
        r['rank'] = i + 1
    res['seasons'].setdefault(str(season), {})[fmt] = {'drafts': n_drafts, 'players': rows[:80]}
    print(season, fmt, n_drafts, 'drafts;', ', '.join(f"{r['name']} {r['adp']}" for r in rows[:6]))
import datetime
res['built'] = datetime.date.today().isoformat()
json.dump(res, open(out, 'w'), indent=1)
