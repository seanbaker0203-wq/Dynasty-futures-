"""
Shared data and features for the rookie/prospect model. Used by prospects.py (the live model) and
rookie_backtest.py (the 10-draft walk-forward test), so both always use the same feature code.

Inputs
  data/college/            CollegeFootballData pulls (scripts/collect/cfbd.py)
  NFLV dir                 nflverse files: draft_picks.csv, stats_player_reg_<year>.csv (or reg_<year>.csv)
  combine.csv              nflverse combine (from PFR)
"""
import collections, csv, gzip, json, math, os

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
COL = os.path.join(ROOT, 'data', 'college')
POWER = {'SEC', 'Big Ten', 'B1G', 'Big 12', 'ACC', 'Pac-12'}
POSMAP = {'Quarterback': 'QB', 'Running Back': 'RB', 'Wide Receiver': 'WR', 'Tight End': 'TE'}
POSITIONS = ('QB', 'RB', 'WR', 'TE')
TOP = {'QB': 12, 'RB': 24, 'WR': 24, 'TE': 12}
BREAK = {'RB': 0.15, 'WR': 0.20, 'TE': 0.20, 'QB': None}
LOWER_BETTER = {'forty', 'cone', 'shuttle'}


def norm(n):
    n = (n or '').lower()
    for suf in (' jr.', ' jr', ' iii', ' ii', ' iv', ' sr.'):
        if n.endswith(suf): n = n[: -len(suf)]
    return ''.join(ch for ch in n if ch.isalnum())


def fnum(v):
    try:
        x = float(v)
        return None if math.isnan(x) else x
    except (TypeError, ValueError):
        return None


def load_json_gz(name):
    p = os.path.join(COL, f'{name}.json.gz')
    return json.load(gzip.open(p, 'rt')) if os.path.exists(p) else []


