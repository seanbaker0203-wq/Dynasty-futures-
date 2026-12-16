#!/usr/bin/env python3
"""Render one breaking alert email from events.json plus the agent's takes.json.

  python3 scripts/alerts/render.py --out /tmp/alerts --event 0

takes.json: {"<event index>": {"headline": "...", "what_happened": "facts in our own words, [[check: ...]] if unsourced",
             "source_name": "...", "source_url": "https://...", "take": "What we'd do, 2-3 sentences in Sean's voice"}}
Writes email-<i>.html (logo as cid:att0) and review-<i>.html.
"""
import argparse, datetime as dt, json, os, sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'newsletter'))
from tuesday import (ROOT, CT, G, GOLD, GOLDL, INK, MUTED, COND, SANS, YELLOW, BLUE, e, n, words, h2, para, small, table, stats, take)  # noqa: E402

KIND = {'team_change': 'Changes teams', 'signed': 'Signs', 'released': 'Released', 'long_injury': 'Injury', 'out': 'Ruled out'}


def render(ev, tk, logo):
    when = dt.datetime.now(CT).strftime('%A, %B %-d · %-I:%M %p CT').upper()
    rows = [h2('Breaking · ' + KIND.get(ev['kind'], 'News'), tk['headline']).replace('border-top:2px solid', 'border-top:0 solid', 1)]
    src = f' <a href="{e(tk["source_url"])}" style="color:{G}">{e(tk["source_name"])}</a>' if tk.get('source_url') else ''
    rows.append(para(words(tk['what_happened'], yellow=False) + src))
    rows.append(para(f'<b style="font:700 19px {COND};color:{G}">Where he stood before the news</b>'))
    rows.append(stats([(f"#{ev['rank']}", 'overall in our Superflex trade values'),
                       (f"{ev['pos']}{ev['pos_rank']}" if ev.get('pos_rank') else ev['pos'], f"at his position · value {n(ev['value'])}"),
                       (str(ev['trades_7d']), 'dynasty trades in the last seven days')]))
    def depth_table(title, rowsd):
        if rowsd:
            rows.append(small(title))
            rows.append(table(['Depth', 'Player', 'Value'], [[f"{d['depth']}", e(d['name']) + (f" · {e(d['injury'])}" if d.get('injury') else ''), n(d['value']) if d.get('value') else '–'] for d in rowsd], right=(2,)))
    if ev['kind'] in ('team_change', 'signed'):
        depth_table(f"{ev['pos']}s already on {ev['to_team']} (Sleeper depth chart):", ev['new_depth'])
    if ev['kind'] in ('team_change', 'released', 'long_injury', 'out'):
        depth_table(f"Who's next at {ev['pos']} for {ev['from_team']}:", ev['old_depth'])
    rows.append(take("What we'd do", tk['take']))
    rows.append(f'<tr><td align="center" style="border-top:2px solid {G};padding:20px 0 16px"><a href="https://chaserings.com" style="display:inline-block;background:{G};color:#f6f8f6;text-decoration:none;font:700 18px {COND};padding:12px 22px;border-radius:6px">See what it means for your team</a></td></tr>')
    review = (f'<div style="max-width:640px;margin:0 auto;padding:14px 16px 6px;font:14px/1.5 {SANS};color:{INK}"><b style="font:700 18px {COND}">Breaking alert for review</b><br>'
              f'<span style="background:{YELLOW}">Yellow</span> is your voice to edit; <span style="background:{BLUE}">blue</span> needs checking. Market numbers are from before the news ({e(ev["values_asof"])}).</div>')
    return (f'<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{e(tk["headline"])}</title></head>'
            f'<body style="margin:0;background:#e6efe9">{review}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e6efe9"><tr><td align="center" style="padding:8px 8px 32px">'
            f'<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;background:#ffffff;border-radius:6px">'
            f'<tr><td align="center" style="background:{G};padding:18px 20px 14px;border-radius:6px 6px 0 0"><img src="{logo}" width="150" alt="Chase Rings" style="display:block;width:150px;height:auto">'
            f'<div style="font:600 14px {COND};color:{GOLDL};padding-top:6px">{e(when)}</div></td></tr>'
            f'<tr><td style="padding:6px 28px 6px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">{"".join(rows)}</table></td></tr>'
            f'<tr><td align="center" style="background:{G};color:#cfdcd5;font:13px/1.5 {SANS};padding:16px 28px;border-radius:0 0 6px 6px">'
            f'<p style="margin:0 0 8px"><b style="color:#f6f8f6">Always contend.</b> Trade data: dynasty trades from public Sleeper leagues. Depth charts and status: Sleeper.</p>'
            f'<p style="margin:0 0 8px">You\'re getting this because you turned on breaking alerts at chaserings.com. <a href="https://chaserings.com/email-settings" style="color:{GOLDL}">Email settings</a></p>'
            f'<p style="margin:0">Bexar Designs LLC · 304 Fox Hall Lane, San Antonio, TX 78213</p></td></tr></table></td></tr></table></body></html>')


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default='/tmp/alerts')
    ap.add_argument('--event', type=int, required=True)
    a = ap.parse_args()
    ev = json.load(open(os.path.join(a.out, 'events.json')))[a.event]
    tk = json.load(open(os.path.join(a.out, 'takes.json')))[str(a.event)]
    open(os.path.join(a.out, f'email-{a.event}.html'), 'w').write(render(ev, tk, 'cid:att0'))
    open(os.path.join(a.out, f'review-{a.event}.html'), 'w').write(render(ev, tk, 'file://' + os.path.join(ROOT, 'scripts/newsletter/logo.png')))
    print(f'email-{a.event}.html written')
