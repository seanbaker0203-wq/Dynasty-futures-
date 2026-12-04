#!/usr/bin/env python3
"""
College data for the prospect model, from CollegeFootballData.com (free key; CFBD_API_KEY in the environment).
Bulk pulls stored in data/college/, so the app never calls CFBD per user.

  kinds: player season stats (passing, rushing, receiving), team season stats, recruiting (high school),
         NFL draft picks, player usage
  Only missing files are fetched (past seasons never change), except the current and previous season, which are
  refreshed each run. About 120 calls for a full first run; a handful a month after.

Run by .github/workflows/college-data.yml (repository secret CFBD_API_KEY).
Usage: CFBD_API_KEY=... python3 scripts/collect/cfbd.py [first_year=2008]
"""
import datetime, gzip, json, os, sys, time, urllib.request, urllib.error

KEY = os.environ.get('CFBD_API_KEY', '').strip()
if not KEY:
    sys.exit('CFBD_API_KEY is not set')
BASE = 'https://api.collegefootballdata.com'
OUT = os.path.join(os.path.dirname(__file__), '..', '..', 'data', 'college')
os.makedirs(OUT, exist_ok=True)
first = int(sys.argv[1]) if len(sys.argv) > 1 else 2008
today = datetime.date.today()
current = today.year if today.month >= 8 else today.year - 1  # college season year
calls = 0


def get(path, params):
    global calls
    q = '&'.join(f'{k}={v}' for k, v in params.items())
    req = urllib.request.Request(f'{BASE}{path}?{q}', headers={'Authorization': f'Bearer {KEY}', 'Accept': 'application/json'})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                calls += 1
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503) and attempt < 3:
                time.sleep(5 * (attempt + 1))
                continue
            raise
    return None


def save(name, data):
    # mtime=0: unchanged data gives identical bytes, so monthly runs don't commit no-op changes
    raw = json.dumps(data, separators=(',', ':')).encode()
    with open(os.path.join(OUT, f'{name}.json.gz'), 'wb') as fh, gzip.GzipFile(fileobj=fh, mode='wb', mtime=0) as f:
        f.write(raw)


def need(name, year):
    return year >= current - 1 or not os.path.exists(os.path.join(OUT, f'{name}.json.gz'))


for year in range(first, current + 1):
    for cat in ('passing', 'rushing', 'receiving'):
        n = f'player_{cat}_{year}'
        if need(n, year):
            save(n, get('/stats/player/season', {'year': year, 'category': cat}))
    if need(f'team_{year}', year):
        save(f'team_{year}', get('/stats/season', {'year': year}))
    if need(f'usage_{year}', year) and year >= 2013:
        save(f'usage_{year}', get('/player/usage', {'year': year}))
# Recruiting classes (high school) back far enough for the first season's players.
for year in range(first - 4, current + 2):
    n = f'recruits_{year}'
    if need(n, year - 1):
        save(n, get('/recruiting/players', {'year': year, 'classification': 'HighSchool'}))
# NFL draft results: draft capital and the bridge to NFL outcomes.
for year in range(first + 1, today.year + 1):
    n = f'draft_{year}'
    if need(n, year - 1):
        save(n, get('/draft/picks', {'year': year}))

json.dump({'updated': today.isoformat(), 'first_year': first, 'current_season': current, 'calls_this_run': calls}, open(os.path.join(OUT, 'manifest.json'), 'w'), indent=1)
print(f'done: {calls} API calls')