class College:
    """Per-season college production and recruiting, from CFBD (+ optional play-by-play target data)."""

    def __init__(self, targets_path=None):
        self.targets = {}
        tp = targets_path or os.environ.get('COLLEGE_TARGETS') or os.path.join(COL, 'targets.json.gz')
        if tp and os.path.exists(tp): self.targets = json.load(gzip.open(tp, 'rt'))
        man = json.load(open(os.path.join(COL, 'manifest.json')))
        self.first, self.last = man['first_year'], man['current_season']
        self.team = {}
        self.pl = collections.defaultdict(lambda: collections.defaultdict(dict))
        self.meta = {}
        self.usage = {}
        for y in range(self.first, self.last + 1):
            for r in load_json_gz(f'team_{y}'):
                self.team.setdefault((y, r['team']), {})[r['statName']] = float(r['statValue'] or 0)
            for cat in ('passing', 'rushing', 'receiving'):
                for r in load_json_gz(f'player_{cat}_{y}'):
                    pid = str(r['playerId'])
                    s = self.pl[pid][y]
                    s['team'], s['conf'] = r['team'], r['conference']
                    v = fnum(r['stat'])
                    if v is not None: s[f"{cat}_{r['statType']}"] = v
                    self.meta[pid] = {'name': r['player'], 'pos': r['position'], 'team': r['team']}
            for r in load_json_gz(f'usage_{y}'):
                self.usage[(str(r['id']), y)] = r.get('usage') or {}
        self.recruit, self.by_name = {}, {}
        for y in range(self.first - 5, self.last + 2):
            for r in load_json_gz(f'recruits_{y}'):
                rec = (r['year'], r.get('stars') or 0, r.get('rating') or 0)
                if r.get('athleteId'): self.recruit[str(r['athleteId'])] = rec
                self.by_name.setdefault((norm(r['name']), r.get('committedTo')), rec)
        self.by_name_team = {}
        for pid, yrs in self.pl.items():
            for y, st in yrs.items():
                self.by_name_team.setdefault((norm(self.meta[pid]['name']), st['team']), pid)
        self.drafts = {}
        for y in range(self.first + 1, self.last + 2):
            d = load_json_gz(f'draft_{y}')
            if d: self.drafts[y] = d

    def shares(self, pid, pos):
        out = {}
        for y, s in sorted(self.pl[pid].items()):
            t = self.team.get((y, s['team']))
            if not t: continue
            ry, rtd, rec = s.get('receiving_YDS', 0), s.get('receiving_TD', 0), s.get('receiving_REC', 0)
            uy, utd, car = s.get('rushing_YDS', 0), s.get('rushing_TD', 0), s.get('rushing_CAR', 0)
            tp, ttd = max(t.get('netPassingYards', 0), 1), max(t.get('passingTDs', 0), 1)
            tr, tscr = max(t.get('rushingYards', 0), 1), max(t.get('netPassingYards', 0) + t.get('rushingYards', 0), 1)
            tatt = max(t.get('passAttempts', 0), 1)
            games = max(t.get('games', 0), 1)
            if pos in ('WR', 'TE'): dom = (ry / tp + rtd / ttd) / 2
            elif pos == 'RB': dom = (uy + ry) / tscr
            else: dom = s.get('passing_YDS', 0) / tp
            u = self.usage.get((pid, y), {})
            out[y] = {'dom': dom, 'rec_ypa': ry / tatt, 'rec_share': rec / max(t.get('passCompletions', 0), 1),
                      'rush_share': uy / tr, 'ypa': s.get('passing_YPA', 0), 'att': s.get('passing_ATT', 0),
                      'conf': s['conf'], 'team': s['team'], 'scrim_pg': (ry + uy) / games, 'ypc': uy / max(car, 1),
                      'rush_td_share': utd / max(t.get('rushingTDs', 0), 1), 'usage': u.get('overall'),
                      'rec_ypg': ry / games, 'rec_td_share': rtd / ttd, 'rec_yd_share': ry / tp,
                      'pass_usage': u.get('pass')}
        return out

    def features(self, pid, pos, name=None, through=None):
        sh = self.shares(pid, pos)
        if through: sh = {y: v for y, v in sh.items() if y <= through}
        if not sh: return None
        years = sorted(sh)
        rec = self.recruit.get(pid) or self.by_name.get((norm(name or self.meta.get(pid, {}).get('name', '')), sh[years[0]]['team']))
        start = rec[0] if rec and rec[0] <= years[0] else years[0]
        age = lambda y: 18.5 + (y - start)
        brk_year = None
        if pos == 'QB':
            qual = [y for y in years if sh[y]['att'] >= 150]
            brk = age(qual[0]) if qual else age(years[-1]) + 1.5
            brk_year = qual[0] if qual else None
            q = [sh[y] for y in years if sh[y]['att'] >= 150]
            qb_ypa, qb_att = (q[-1]['ypa'] if q else 6.5), sh[years[-1]]['att']
        else:
            hit = [y for y in years if sh[y]['dom'] >= BREAK[pos]]
            brk = age(hit[0]) if hit else age(years[-1]) + 1.5
            brk_year = hit[0] if hit else None
            qb_ypa, qb_att = 0, 0
        last = sh[years[-1]]
        best = max(sh.values(), key=lambda v: v['dom'])
        tg = {int(y): v for y, v in self.targets.get(pid, {}).items() if int(y) <= years[-1] and int(y) >= years[0] - 1}
        tlast = tg.get(years[-1]) or {}
        tq = [v for v in tg.values() if v['targets'] >= 20]
        tbrk = [y for y in sorted(tg) if tg[y]['tgt_share'] >= 0.20 and tg[y]['targets'] >= 30]
        tfeat = {'has_targets': 1.0 if tg else 0.0,
                 'final_tgt_share': tlast.get('tgt_share', 0.0), 'best_tgt_share': max([v['tgt_share'] for v in tg.values()] or [0.0]),
                 'final_ypt': tlast.get('ypt', 0.0) if tlast.get('targets', 0) >= 20 else 7.0,
                 'best_ypt': max([v['ypt'] for v in tq] or [7.0]),
                 'final_catch': tlast.get('catch', 0.0) if tlast.get('targets', 0) >= 20 else 0.6,
                 'final_rz_share': tlast.get('rz_share', 0.0), 'best_rz_share': max([v['rz_share'] for v in tg.values()] or [0.0]),
                 'final_third_share': tlast.get('third_share', 0.0), 'career_targets': float(sum(v['targets'] for v in tg.values())),
                 'tgt_breakout_age_est': (18.5 + (tbrk[0] - start)) if tbrk else (18.5 + (years[-1] - start) + 1.5),
                 'tgt_breakout_year': tbrk[0] if tbrk else None}
        return {'dominator': best['dom'], 'breakout_age': brk, 'final_share': last['dom'],
                'yprr_proxy': qb_ypa if pos == 'QB' else last['rec_ypa'], 'final_att': qb_att,
                'rush_share': last['rush_share'], 'rec_share': last['rec_share'], 'ypc': last['ypc'],
                'scrim_pg': last['scrim_pg'], 'best_scrim_pg': max(v['scrim_pg'] for v in sh.values()),
                'rush_td_share': last['rush_td_share'],
                'usage': last['usage'] if last['usage'] is not None else -1, 'pass_usage': last['pass_usage'] if last['pass_usage'] is not None else -1,
                'stars': (rec[1] if rec else 0) or 0, 'rating': (rec[2] if rec else 0) or 0,
                'power': 1.0 if last['conf'] in POWER else 0.0, 'seasons': len(years), 'last_season': years[-1],
                'age_now': age(years[-1]), 'team': last['team'], 'conf': last['conf'], 'start': start,
                'early_declare': 1.0 if years[-1] - start <= 2 else 0.0,
                'breakout_year': brk_year, 'first_season': years[0],
                'best_rec_ypa': max(v['rec_ypa'] for v in sh.values()), 'rec_ypg': last['rec_ypg'],
                'best_rec_ypg': max(v['rec_ypg'] for v in sh.values()), 'rec_yd_share': last['rec_yd_share'],
                'best_rec_yd_share': max(v['rec_yd_share'] for v in sh.values()), 'rec_td_share': last['rec_td_share'],
                'years_productive': sum(1 for v in sh.values() if BREAK[pos] and v['dom'] >= BREAK[pos]), **tfeat}


