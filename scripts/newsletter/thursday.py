#!/usr/bin/env python3
"""Thursday newsletter: injuries, start/sit and the trade market before Thursday night's game.

  python3 scripts/newsletter/thursday.py gather --out /tmp/nlt
  python3 scripts/newsletter/thursday.py render --out /tmp/nlt

gather writes data.json from Sleeper (injury designations, this week's projections, season stats) and our own trade
data. The drafting agent writes takes.json (shape printed by gather), then render writes email.html and review.html.
Same rules as Tuesday: numbers only from data.json, news in our own words with a source, unsure facts in [[check: ...]].
"""
import argparse, datetime as dt, json, os, sys, time
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from tuesday import (ROOT, SLEEPER, CT, G, GOLD, GOLDL, INK, COND, SANS, YELLOW, BLUE, get, players_db, lead_candidates,  # noqa: E402
                     e, n, words, name, h2, para, small, table, stats, take)

TAKES = """takes.json shape (yellow = Sean's voice; wrap anything unverified in [[check: ...]]):
{
  "intro": "2-3 sentences, first person, signed '— Sean'",
  "injuries": {"<player_id from data.injuries>": "one or two sentences: what it means and what to do"},
  "startsit": "2-3 sentences on the start/sit lists",
  "market": {"player_id": "<id from data.lead_candidates, or null>", "headline": "...", "take": "..."},
  "hits": [{"fact": "...", "source_name": "...", "source_url": "https://...", "view": "Our view: ..."}],
  "checks": ["..."]
}"""

FLEX_RANKS = {'QB': 24, 'RB': 40, 'WR': 50, 'TE': 18}
INJ = ('Questionable', 'Doubtful', 'Out')


def gather(out):
    os.makedirs(out, exist_ok=True)
    P = players_db()
    state = get(f'{SLEEPER}/state/nfl') or {}
    week, season = int(state.get('week') or 0), state.get('season')
    D = {'built': dt.datetime.now(CT).isoformat(timespec='minutes'), 'season': season, 'season_type': state.get('season_type'), 'week': week}
    info = lambda pid: {'id': pid, 'name': P.get(pid, {}).get('full_name') or pid, 'pos': P.get(pid, {}).get('position'), 'team': P.get(pid, {}).get('team') or 'FA'}

    TV = json.load(open(os.path.join(ROOT, 'data/trade-values.json')))['superflex']['values']
    val = lambda pid: (TV.get(pid) or {}).get('value')

    # Season averages (half PPR) and this week's projections.
    qs = '&'.join(f'position%5B%5D={p}' for p in FLEX_RANKS)
    st = get(f'https://api.sleeper.app/stats/nfl/{season}?season_type=regular&{qs}') or []
    pj = get(f'https://api.sleeper.app/projections/nfl/{season}/{week}?season_type=regular&{qs}') or []
    avg = {}
    for r in st:
        s = r.get('stats') or {}
        gp = s.get('gp') or 0
        if gp >= 4 and s.get('pts_half_ppr') is not None:
            avg[r['player_id']] = (round(s['pts_half_ppr'] / gp, 1), int(gp))
    proj = {r['player_id']: {'pts': (r.get('stats') or {}).get('pts_half_ppr'), 'opp': r.get('opponent')} for r in pj}

    # Fantasy-relevant players: top N at each position by season average.
    relevant = set()
    for pos, top in FLEX_RANKS.items():
        ids = [pid for pid in avg if P.get(pid, {}).get('position') == pos]
        relevant |= set(sorted(ids, key=lambda pid: -avg[pid][0])[:top])

    # Injury report: relevant players, or valuable ones, with a designation updated in the last 5 days.
    cut = (time.time() - 5 * 86400) * 1000
    inj = []
    for pid, p in P.items():
        if p.get('injury_status') in INJ and (p.get('news_updated') or 0) >= cut and (pid in relevant or (val(pid) or 0) >= 3000):
            inj.append({**info(pid), 'status': p['injury_status'], 'body': p.get('injury_body_part'), 'avg': avg.get(pid, (None,))[0],
                        'value': val(pid), 'opp': (proj.get(pid) or {}).get('opp')})
    inj.sort(key=lambda r: (-(r['avg'] or 0), -(r['value'] or 0)))
    D['injuries'] = inj[:10]

    # Start/sit: projected well above or below their season average (healthy players only).
    rows = []
    for pid in relevant:
        p = P.get(pid, {})
        pr = proj.get(pid) or {}
        if p.get('injury_status') in INJ or pr.get('pts') is None or avg[pid][0] < 6:
            continue
        diff = pr['pts'] - avg[pid][0]
        rows.append({**info(pid), 'proj': round(pr['pts'], 1), 'avg': avg[pid][0], 'diff': round(diff, 1), 'pct': round(100 * diff / avg[pid][0]), 'opp': pr.get('opp')})
    D['start'] = sorted([r for r in rows if r['pct'] >= 15], key=lambda r: -r['diff'])[:5]
    D['sit'] = sorted([r for r in rows if r['pct'] <= -15], key=lambda r: r['diff'])[:5]

    # Trade market since Tuesday.
    mt = json.load(open(os.path.join(ROOT, 'data/market-trades.json')))['trades']
    now = time.time() * 1000
    D['lead_candidates'] = lead_candidates(mt, val, lambda pid: {**info(pid), 'age': P.get(pid, {}).get('age')}, now, hours=60)[:4]
    since = [t for t in mt if t[0] >= now - 3 * 86400e3]
    c = Counter(i for t in since for s in (t[5], t[6]) for i in s if not i.startswith('P'))
    D['most_traded'] = [{**info(i), 'trades': k} for i, k in c.most_common(5)]
    D['trades_3d'] = len(since)
    json.dump(D, open(os.path.join(out, 'data.json'), 'w'), indent=1)
    print(f"data.json written: week {week}, {len(D['injuries'])} injuries, {len(D['start'])} start / {len(D['sit'])} sit, {len(since)} trades in 3 days")
    print(TAKES)


