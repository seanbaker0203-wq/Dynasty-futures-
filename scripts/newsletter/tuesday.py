#!/usr/bin/env python3
"""Tuesday newsletter: gather the numbers, then render the email.

  python3 scripts/newsletter/tuesday.py gather --out /tmp/nl [--server http://localhost:3456]
  python3 scripts/newsletter/tuesday.py render --out /tmp/nl

gather writes /tmp/nl/data.json: every number the email shows, from
  - data/market-trades.json and data/trade-values.json (our own Sleeper trade data, refreshed daily by GitHub Actions)
  - public Sleeper leagues' waiver claims for the last completed week (FAAB bids)
  - Sleeper's trending adds (last 48 hours)
  - the Chase Rings server's playoff grades (fantasy-playoff weeks only; optional)
The drafting agent then writes /tmp/nl/takes.json (intro, opinions, news with sources; see TAKES below) and runs
render, which writes email.html (for the Gmail draft, logo as cid:att0) and review.html (logo as a local file).

Numbers come only from gather. The agent writes words, never figures that aren't in data.json.
"""
import argparse, datetime as dt, gzip, html, json, os, random, statistics, subprocess, sys, time, urllib.request
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SLEEPER = 'https://api.sleeper.app/v1'
CT = dt.timezone(dt.timedelta(hours=-6))

TAKES = """takes.json shape (yellow = Sean's voice; wrap anything unverified in [[check: ...]] to show it blue):
{
  "intro": "2-4 sentences, first person, signed '— Sean'",
  "lead": {"player_id": "<id from data.lead_candidates>", "kicker": "The market reacts",
           "headline": "...", "context": "1-2 sentences of news context, with [[check: ...]] where unsourced",
           "take": "What we'd do: 2-4 sentences"},
  "bids": {"<player_id from data.trending>": "bid range + one-line reason", "...": "..."},
  "trade": {"index": 0, "headline": "...", "verdict": "2-3 sentences"},
  "hits": [{"fact": "plain-text fact", "source_name": "...", "source_url": "https://...", "view": "Our view: ..."}],
  "checks": ["anything Sean must confirm before sending"]
}"""


def get(url, tries=3):
    for i in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=30) as r:
                return json.load(r)
        except Exception:
            time.sleep(1 + i)
    return None


def players_db(cache='/tmp/sleeper_players.json'):
    if not os.path.exists(cache) or time.time() - os.path.getmtime(cache) > 12 * 3600:
        urllib.request.urlretrieve(f'{SLEEPER}/players/nfl', cache)
    return json.load(open(cache))


def git_file_at(path, days_ago):
    """A data file as committed on or before `days_ago` days ago (the market workflow commits daily)."""
    before = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=days_ago)).strftime('%Y-%m-%dT23:59:59Z')
    sha = subprocess.run(['git', '-C', ROOT, 'log', '-1', f'--before={before}', '--format=%H', '--', path],
                         capture_output=True, text=True).stdout.strip()
    if not sha:
        return None
    out = subprocess.run(['git', '-C', ROOT, 'show', f'{sha}:{path}'], capture_output=True, text=True).stdout
    return json.loads(out) if out else None


def lead_candidates(trades, val, info, ms_now, hours=60):
    """Players traded far more than usual in the last `hours`, and what they fetched in straight 1-for-1 swaps."""
    recent = [t for t in trades if t[0] >= ms_now - hours * 3600e3]
    base = [t for t in trades if ms_now - 32 * 86400e3 <= t[0] < ms_now - 4 * 86400e3]
    rc = Counter(i for t in recent for s in (t[5], t[6]) for i in s if not i.startswith('P'))
    bc = Counter(i for t in base for s in (t[5], t[6]) for i in s if not i.startswith('P'))
    cands = []
    for pid, n in rc.items():
        if n < 10:
            continue
        expected = bc[pid] / 28 * (hours / 24) + 0.5
        swaps = []
        for t in recent:
            for mine, other in ((t[5], t[6]), (t[6], t[5])):
                if mine == [pid] and len(other) == 1 and not other[0].startswith('P') and t[1] == 1 and val(other[0]):
                    swaps.append({**info(other[0]), 'value': val(other[0])})
        med = statistics.median(s['value'] for s in swaps) if len(swaps) >= 4 else None
        cands.append({**info(pid), 'trades_60h': n, 'hours': hours, 'usual_60h': round(expected - 0.5, 1), 'lift': round(n / expected, 1),
                      'value': val(pid), 'swaps': swaps, 'median_swap': med,
                      'swap_vs_value': round((med / val(pid) - 1) * 100) if med and val(pid) else None})
    cands.sort(key=lambda x: -x['lift'])
    return cands