class Combine:
    def __init__(self, path):
        self.by = {}
        self.dist = collections.defaultdict(lambda: collections.defaultdict(list))
        if not path or not os.path.exists(path): return
        for c in csv.DictReader(open(path)):
            if c['pos'] not in TOP: continue
            ht = c.get('ht') or ''
            h = int(ht.split('-')[0]) * 12 + int(ht.split('-')[1]) if '-' in ht else None
            m = {'forty': fnum(c['forty']), 'vertical': fnum(c['vertical']), 'broad': fnum(c['broad_jump']),
                 'cone': fnum(c['cone']), 'shuttle': fnum(c['shuttle']), 'ht': h, 'wt': fnum(c['wt'])}
            if m['forty'] and m['wt']: m['speed_score'] = m['wt'] * 200 / m['forty'] ** 4
            self.by[(norm(c['player_name']), int(c['season']), c['pos'])] = m
            for k, v in m.items():
                if v is not None: self.dist[c['pos']][k].append(v)
        self.stats = {p: {k: (sum(v) / len(v), (sum((x - sum(v) / len(v)) ** 2 for x in v) / len(v)) ** 0.5 or 1) for k, v in d.items() if len(v) >= 30} for p, d in self.dist.items()}

    def get(self, name, year, pos):
        return self.by.get((norm(name), year, pos))

    def athletic(self, pos, m):
        if not m: return None
        st = self.stats.get(pos, {})
        z = {}
        for k, v in m.items():
            if v is None or k not in st: continue
            mu, sd = st[k]
            z[k] = ((mu - v) if k in LOWER_BETTER else (v - mu)) / sd
        speed = z.get('speed_score', z.get('forty'))
        burst = [z[k] for k in ('vertical', 'broad') if k in z]
        agil = [z[k] for k in ('cone', 'shuttle') if k in z]
        parts = {'speed_z': speed, 'burst_z': sum(burst) / len(burst) if burst else None, 'agility_z': sum(agil) / len(agil) if agil else None}
        have = [v for v in parts.values() if v is not None]
        if not have: return None
        return {**parts, 'athletic_z': sum(have) / len(have), 'size_z': z.get('wt', 0.0), 'height_z': z.get('ht', 0.0), 'tests': m}


