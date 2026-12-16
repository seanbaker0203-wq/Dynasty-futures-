#!/usr/bin/env python3
"""Personalized league email: "Your league this week", built only from the Chase Rings server's own tools.

  python3 scripts/newsletter/league_email.py --platform mfl --league 37804 --team 0010 \
      --server http://localhost:3456 --out /tmp/le

Writes email.html (logo as cid:att0), review.html (logo as a local file) and summary.json to --out.
No AI-written text: every line is a fixed sentence filled with numbers from the app, so it can go to every
user without review. Sections:
  1. Your lineup this week   best legal lineup from this week's projections (league scoring), close calls
  2. Injury watch            your likely starters with an injury designation
  3. Free agents worth adding  from the playoff-run tool: points a week over the starter they'd replace
  4. Dynasty stashes         the most valuable free agents (Futures Value)
  5. If you need a spot      lowest-value bench players
  6. Trade idea              the trade finder's best fit
"""
import argparse, json, os, sys, urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from tuesday import (G, GOLD, GOLDL, MUTED, INK, COND, SANS, ROOT, e, n, h2, para, small, table, stats)  # noqa: E402

FLEX = {'FLEX': ('RB', 'WR', 'TE'), 'SUPER_FLEX': ('QB', 'RB', 'WR', 'TE'), 'WRT': ('RB', 'WR', 'TE'), 'WR_TE': ('WR', 'TE'), 'RB_WR': ('RB', 'WR')}
OUT = {'Out', 'IR', 'PUP', 'Suspended', 'COV', 'NA'}


def post(server, path, body, timeout=240):
    req = urllib.request.Request(server + path, data=json.dumps(body).encode(), headers={'content-type': 'application/json'})
    return json.load(urllib.request.urlopen(req, timeout=timeout))


def best_lineup(players, slots, score):
    """Greedy best legal lineup: fixed slots first (scarcest first), then flex slots. players: dicts with position."""
    pool = sorted(players, key=lambda p: -score(p))
    used, lineup = set(), []
    fixed = [(s, c) for s, c in slots.items() if s not in FLEX and c]
    for slot, count in sorted(fixed, key=lambda sc: sc[0] not in ('QB', 'TE', 'K', 'DEF')):
        for p in [p for p in pool if p['position'] == slot and p['id'] not in used][:count]:
            used.add(p['id']); lineup.append((slot, p))
    for slot, elig in FLEX.items():
        for _ in range(slots.get(slot) or 0):
            p = next((p for p in pool if p['position'] in elig and p['id'] not in used), None)
            if p:
                used.add(p['id']); lineup.append((slot, p))
    return lineup, [p for p in pool if p['id'] not in used]