def gather(out, server=None, sample=500):
    os.makedirs(out, exist_ok=True)
    P = players_db()

    def info(pid):
        p = P.get(pid, {})
        return {'id': pid, 'name': p.get('full_name') or pid, 'pos': p.get('position'), 'team': p.get('team') or 'FA',
                'age': p.get('age'), 'injury': p.get('injury_status')}

    state = get(f'{SLEEPER}/state/nfl') or {}
    week = int(state.get('week') or 0)          # the week about to be played
    done = week - 1                             # last completed week: its waiver claims have run
    now = dt.datetime.now(CT)
    D = {'built': now.isoformat(timespec='minutes'), 'season': state.get('season'), 'season_type': state.get('season_type'),
         'week': week, 'completed_week': done}

    # --- Our trade data ---
    mt = json.load(open(os.path.join(ROOT, 'data/market-trades.json')))
    trades = mt['trades']  # [ms, superflex, teams, ppr, te_premium, sideA, sideB]
    TV = json.load(open(os.path.join(ROOT, 'data/trade-values.json')))
    old = git_file_at('data/trade-values.json', 7)
    sfv = TV['superflex']['values']
    val = lambda pid: (sfv.get(pid) or {}).get('value')
    ms_now = time.time() * 1000
    last7 = [t for t in trades if t[0] >= ms_now - 7 * 86400e3]
    D['trades'] = {'window_days': mt.get('days'), 'total': len(trades), 'last7': len(last7), 'asof': TV['superflex']['asof']}

    c = Counter(i for t in last7 for side in (t[5], t[6]) for i in side if not i.startswith('P'))
    D['most_traded'] = [{**info(i), 'trades': n} for i, n in c.most_common(5)]

    # Movers: 7-day change, scale-adjusted (the fit's scale can shift day to day), Superflex, liquid players only.
    movers = {'climbing': [], 'sliding': [], 'from': None}
    if old:
        a, b = sfv, old['superflex']['values']
        common = [k for k in a if k in b and not k.startswith('P') and a[k]['trades'] >= 300 and b[k]['trades'] >= 300]
        ratio = statistics.median(a[k]['value'] / b[k]['value'] for k in common)
        ra = {k: r for r, k in enumerate(sorted(common, key=lambda k: -a[k]['value']), 1)}
        rb = {k: r for r, k in enumerate(sorted(common, key=lambda k: -b[k]['value']), 1)}
        rows = sorted((a[k]['value'] / (b[k]['value'] * ratio) - 1, k) for k in common if ra[k] <= 150 or rb[k] <= 150)
        fmt = lambda ch, k: {**info(k), 'change': round(ch * 100, 1), 'rank_from': rb[k], 'rank_to': ra[k]}
        movers = {'climbing': [fmt(ch, k) for ch, k in rows[::-1][:5]], 'sliding': [fmt(ch, k) for ch, k in rows[:5]],
                  'from': old['superflex']['asof'], 'to': TV['superflex']['asof']}
    D['movers'] = movers

    cands = lead_candidates(trades, val, info, ms_now)
    D['lead_candidates'] = cands[:4]

    # Trade of the day candidates: big 2+ for 2+ deals in the last 48 hours.
    def side(s):
        items = []
        for i in s:
            if i.startswith('P'):
                y, r = i[1:].split('-')
                items.append({'id': i, 'name': f'{y} round {r} pick', 'value': val(i)})
            else:
                items.append({**info(i), 'value': val(i)})
        return items
    tod = []
    leads = {x['id'] for x in cands[:4]}
    hot = leads | {x['id'] for x in D['most_traded']}
    for t in trades:
        if t[0] < ms_now - 48 * 3600e3 or t[1] != 1 or len(t[5]) < 2 or len(t[6]) < 2:
            continue
        A, B = side(t[5]), side(t[6])
        if any(x['value'] is None for x in A + B):
            continue
        sa, sb = sum(x['value'] for x in A), sum(x['value'] for x in B)
        if min(sa, sb) < 6000:
            continue
        tod.append({'when': dt.datetime.fromtimestamp(t[0] / 1000, CT).strftime('%A night' if dt.datetime.fromtimestamp(t[0] / 1000, CT).hour >= 17 else '%A'),
                    'teams': t[2], 'a': A, 'b': B, 'sum_a': sa, 'sum_b': sb,
                    'involves_lead': sorted({x['id'] for x in A + B} & leads), 'involves_hot': any(x['id'] in hot for x in A + B), 'size': sa + sb})
    tod.sort(key=lambda x: (not x['involves_hot'], -x['size']))
    by_lead = [t for t in tod if t['involves_lead']][:4]
    D['trade_candidates'] = by_lead + [t for t in tod if t not in by_lead][:4]

    # FAAB: winning claims in the last completed week across sampled public dynasty leagues.
    L = [json.loads(l) for l in gzip.open(os.path.join(ROOT, 'data/market-seed/seed_leagues.ndjson.gz'))]
    L = [l for l in L if str(l.get('season')) == str(D['season'])]
    random.seed(int(D['week'] or 0))
    S = random.sample(L, min(sample, len(L)))

    def league(l):
        lg = get(f"{SLEEPER}/league/{l['league_id']}")
        if not lg:
            return None
        s = lg.get('settings', {})
        if s.get('waiver_type') != 2 or not s.get('waiver_budget'):
            return {'faab': False}
        return {'faab': True, 'budget': s['waiver_budget'], 'tx': get(f"{SLEEPER}/league/{l['league_id']}/transactions/{done}") or []}

    with ThreadPoolExecutor(6) as ex:
        R = [r for r in ex.map(league, S) if r]
    bids = defaultdict(list)
    for r in R:
        if not r['faab']:
            continue
        for t in r['tx']:
            if t.get('type') == 'waiver' and t.get('status') == 'complete' and t.get('adds'):
                bid = (t.get('settings') or {}).get('waiver_bid')
                if bid is not None:
                    for pid in t['adds']:
                        bids[pid].append(100 * bid / r['budget'])
    allb = [x for v in bids.values() for x in v]
    paid = sorted(x for x in allb if x > 0)
    q = lambda a, p: a[min(len(a) - 1, int(len(a) * p))] if a else None
    pos_p90 = {}
    for pos in ('QB', 'RB', 'WR', 'TE'):
        pv = sorted(x for pid, v in bids.items() if P.get(pid, {}).get('position') == pos for x in v if x > 0)
        pos_p90[pos] = round(q(pv, .9), 1) if pv else None
    def claim_row(pid):
        v = bids.get(pid, [])
        pv = [x for x in v if x > 0]
        return {**info(pid), 'claims': len(v), 'paid_share': round(100 * len(pv) / len(v)) if v else None,
                'median_paid': round(statistics.median(pv), 1) if pv else None, 'top_bid': round(max(v)) if v else None}
    D['faab'] = {'leagues': sum(1 for r in R if r['faab']), 'claims': len(allb),
                 'free_share': round(100 * (1 - len(paid) / len(allb))) if allb else None,
                 'median_paid': round(statistics.median(paid), 1) if paid else None, 'p90_paid': round(q(paid, .9)) if paid else None,
                 'p90_by_pos': pos_p90,
                 'top_claimed': [claim_row(pid) for pid, _ in sorted(bids.items(), key=lambda kv: -len(kv[1]))[:4]]}

    # Trending adds (all Sleeper leagues, 48 hours).
    tr = get(f'{SLEEPER}/players/nfl/trending/add?lookback_hours=48&limit=8') or []
    D['trending'] = [{**info(r['player_id']), 'adds': r['count'], 'last_week': claim_row(r['player_id'])} for r in tr
                     if P.get(r['player_id'], {}).get('position') in ('QB', 'RB', 'WR', 'TE')][:5]

    # Playoff schedules (fantasy playoffs, weeks 15-17), from the Chase Rings server.
    D['playoffs'] = None
    if server and 14 <= week <= 17:
        try:
            req = urllib.request.Request(f'{server}/api/playoffs', data=json.dumps(
                {'platform': 'sleeper', 'league_id': '1312102028750622720', 'franchise_id': '2'}).encode(),
                headers={'content-type': 'application/json'})
            pr = json.load(urllib.request.urlopen(req, timeout=180))
            rows = {}
            for pos in ('QB', 'RB', 'WR', 'TE'):
                s = pr['schedules'].get(pos, [])
                pct = lambda g: round((g - 1) * 100)
                rows[pos] = {'easiest': [{'team': r['team'], 'pct': pct(r['grade']), 'opp': r['opponents']} for r in s[:3]],
                             'toughest': {'team': s[-1]['team'], 'pct': pct(s[-1]['grade']), 'opp': s[-1]['opponents']} if s else None}
            D['playoffs'] = {'weeks': pr.get('weeks'), 'through_week': pr.get('through_week'), 'scoring': pr.get('scoring'), 'rows': rows}
        except Exception as e:
            print('playoffs skipped:', e, file=sys.stderr)

    json.dump(D, open(os.path.join(out, 'data.json'), 'w'), indent=1)
    print(f"data.json written: week {week}, {D['trades']['last7']} trades this week, {D['faab']['claims']} claims, "
          f"{len(D['lead_candidates'])} lead candidates, playoffs={'yes' if D['playoffs'] else 'no'}")
    print(TAKES)