class NflOutcomes:
    """Half-PPR points per game by season from nflverse, and positional PPG ranks (8+ games)."""

    def __init__(self, nflv_dir, first=2005, last=2026):
        self.season = {}  # (gsis, year) -> (games, points, ppg)
        self.rank = {}  # (gsis, year) -> positional PPG rank
        self.last_season = None
        for y in range(first, last + 1):
            f = next((os.path.join(nflv_dir, n) for n in (f'stats_player_reg_{y}.csv', f'reg_{y}.csv') if os.path.exists(os.path.join(nflv_dir, n))), None)
            if not f: continue
            self.last_season = y
            groups = collections.defaultdict(list)
            for r in csv.DictReader(open(f)):
                gid, pos = r.get('player_id'), r.get('position')
                if not gid: continue
                g = int(fnum(r['games']) or 0)
                ppr = fnum(r.get('fantasy_points_ppr')) or 0
                pts = ppr - 0.5 * (fnum(r.get('receptions')) or 0)
                self.season[(gid, y)] = (g, pts, pts / g if g else 0)
                if pos in TOP and g >= 8: groups[pos].append((pts / g, gid))
            for pos, gl in groups.items():
                for i, (_, gid) in enumerate(sorted(gl, reverse=True)): self.rank[(gid, y)] = i + 1

    def outcome(self, gsis, draft_year, pos):
        if not gsis: return {'best_rank': None, 'hit2': 0, 'hit3': 0, 'pts3': 0.0, 'best_ppg': 0.0, 'seasons_seen': 0}
        yrs = [y for y in (draft_year, draft_year + 1, draft_year + 2) if self.last_season and y <= self.last_season]
        ranks = [self.rank.get((gsis, y)) for y in yrs]
        r2 = [r for r in ranks[:2] if r]
        r3 = [r for r in ranks if r]
        seas = [self.season.get((gsis, y), (0, 0, 0)) for y in yrs]
        return {'best_rank': min(r3) if r3 else None,
                'hit2': 1 if r2 and min(r2) <= TOP[pos] else 0,
                'hit3': 1 if r3 and min(r3) <= TOP[pos] else 0,
                'pts3': float(sum(s[1] for s in seas)),
                'best_ppg': float(max([s[2] for s in seas if s[0] >= 4] or [0])),
                'seasons_seen': len(yrs)}


def nfl_draft_index(nflv_dir):
    """(season, overall pick) -> nflverse draft row (gsis_id, age at draft)."""
    out = {}
    p = os.path.join(nflv_dir, 'draft_picks.csv')
    for r in csv.DictReader(open(p)):
        try: out[(int(r['season']), int(r['pick']))] = r
        except ValueError: pass
    return out


def birthdates(nflv_dir):
    """gsis id -> birth date (nflverse players file)."""
    import datetime
    out = {}
    p = os.path.join(nflv_dir, 'players.csv')
    if not os.path.exists(p): return out
    for r in csv.DictReader(open(p)):
        b = r.get('birth_date')
        if r.get('gsis_id') and b:
            try: out[r['gsis_id']] = datetime.date.fromisoformat(b[:10])
            except ValueError: pass
    return out


def age_on(birth, year, month=9, day=1):
    import datetime
    return (datetime.date(year, month, day) - birth).days / 365.25


def drafted_rows(college, combine, outcomes, nflv_dir, first_draft=2005):
    """Every QB/RB/WR/TE drafted since first_draft with college features (through his final college season),
    combine, true age at draft, and NFL outcomes."""
    idx = nfl_draft_index(nflv_dir)
    births = birthdates(nflv_dir)
    rows = []
    for y, picks in sorted(college.drafts.items()):
        if y < first_draft: continue
        for d in picks:
            pos = POSMAP.get(d['position'])
            if not pos: continue
            cid = str(d['collegeAthleteId'])
            if cid not in college.pl:  # older draft records use another id scheme: match on name + school
                cid = college.by_name_team.get((norm(d['name']), d.get('collegeTeam')), cid)
            f = college.features(cid, pos, d['name'], through=y - 1)
            if not f: continue
            nd = idx.get((y, int(d['overall'])), {})
            gsis = nd.get('gsis_id') or None
            last = lambda n: norm((n or '').replace(' Jr.', '').replace(' III', '').replace(' II', '').split(' ')[-1])
            if nd and nd.get('pfr_player_name') and last(nd['pfr_player_name']) != last(d['name']):
                gsis = None  # the two sources disagree on who was taken with this pick: don't guess
            m = combine.get(d['name'], y, pos)
            a = combine.athletic(pos, m)
            age = fnum(nd.get('age'))
            r = {**f, 'name': d['name'], 'pos': pos, 'year': y, 'pick': int(d['overall']), 'round': d['round'],
                 'weight': d.get('weight') or (m or {}).get('wt') or 0, 'height': d.get('height') or (m or {}).get('ht') or 0,
                 'college_id': cid, 'gsis_id': gsis, 'draft_age': age if age else f['age_now'] + 0.6,
                 'has_true_age': 1.0 if age else 0.0, 'tested': 1.0 if a else 0.0, 'ath': a,
                 'pre_draft_rank': d.get('preDraftRanking') or 0, 'pre_draft_grade': d.get('preDraftGrade') or 0,
                 'nfl_team': d.get('nflTeam')}
            for k in ('speed_z', 'burst_z', 'agility_z', 'athletic_z', 'size_z', 'height_z'): r[k] = (a or {}).get(k) or 0.0
            r['breakout_age_est'], r['draft_age_est'] = f['breakout_age'], f['age_now'] + 0.6  # what a college board can know
            b = births.get(gsis) if gsis else None
            r['birth_known'] = 1.0 if b else 0.0
            if b:
                r['draft_age'] = age_on(b, y)  # age on Sept 1 of his rookie season
                r['breakout_age'] = age_on(b, f['breakout_year']) if f['breakout_year'] else age_on(b, f['last_season']) + 1.5
                r['tgt_breakout_age'] = age_on(b, f['tgt_breakout_year']) if f['tgt_breakout_year'] else age_on(b, f['last_season']) + 1.5
            else:
                r['tgt_breakout_age'] = f['tgt_breakout_age_est']
            r.update(outcomes.outcome(gsis, y, pos))
            rows.append(r)
    return rows