def build(platform, league, team, server, out):
    os.makedirs(out, exist_ok=True)
    req = {'platform': platform, 'league_id': league, 'franchise_id': team}
    sync = post(server, f'/api/sync/{platform}', req)
    S = sync['settings']
    slots = {k: v for k, v in S['slots'].items() if v}
    me = next(t for t in sync['league_teams'] if t['franchise_id'] == team)
    taxi = set(sync['roster'].get('taxi_ids') or []); ir = set(sync['roster'].get('reserve_ids') or [])
    roster = [p for p in sync['players'] if p['id'] not in taxi and p['id'] not in ir]

    # 1. This week's lineup from projections scored for the league.
    state = json.load(urllib.request.urlopen('https://api.sleeper.app/v1/state/nfl', timeout=30))
    pj = post(server, '/api/projections/week', {'platform': platform, 'week': int(state['week']), 'players': [{'id': p['id'], 'position': p['position'], 'team': p.get('nfl_team')} for p in roster],
                                                 'scoring_type': S.get('scoring_type'), 'te_premium': S.get('te_premium'), 'scoring_rules': S.get('scoring_rules')})
    proj = pj['projections']
    for p in roster:
        q = proj.get(p['id']) or {}
        p['proj'] = q.get('points'); p['opp'] = q.get('opponent'); p['inj'] = q.get('injury_status')
    able = [p for p in roster if p['proj'] is not None and (p['inj'] or '') not in OUT]
    lineup, bench = best_lineup(able, slots, lambda p: p['proj'] or 0)
    flex_starters = [(s, p) for s, p in lineup if s in FLEX or p['position'] in ('RB', 'WR', 'TE')]
    close, seen = [], set()
    for b in bench[:8]:
        for s, p in flex_starters:
            elig = FLEX.get(s, (s,))
            if p['id'] not in seen and b['position'] in elig and 0 <= (p['proj'] or 0) - (b['proj'] or 0) <= 1.5:
                close.append((p, b)); seen.add(p['id']); break
    close = close[:3]
    total = sum(p['proj'] or 0 for _, p in lineup)

    # 2. Injury watch: players the lineup would want, flagged.
    inj = [p for p in roster if p.get('inj') and p['proj'] is not None and p['proj'] >= 6]

    # 3. Free agents worth adding (playoff run tool: points a week over the playoff starter they'd replace).
    po = post(server, '/api/playoffs', req)
    mine = [m for m in po['mine'] if m.get('designation') not in ('TAXI', 'IR') and (m.get('injury') or '') not in OUT]
    pl, _ = best_lineup([{'id': m['key'], 'position': m['position'], **m} for m in mine], slots, lambda m: m['playoff_ppg'] or 0)
    def gain(fa):
        cands = [m['playoff_ppg'] for s, m in pl if s == fa['position'] or fa['position'] in FLEX.get(s, ())]
        return round(fa['playoff_ppg'] - min(cands), 1) if cands else 0
    adds = sorted(({**w, 'gain': gain(w)} for w in po['waivers']), key=lambda w: -w['gain'])
    adds = [w for w in adds if w['gain'] >= 0.5][:3]

    # 4. Dynasty stashes and 5. drop candidates (Futures Value).
    stash = sorted((f for f in sync.get('free_agents', []) if f.get('market_value')), key=lambda f: -f['market_value'])[:2]
    starters_ids = {p['id'] for _, p in lineup}
    drops = sorted((p for p in roster if p['id'] not in starters_ids and p['position'] not in ('K', 'DEF')), key=lambda p: p.get('market_value') or 0)[:2]

    # 6. Trade idea.
    idea = None
    try:
        ideas = post(server, '/api/trade/ideas', req).get('ideas') or []
        idea = ideas[0] if ideas else None
    except Exception as ex:
        print('trade ideas skipped:', ex, file=sys.stderr)

    summary = {'league': sync.get('league_name'), 'team': me['franchise_name'].strip(), 'record': me['record'], 'power_rank': me.get('power_rank'),
               'week': pj['week'], 'lineup_total': round(total, 1), 'adds': [a['name'] for a in adds], 'idea': idea and idea['partner_name']}
    json.dump(summary, open(os.path.join(out, 'summary.json'), 'w'), indent=1)

    # ---- render
    wk = pj['week']; rec = me['record']
    nm = lambda p: f"{e(p.get('full_name') or p.get('name'))} ({e(p['position'])}, {e(p.get('nfl_team') or 'FA')})"
    rows = []
    rows.append(para(f"<b>{e(summary['team'])}</b> · {rec['wins']}-{rec['losses']}{'-' + str(rec['ties']) if rec.get('ties') else ''} · "
                     f"#{me.get('power_rank')} of {len(sync['league_teams'])} in power rankings", 17))
    rows.append(h2(f'Week {wk}', 'Your best lineup this week'))
    rows.append(para(f"Projected for <b>{total:.1f} points</b> with your league's scoring. Players listed out or on IR are left out."))
    order = {s: i for i, s in enumerate(['QB', 'RB', 'WR', 'TE', 'FLEX', 'SUPER_FLEX', 'WRT', 'WR_TE', 'RB_WR', 'K', 'DEF'])}
    rows.append(table(['Slot', 'Player', 'Opp', 'Proj'],
                      [[e('SF' if s == 'SUPER_FLEX' else s), nm(p) + (f' <span style="color:#b0412c">· {e(p["inj"])}</span>' if p.get('inj') else ''), e(p.get('opp') or ''), f"{p['proj']:.1f}"]
                       for s, p in sorted(lineup, key=lambda sp: order.get(sp[0], 99))], right=(3,)))
    if close:
        rows.append(small('Close calls (within 1.5 points): ' + '; '.join(f"{e(p['full_name'])} {p['proj']:.1f} over {e(b['full_name'])} {b['proj']:.1f}" for p, b in close) + '.'))
    if inj:
        rows.append(h2('Injury watch', 'Check these before kickoff'))
        rows.append(table(['Player', 'Status', 'Proj'], [[nm(p), e(p['inj']), f"{p['proj']:.1f}"] for p in sorted(inj, key=lambda p: -(p['proj'] or 0))], right=(2,)))
    rows.append(h2('Waiver wire', 'Free agents worth adding'))
    if adds:
        rows.append(para(f"Ranked by points a week over the starter they'd replace in your playoff lineup (Weeks {po['weeks'][0]}–{po['weeks'][-1]})."))
        rows.append(table(['Player', 'Playoff pts/wk', 'Gain'], [[nm({**a, 'nfl_team': a['nfl_team']}), f"{a['playoff_ppg']:.1f}", f"+{a['gain']:.1f}"] for a in adds], right=(1, 2)))
    else:
        rows.append(para("No free agent in your league beats your current starters for the playoffs. Save your waiver budget."))
    if stash:
        rows.append(para(f'<b style="font:700 19px {COND};color:{G}">Dynasty stashes</b>'))
        rows.append(table(['Free agent', 'Age', 'Value'], [[nm(f), e(f.get('age') or ''), n(f['market_value'])] for f in stash], right=(1, 2)))
    if drops:
        rows.append(small('If you need a roster spot, your lowest-value bench players: ' + '; '.join(f"{e(p['full_name'])} ({n(p.get('market_value') or 0)})" for p in drops) + '.'))
    if idea:
        it = lambda side: ' + '.join(e(x['item'].get('full_name') or x['item'].get('description') or '') for x in side)
        rows.append(h2('Trade idea', f"With {idea['partner_name'].strip()}"))
        rows.append(para(f"You give <b>{it(idea['give'])}</b> ({n(idea['value_give'])}). You get <b>{it(idea['get'])}</b> ({n(idea['value_get'])})."))
        ch = idea.get('my_change') or []
        if ch:
            rows.append(para(f"Your projected lineup: <b>{ch[0]:+.1f} points a week</b> this season, {sum(ch) / len(ch):+.1f} a week on average over five seasons."))
        if idea.get('reasons'):
            rows.append(small(' '.join(e(r) for r in idea['reasons'])))
    rows.append(f'<tr><td align="center" style="border-top:2px solid {G};padding:22px 0 18px"><a href="https://chaserings.com" style="display:inline-block;background:{G};color:#f6f8f6;text-decoration:none;font:700 18px {COND};padding:12px 22px;border-radius:6px">Open your league in Chase Rings</a></td></tr>')

    def page(logo):
        return (f'<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Your league this week</title></head>'
                f'<body style="margin:0;background:#e6efe9"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e6efe9"><tr><td align="center" style="padding:16px 8px 32px">'
                f'<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;background:#ffffff;border-radius:6px">'
                f'<tr><td align="center" style="background:{G};padding:22px 20px 18px;border-radius:6px 6px 0 0"><img src="{logo}" width="180" alt="Chase Rings" style="display:block;width:180px;height:auto">'
                f'<div style="font:700 22px {COND};color:#f6f8f6;padding-top:10px">Your league this week</div>'
                f'<div style="font:600 15px {COND};color:{GOLDL}">{e(summary["league"].upper())} · WEEK {wk}</div></td></tr>'
                f'<tr><td style="padding:10px 28px 6px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">{"".join(rows)}</table></td></tr>'
                f'<tr><td align="center" style="background:{G};color:#cfdcd5;font:13px/1.5 {SANS};padding:18px 28px;border-radius:0 0 6px 6px">'
                f'<p style="margin:0 0 8px"><b style="color:#f6f8f6">Always contend.</b></p>'
                f'<p style="margin:0 0 8px">Projections: Sleeper. Values and tools: Chase Rings, with market values by FantasyCalc.</p>'
                f'<p style="margin:0 0 8px">You\'re getting this because you turned on league emails at chaserings.com. <a href="https://chaserings.com/email-settings" style="color:{GOLDL}">Email settings</a></p>'
                f'<p style="margin:0">Bexar Designs LLC · 304 Fox Hall Lane, San Antonio, TX 78213</p></td></tr>'
                f'</table></td></tr></table></body></html>')
    open(os.path.join(out, 'email.html'), 'w').write(page('cid:att0'))
    open(os.path.join(out, 'review.html'), 'w').write(page('file://' + os.path.join(ROOT, 'scripts/newsletter/logo.png')))
    print(json.dumps(summary))


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--platform', required=True); ap.add_argument('--league', required=True); ap.add_argument('--team', required=True)
    ap.add_argument('--server', default='http://localhost:3456'); ap.add_argument('--out', default='/tmp/le')
    a = ap.parse_args()
    build(a.platform, a.league, a.team, a.server, a.out)