# ---------------------------------------------------------------- render (email-safe: tables + inline styles)
G, GOLD, GOLDL, MUTED, LINE, INK = '#0f3d2e', '#a87a1c', '#d8ae55', '#5e6c65', '#dce3df', '#1c2622'
COND = "'Barlow Condensed',Arial,sans-serif"
SANS = "Barlow,Arial,sans-serif"
YELLOW, BLUE = '#fff1c2', '#dbeafe'
e = lambda s: html.escape(str(s), quote=True)
n = lambda x: f'{x:,.0f}' if isinstance(x, (int, float)) else e(x)


def words(text, yellow=True):
    """Escape, show [[check: ...]] blue, and (for Sean's voice) wrap the whole in yellow."""
    out, s = [], str(text)
    while '[[' in s and ']]' in s:
        a, rest = s.split('[[', 1)
        b, s = rest.split(']]', 1)
        out.append(e(a))
        out.append(f'<span style="background:{BLUE}">{e(b.replace("check:", "").strip())}</span>')
    out.append(e(s))
    body = ''.join(out)
    return f'<span style="background:{YELLOW}">{body}</span>' if yellow else body


def name(p):
    return f"{e(p['name'])} ({e(p.get('pos') or '')}, {e(p.get('team') or 'FA')})"


def h2(kicker, title):
    return (f'<tr><td style="border-top:2px solid {G};padding:22px 0 0">'
            f'<div style="font:600 15px {COND};color:{GOLD}">{e(kicker)}</div>'
            f'<div style="font:700 28px/1.1 {COND};color:{G};margin:2px 0 8px">{e(title)}</div></td></tr>')