# ---------- landing spot ----------
TEAM_FIX = {'GNB': 'GB', 'KAN': 'KC', 'NOR': 'NO', 'NWE': 'NE', 'SFO': 'SF', 'TAM': 'TB', 'LVR': 'LV', 'OAK': 'LV',
            'SDG': 'LAC', 'SD': 'LAC', 'STL': 'LA', 'LAR': 'LA', 'JAC': 'JAX'}


class Landing:
    """Opportunity waiting for a rookie on his NFL team.

    For draft year T and team X, from the season before (T-1):
      vacated_targets / vacated_carries  share of X's T-1 targets (carries) by players not on X in season T
                                          (departures are mostly free agency and cuts, known by the draft;
                                          a few later moves leak in, so this is "approximately draft day")
      team_pass_rate                      X's passing share of plays in T-1
      qb_epa                              X's passing EPA per dropback in T-1
      pos_ahead                           same-position players X drafted earlier in the same draft (rounds 1-4)
    """

    def __init__(self, nflv_dir, first=2005, last=2026):
        self.team_season = collections.defaultdict(lambda: {'targets': 0.0, 'carries': 0.0, 'att': 0.0, 'epa': 0.0})
        self.player_team = {}  # (gsis, year) -> team
        self.pt = collections.defaultdict(list)  # (team, year) -> [(gsis, targets, carries, pos)]
        for y in range(first, last + 1):
            f = next((os.path.join(nflv_dir, n) for n in (f'stats_player_reg_{y}.csv', f'reg_{y}.csv') if os.path.exists(os.path.join(nflv_dir, n))), None)
            if not f: continue
            for r in csv.DictReader(open(f)):
                gid, tm = r.get('player_id'), r.get('recent_team')
                if not gid or not tm: continue
                tgt, car, att = fnum(r.get('targets')) or 0, fnum(r.get('carries')) or 0, fnum(r.get('attempts')) or 0
                ts = self.team_season[(tm, y)]
                ts['targets'] += tgt; ts['carries'] += car; ts['att'] += att; ts['epa'] += fnum(r.get('passing_epa')) or 0
                if int(fnum(r.get('games')) or 0) > 0: self.player_team[(gid, y)] = tm
                self.pt[(tm, y)].append((gid, tgt, car, r.get('position')))

    def context(self, team, T, pos, pos_ahead):
        team = TEAM_FIX.get(team, team)
        prev = self.team_season.get((team, T - 1))
        if not prev or not prev['targets']:
            return {'vacated_targets': 0.3, 'vacated_carries': 0.3, 'team_pass_rate': 0.58, 'qb_epa': 0.0, 'pos_ahead': pos_ahead, 'landing_known': 0.0}
        gone_t = gone_c = 0.0
        for gid, tgt, car, p in self.pt[(team, T - 1)]:
            if self.player_team.get((gid, T)) != team:
                gone_t += tgt; gone_c += car
        plays = prev['att'] + prev['carries']
        return {'vacated_targets': gone_t / prev['targets'], 'vacated_carries': gone_c / max(prev['carries'], 1),
                'team_pass_rate': prev['att'] / max(plays, 1), 'qb_epa': prev['epa'] / max(prev['att'], 1),
                'pos_ahead': pos_ahead, 'landing_known': 1.0}


def add_landing(rows, landing, nflv_dir):
    idx = nfl_draft_index(nflv_dir)
    for r in rows:
        nd = idx.get((r['year'], r['pick']), {})
        team = nd.get('team') or ''
        ahead = sum(1 for (y, pk), d in idx.items() if y == r['year'] and pk < r['pick'] and d.get('team') == team
                    and d.get('position') == r['pos'] and pk <= 140)
        r.update(landing.context(team, r['year'], r['pos'], ahead))
        r['nfl_team_code'] = TEAM_FIX.get(team, team)
    return rows