def render(out, logo_src):
    D = json.load(open(os.path.join(out, 'data.json')))
    T = json.load(open(os.path.join(out, 'takes.json')))
    day = dt.datetime.fromisoformat(D['built']).strftime('%A, %B %-d').upper()
    rows = [para(words(T['intro']), 17)]

    rows.append(h2('Injury report', 'Who to worry about before kickoff'))
    rows.append(small('Fantasy-relevant players with a new injury designation this week, from Sleeper. Season averages are half-PPR points per game.'))
    rows.append(table(['Player', 'Status', 'Injury', 'Avg'],
                      [[name(r), e(r['status']), e(r.get('body') or ''), f"{r['avg']:.1f}" if r.get('avg') else '–'] for r in D['injuries'][:8]], right=(3,)))
    for pid, t in (T.get('injuries') or {}).items():
        r = next((x for x in D['injuries'] if x['id'] == pid), None)
        if r:
            rows.append(para(f"<b>{e(r['name'])}</b>: {words(t)}"))

    rows.append(h2(f"Week {D['week']} start/sit", 'Projected well above or below their usual'))
    rows.append(small("This week's half-PPR projection against each player's season average. Healthy players only."))
    fmt = lambda r: [name(r), e(r.get('opp') or ''), f"{r['proj']:.1f}", f"{r['avg']:.1f}", f"{r['pct']:+d}%".replace('-', '−')]
    if D['start']:
        rows.append(para(f'<b style="font:700 19px {COND};color:{G}">Start with confidence</b>'))
        rows.append(table(['Player', 'Opp', 'Proj', 'Avg', 'vs. avg'], [fmt(r) for r in D['start']], right=(2, 3, 4)))
    if D['sit']:
        rows.append(para(f'<b style="font:700 19px {COND};color:{G}">Lower your expectations</b>'))
        rows.append(table(['Player', 'Opp', 'Proj', 'Avg', 'vs. avg'], [fmt(r) for r in D['sit']], right=(2, 3, 4)))
    if T.get('startsit'):
        rows.append(take("What we'd do", T['startsit']))

    m = T.get('market') or {}
    lead = next((c for c in D['lead_candidates'] if c['id'] == m.get('player_id')), None)
    rows.append(h2('Trade market', m.get('headline') or 'What managers are trading since Tuesday'))
    if lead:
        st = [(str(lead['trades_60h']), 'trades in the last 60 hours')]
        if lead['lift'] >= 2:
            st.append((f"{lead['lift']:g}×", 'his usual trade volume'))
        if lead['median_swap']:
            st.append((f"{lead['swap_vs_value']:+d}%".replace('-', '−'), f"straight-swap price vs. his {n(lead['value'])} value"))
        rows.append(stats(st))
        if m.get('take'):
            rows.append(take("What we'd do", m['take']))
    mtop = D['most_traded'][0]['trades'] if D['most_traded'] else 1
    rows.append(small(f"Most traded in the last three days, out of {n(D['trades_3d'])} dynasty trades:"))
    rows.append(table(None, [[name(r), f'<div style="width:150px"><div style="height:8px;width:{round(100 * r["trades"] / mtop)}%;background:{GOLD};border-radius:4px"></div></div>', r['trades']] for r in D['most_traded']], right=(2,)))

    if T.get('hits'):
        rows.append(h2('Quick hits', 'The news, and what it means'))
        for h in T['hits']:
            src = f' <a href="{e(h["source_url"])}" style="color:{G}">{e(h["source_name"])}</a>' if h.get('source_url') else ''
            rows.append(para(f"<b>{words(h['fact'], yellow=False)}</b>{src}<br>{words(h['view'])}"))

    rows.append(f'<tr><td align="center" style="border-top:2px solid {G};padding:22px 0 18px"><div style="font:700 24px {COND};color:{G}">Set your lineup with your league\'s scoring</div>'
                f'<div style="font:16px/1.5 {SANS};color:{INK};padding:6px 0 12px">Chase Rings builds your best lineup, close calls and weather alerts for your actual roster.</div>'
                f'<a href="https://chaserings.com" style="display:inline-block;background:{G};color:#f6f8f6;text-decoration:none;font:700 18px {COND};padding:12px 22px;border-radius:6px">Open Chase Rings</a></td></tr>')
    checks = ''.join(f'<li>{e(c)}</li>' for c in T.get('checks', []))
    review = (f'<div style="max-width:640px;margin:0 auto;padding:14px 16px 6px;font:14px/1.5 {SANS};color:{INK}"><b style="font:700 18px {COND}">Draft for review: {e(day.title())} · Week {D["week"]}</b><br>'
              f'Written by the drafting agent from Chase Rings data. <span style="background:{YELLOW}">Yellow</span> is your voice to edit; <span style="background:{BLUE}">blue</span> needs checking.'
              + (f'<ul style="margin:6px 0">{checks}</ul>' if checks else '') + '</div>')
    foot = (f'<p style="margin:0 0 8px"><b style="color:#f6f8f6">Always contend.</b></p>'
            f'<p style="margin:0 0 8px">Injuries, projections and season stats: Sleeper. Trade data: dynasty trades from public Sleeper leagues.</p>'
            f'<p style="margin:0 0 8px">You\'re getting this because you signed up at chaserings.com. <a href="{{{{{{RESEND_UNSUBSCRIBE_URL}}}}}}" style="color:{GOLDL}">Unsubscribe</a> · <a href="https://chaserings.com/email-settings" style="color:{GOLDL}">Email settings</a></p>'
            f'<p style="margin:0">Bexar Designs LLC · 304 Fox Hall Lane, San Antonio, TX 78213</p>')
    return (f'<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Chase Rings · Week {D["week"]} Thursday</title></head>'
            f'<body style="margin:0;background:#e6efe9">{review}'
            f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e6efe9"><tr><td align="center" style="padding:8px 8px 32px">'
            f'<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;background:#ffffff;border-radius:6px">'
            f'<tr><td align="center" style="background:{G};padding:26px 20px 20px;border-radius:6px 6px 0 0"><img src="{logo_src}" width="240" alt="Chase Rings. Always contend." style="display:block;width:240px;height:auto">'
            f'<div style="font:600 15px {COND};color:{GOLDL};padding-top:8px">{e(day)} · WEEK {D["week"]}</div></td></tr>'
            f'<tr><td style="padding:10px 28px 6px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">{"".join(rows)}</table></td></tr>'
            f'<tr><td align="center" style="background:{G};color:#cfdcd5;font:13px/1.5 {SANS};padding:20px 28px;border-radius:0 0 6px 6px">{foot}</td></tr>'
            f'</table></td></tr></table></body></html>')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('cmd', choices=['gather', 'render'])
    ap.add_argument('--out', default='/tmp/nlt')
    a = ap.parse_args()
    if a.cmd == 'gather':
        gather(a.out)
    else:
        open(os.path.join(a.out, 'email.html'), 'w').write(render(a.out, 'cid:att0'))
        open(os.path.join(a.out, 'review.html'), 'w').write(render(a.out, 'file://' + os.path.join(ROOT, 'scripts/newsletter/logo.png')))
        print('email.html and review.html written to', a.out)


if __name__ == '__main__':
    main()