def para(inner, size=16):
    return f'<tr><td style="font:{size}px/1.55 {SANS};color:{INK};padding:6px 0">{inner}</td></tr>'


def small(inner):
    return f'<tr><td style="font:13px/1.5 {SANS};color:{MUTED};padding:4px 0">{inner}</td></tr>'


def table(head, rows, right=()):
    al = lambda i: ' align="right"' if i in right else ''
    th = ''.join(f'<th{al(i) or " align=\"left\""} style="font-size:13px;color:{MUTED};border-bottom:1px solid {LINE};padding:6px 6px 6px 0">{h}</th>' for i, h in enumerate(head)) if head else ''
    tr = ''.join('<tr>' + ''.join(f'<td{al(i)} style="border-bottom:1px solid {LINE};padding:7px 6px 7px 0;vertical-align:top">{c}</td>' for i, c in enumerate(r)) + '</tr>' for r in rows)
    return f'<tr><td style="padding:6px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font:15px/1.4 {SANS};color:{INK}">{"<tr>" + th + "</tr>" if th else ""}{tr}</table></td></tr>'


def stats(items):
    cells = ''.join(f'<td width="33%" valign="top" style="border-left:3px solid {GOLD};padding:0 8px 0 10px"><div style="font:700 40px/1 {COND};color:{G}">{e(big)}</div><div style="font:13px/1.4 {SANS};color:{MUTED};padding-top:4px">{e(lbl)}</div></td>' for big, lbl in items)
    return f'<tr><td style="padding:10px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>{cells}</tr></table></td></tr>'


