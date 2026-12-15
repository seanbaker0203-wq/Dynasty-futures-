# Chase Rings Tuesday newsletter: how the draft is made

A scheduled task runs this every Tuesday morning in season. It ends with a **Gmail draft for Sean to review**.
It never sends email and never adds recipients.

## Steps

1. `git pull` in the repo (the market-data workflow commits fresh trade data every day).
2. Check the NFL calendar: `curl -s https://api.sleeper.app/v1/state/nfl`. If `season_type` isn't `regular`, stop and
   tell Sean in one line that there's no Tuesday issue this week.
3. Start the app server for the playoff grades (fantasy playoff weeks 15–17 only; skip otherwise):
   `npm ci --silent && npm run build --silent && (NODE_ENV=production NODE_USE_ENV_PROXY=1 PORT=3456 nohup node build/server.mjs >/tmp/srv.log 2>&1 &)`,
   wait until `curl -s localhost:3456/api/health` answers.
4. `python3 scripts/newsletter/tuesday.py gather --out /tmp/nl --server http://localhost:3456`
5. Read `/tmp/nl/data.json`. Pick the lead story from `lead_candidates`: prefer a player whose straight swaps show a clear
   price change (`swap_vs_value`, with 4+ swaps) or a big jump in trades (`lift` 3+). Pick a trade of the day from
   `trade_candidates` (prefer one involving the lead player).
6. News: search the web for the lead player and 1–2 players in `trending` or `movers`. Use only facts you can link to a
   named source from the last few days. Write them in your own words; never copy another outlet's sentences. If you
   can't source something the email needs, write it inside `[[check: ...]]` so it shows blue for Sean.
7. Write `/tmp/nl/takes.json` (shape printed by gather; example below), in Sean's voice (guide below).
8. `python3 scripts/newsletter/tuesday.py render --out /tmp/nl`
9. Check before drafting: every number in your takes appears in data.json; every quick hit has a source link; anything
   unsure is in `[[check: ...]]` and listed in `checks`.
10. Create the Gmail draft with the Gmail connector's `create_draft`:
    - `subject`: `[Review] Chase Rings · Week {week} Tuesday`
    - `htmlBody`: the whole of `/tmp/nl/email.html`, exactly as written
    - `attachments`: one inline image, `{"content": "sha256:<hash>:<abs path>/scripts/newsletter/logo.png", "filename": "logo.png", "mimeType": "image/png", "inline": true}`
      (get the hash with `sha256sum scripts/newsletter/logo.png`); the email refers to it as `cid:att0`
    - no `to`, `cc` or `bcc`
11. Tell Sean in two or three lines: the draft is in Gmail (give its link), the lead story, and the blue items to check.

## Sean's voice (the yellow parts)

- Data first, opinion second. The email's promise: "what real managers did, then what we'd do."
- Short, plain sentences. First person in the intro, signed "— Sean". "We" in the takes.
- Every take gives a clear action: who should buy, sell, hold, or what to bid (as a % of FAAB budget).
- Speak to both contenders and rebuilders when it matters.
- No hype words, no emoji, no exclamation marks, no invented stats. Never mention FantasyPros, KTC or Footballguys.

## Example takes.json (Week 15, 2026)

```json
{
 "intro": "Playoff week. Everyone has a take on who to pick up and who to sell. This email skips the takes and shows you what real dynasty managers actually did since Sunday: what they paid on waivers, what they traded, and who they're suddenly selling. Then we tell you what we'd do. — Sean",
 "lead": {"player_id": "9484", "kicker": "The market reacts",
  "headline": "Managers are selling Tucker Kraft at about a third off",
  "context": "[[check: Kraft left Sunday's game with a knee injury. Confirm the diagnosis and add the source before sending.]] Dynasty managers didn't wait for an update.",
  "take": "If you're rebuilding, this is your window. Kraft is 26, and you're buying him at a third off from managers who only care about the next three weeks. If you're contending and own him, the Hockenson-type swap keeps your playoff lineup whole. Just don't accept less than a healthy starter."},
 "bids": {"12472": "10–15%. His role depends on Quinshon Judkins clearing the concussion protocol. Last week dynasty managers paid a median 6% for him, and he's worth more after 107 yards."},
 "trade": {"index": 1, "headline": "Puka and Likely for Lamb and a hurt Kraft",
  "verdict": "On paper it's even. Price Kraft at what managers are actually paying this week, and the Puka side wins by about 10%."},
 "hits": [{"fact": "Raheim Sanders ran 24 times for 107 yards and two touchdowns in Sunday's 27–13 win over Atlanta, with Quinshon Judkins inactive with a concussion.",
   "source_name": "Browns.com", "source_url": "https://www.clevelandbrowns.com/news/browns-27-falcons-13-final-score-stats-game-recap",
   "view": "Our view: he was already the most-claimed running back in dynasty last week. The Browns visit the Giants on Sunday."}],
 "checks": ["Tucker Kraft: confirm the diagnosis and add a source.", "Footer: add the Bexar Designs LLC mailing address."]
}
```

The footer's mailing address stays blue until Sean adds it to `render()` in tuesday.py.