def take(label, text):
    return (f'<tr><td style="padding:8px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="background:#f6f8f6;border-radius:6px;padding:12px 14px">'
            f'<div style="font:700 17px {COND};color:{G}">{e(label)}</div><div style="font:16px/1.55 {SANS};color:{INK}">{words(text)}</div></td></tr></table></td></tr>')


def render(out, logo_src):
    D = json.load(open(os.path.join(out, 'data.json')))
    T = json.load(open(os.path.join(out, 'takes.json')))
    day = dt.datetime.fromisoformat(D['built']).strftime('%A, %B %-d').upper()
    rows = []
    rows.append(para(words(T['intro']), 17))

    # Lead story
    lead = next((c for c in D['lead_candidates'] if c['id'] == T['lead']['player_id']), None)
    if lead:
        rows.append(h2(T['lead'].get('kicker', 'The market reacts'), T['lead']['headline']))
        rows.append(para(words(T['lead']['context'], yellow=False) +
                         f" In the public Sleeper leagues we track, {e(lead['name'])} was traded <b>{lead['trades_60h']} times</b> in the last 60 hours"
                         + (f", against about {n(lead['usual_60h'])} in a normal stretch that long." if lead['lift'] >= 2 else '.')))
        st = [(str(lead['trades_60h']), 'trades in the last 60 hours')]
        if lead['median_swap']:
            st.append((n(lead['median_swap']), 'median value of what he fetched in straight 1-for-1 swaps'))
            st.append((f"{lead['swap_vs_value']:+d}%".replace('-', '−'), f"vs. his {n(lead['value'])} value in our trade data"))
        rows.append(stats(st))
        if lead['swaps']:
            seen = Counter(s['id'] for s in lead['swaps'])
            uniq = {s['id']: s for s in lead['swaps']}.values()
            rows.append(table([f"{e(lead['name'])} was traded for", 'Age', 'Our value'],
                              [[name(s) + (', ' + {2: 'twice', 3: 'three times'}.get(seen[s['id']], f"{seen[s['id']]} times") if seen[s['id']] > 1 else ''), e(s.get('age') or ''), n(s['value'])]
                               for s in sorted(uniq, key=lambda s: -s['value'])], right=(1, 2)))
        rows.append(take("What we'd do", T['lead']['take']))

    # Waivers
    F = D['faab']
    rows.append(h2('Waiver wire', 'What dynasty FAAB actually costs right now'))
    rows.append(para(f"We looked at every Week {D['completed_week']} waiver claim in <b>{F['leagues']} public dynasty leagues</b> with FAAB budgets: <b>{n(F['claims'])}</b> winning claims in all."))
    rows.append(stats([(f"{F['free_share']}%", 'of winning claims cost nothing'), (f"{F['median_paid']:g}%", 'median winning bid, when managers paid anything'), (f"{F['p90_paid']}%+", 'what the top 10% of paid bids cost')]))
    rows.append(para("Last week's most-claimed players, and what they went for:"))
    rows.append(table(['Player', 'Leagues', 'Paid anything', 'Median paid', 'Top bid'],
                      [[name(r), r['claims'], f"{r['paid_share']}%", f"{r['median_paid']:g}%" if r['median_paid'] is not None else '–', f"{r['top_bid']}%"] for r in F['top_claimed']], right=(1, 2, 3, 4)))
    top_pos = max((p for p in F['p90_by_pos'] if F['p90_by_pos'][p]), key=lambda p: F['p90_by_pos'][p], default=None)
    if top_pos:
        rows.append(small(f"Bids are a share of each league's budget. By position, {top_pos}s run highest: the top 10% of paid {top_pos} bids cost {round(F['p90_by_pos'][top_pos])}% or more."))
    rows.append(para(f'<b style="font:700 21px {COND};color:{G}">This week\'s hottest adds, and what we\'d bid</b>'))
    rows.append(small(f"Most added on Sleeper in the last 48 hours, all leagues. Week {D['week']} waivers run Wednesday morning in most leagues."))
    rows.append(table(['Player', 'Our bid guide'], [[name(t), words(T['bids'].get(t['id'], ''))] for t in D['trending'] if t['id'] in T['bids']]))

    # Movers
    M = D['movers']
    if M['climbing']:
        rows.append(h2('Trade market', "Who's climbing and sliding in real trades"))
        rows.append(para('The change in what Superflex managers paid over the last seven days, from our trade data. Ranks are among players traded at least 300 times.'))
        mv = lambda r: [name(r), f"{r['change']:+.1f}%".replace('-', '−'), f"#{r['rank_from']} → #{r['rank_to']}"]
        rows.append(para(f'<b style="font:700 19px {COND};color:{G}">Climbing</b>'))
        rows.append(table(None, [mv(r) for r in M['climbing']], right=(1, 2)))
        rows.append(para(f'<b style="font:700 19px {COND};color:{G}">Sliding</b>'))
        rows.append(table(None, [mv(r) for r in M['sliding']], right=(1, 2)))
        rows.append(small('Our values weigh the last 90 days of trades, so weekly moves look small. The direction is the signal.'))
    mtop = D['most_traded'][0]['trades'] if D['most_traded'] else 1
    rows.append(para(f'<b style="font:700 21px {COND};color:{G}">Most traded this week</b>'))
    rows.append(small(f"Out of {n(D['trades']['last7'])} dynasty trades in the last seven days."))
    rows.append(table(None, [[name(r), f'<div style="width:150px"><div style="height:8px;width:{round(100 * r["trades"] / mtop)}%;background:{GOLD};border-radius:4px"></div></div>', r['trades']] for r in D['most_traded']], right=(2,)))

    # Trade of the day
    tr = T.get('trade')
    if tr and tr.get('index') is not None and tr['index'] < len(D['trade_candidates']):
        c = D['trade_candidates'][tr['index']]
        lst = lambda s: ' and '.join(e(x['name']) for x in s) if len(s) <= 2 else ', '.join(e(x['name']) for x in s[:-1]) + ' and ' + e(s[-1]['name'])
        rows.append(h2('Trade of the day', tr['headline']))
        rows.append(para(f"A {c['teams']}-team Superflex league, {e(c['when'])}. One manager got <b>{lst(c['a'])}</b>. The other got <b>{lst(c['b'])}</b>."))
        tbl = [['Our trade values', n(c['sum_a']), n(c['sum_b'])]]
        if lead and lead.get('median_swap'):
            adj = lambda s: sum(lead['median_swap'] if x['id'] == lead['id'] else x['value'] for x in s)
            if any(x['id'] == lead['id'] for x in c['a'] + c['b']):
                tbl.append([f"With {e(lead['name'])} at this week's going rate", n(adj(c['a'])), n(adj(c['b']))])
        short = lambda side: ' + '.join(e(x['name'].split(' ')[-1] if x['id'][0] != 'P' else x['name']) for x in side) if len(side) <= 2 else ('Side with ' + e(max(side, key=lambda x: x['value'])['name']))
        rows.append(table(['', short(c['a']), short(c['b'])], tbl, right=(1, 2)))
        rows.append(take('Who won', tr['verdict']))

    # Playoffs
    PO = D.get('playoffs')
    if PO:
        w = PO['weeks']
        rows.append(h2('Playoff run', f"Easiest schedules for Weeks {w[0]}–{w[-1]}"))
        rows.append(para(f"Each team's playoff opponents, graded by the fantasy points they allow to the position ({e(PO['scoring']).upper()}, through Week {PO['through_week']}). +8% means opponents allow 8% more than average."))
        pc = lambda x: f"{x['team']} {x['pct']:+d}%".replace('-', '−')
        rows.append(table(['Pos', 'Easiest', 'Toughest'],
                          [[pos, pc(r['easiest'][0]) + f" ({', '.join(r['easiest'][0]['opp'])}) · " + ' · '.join(pc(x) for x in r['easiest'][1:]),
                            pc(r['toughest']) + f" ({', '.join(r['toughest']['opp'])})"] for pos, r in PO['rows'].items()]))

    # Quick hits
    if T.get('hits'):
        rows.append(h2('Quick hits', 'The news, and what it means'))
        for h in T['hits']:
            src = f' <a href="{e(h["source_url"])}" style="color:{G}">{e(h["source_name"])}</a>' if h.get('source_url') else ''
            rows.append(para(f"<b>{words(h['fact'], yellow=False)}</b>{src}<br>{words(h['view'])}"))

    rows.append(f'<tr><td align="center" style="border-top:2px solid {G};padding:22px 0 18px"><div style="font:700 24px {COND};color:{G}">See all of this for your own league</div>'
                f'<div style="font:16px/1.5 {SANS};color:{INK};padding:6px 0 12px">Your lineup, upgrades, FAAB guide and trade ideas, built from your actual roster.</div>'
                f'<a href="https://chaserings.com" style="display:inline-block;background:{G};color:#f6f8f6;text-decoration:none;font:700 18px {COND};padding:12px 22px;border-radius:6px">Open Chase Rings</a></td></tr>')
    checks = ''.join(f'<li>{e(c)}</li>' for c in T.get('checks', []))
    review = (f'<div style="max-width:640px;margin:0 auto;padding:14px 16px 6px;font:14px/1.5 {SANS};color:{INK}"><b style="font:700 18px {COND}">Draft for review: {e(day.title())} · Week {D["week"]}</b><br>'
              f'Written by the drafting agent from Chase Rings data. <span style="background:{YELLOW}">Yellow</span> is your voice to edit; <span style="background:{BLUE}">blue</span> needs checking.'
              + (f'<ul style="margin:6px 0">{checks}</ul>' if checks else '') + '</div>')
    foot = (f'<p style="margin:0 0 8px"><b style="color:#f6f8f6">Always contend.</b></p>'
            f'<p style="margin:0 0 8px">Trade data: {n(D["trades"]["total"])} dynasty trades from public Sleeper leagues in the last {D["trades"]["window_days"]} days. '
            f'FAAB: Week {D["completed_week"]} claims in {F["leagues"]} public dynasty leagues. Trending adds: Sleeper.'
            + (' Playoff grades: Chase Rings.' if PO else '') + '</p>'
            f'<p style="margin:0 0 8px">You\'re getting this because you signed up at chaserings.com. <a href="{{{{{{RESEND_UNSUBSCRIBE_URL}}}}}}" style="color:{GOLDL}">Unsubscribe</a> · <a href="https://chaserings.com/email-settings" style="color:{GOLDL}">Email settings</a></p>'
            f'<p style="margin:0">Bexar Designs LLC · 304 Fox Hall Lane, San Antonio, TX 78213</p>')
    page = (f'<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Chase Rings · Week {D["week"]} Tuesday</title></head>'
            f'<body style="margin:0;background:#e6efe9">{review}'
            f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e6efe9"><tr><td align="center" style="padding:8px 8px 32px">'
            f'<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;background:#ffffff;border-radius:6px">'
            f'<tr><td align="center" style="background:{G};padding:26px 20px 20px;border-radius:6px 6px 0 0"><img src="{logo_src}" width="240" alt="Chase Rings. Always contend." style="display:block;width:240px;height:auto">'
            f'<div style="font:600 15px {COND};color:{GOLDL};padding-top:8px">{e(day)} · WEEK {D["week"]}</div></td></tr>'
            f'<tr><td style="padding:10px 28px 6px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">{"".join(rows)}</table></td></tr>'
            f'<tr><td align="center" style="background:{G};color:#cfdcd5;font:13px/1.5 {SANS};padding:20px 28px;border-radius:0 0 6px 6px">{foot}</td></tr>'
            f'</table></td></tr></table></body></html>')
    return page


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('cmd', choices=['gather', 'render'])
    ap.add_argument('--out', default='/tmp/nl')
    ap.add_argument('--server')
    ap.add_argument('--sample', type=int, default=500)
    a = ap.parse_args()
    if a.cmd == 'gather':
        gather(a.out, a.server, a.sample)
    else:
        logo = os.path.join(ROOT, 'scripts/newsletter/logo.png')
        open(os.path.join(a.out, 'email.html'), 'w').write(render(a.out, 'cid:att0'))
        open(os.path.join(a.out, 'review.html'), 'w').write(render(a.out, 'file://' + logo))
        print('email.html and review.html written to', a.out)


if __name__ == '__main__':
    main()
