# Chase Rings newsletters: how the drafts are made

Scheduled tasks run these in season. Each ends with a **Gmail draft for Sean to review**; nothing is ever sent.
Drafts are addressed only to Sean's own Gmail address (the Gmail connector needs a recipient to attach the inline
logo). Never add anyone else, and never put his address anywhere outside Gmail.

- **Tuesday issue** (Tuesdays): waiver market, trade market, playoff schedules. Steps below.
- **Thursday issue** (Thursdays): injuries, start/sit, trade market since Tuesday. See "Thursday issue".
- **League email preview** (Wednesdays): Sean's own league, no AI-written text. See "League email".
- **Breaking alerts** (hourly, 8 AM to 11 PM Central): big news for dynasty-relevant players. See "Breaking alerts".

# Tuesday issue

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
    - `to`: Sean's own Gmail address only (given in the scheduled task's prompt); no `cc` or `bcc`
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
 "checks": ["Tucker Kraft: confirm the diagnosis and add a source."]
}
```

The footer carries the Bexar Designs LLC mailing address (required by CAN-SPAM); it's set in `render()`.

# Thursday issue

Same rules and voice as Tuesday. Steps:
1. `git pull`; check the season as in Tuesday's step 2.
2. `python3 scripts/newsletter/thursday.py gather --out /tmp/nlt` (no server needed).
3. Read data.json. Write takes for 2–4 of the most important `injuries` (what it means, what to do), one paragraph on
   the `start` and `sit` lists, and the trade-market story (`market.player_id` from `lead_candidates`, or null).
   Source any news facts as in Tuesday's step 6; injury statuses in data.json come from Sleeper and need no source.
4. `python3 scripts/newsletter/thursday.py render --out /tmp/nlt`, check, then create the Gmail draft as in Tuesday's
   step 10 with subject `[Review] Chase Rings · Week {week} Thursday` and `htmlBody` from `/tmp/nlt/email.html`.

# League email (Sean's preview)

The personalized "Your league this week" email, built only from the app's tools (no AI-written text, so in future it
can go to every opted-in user without review). For now it goes to Sean alone, for his league:
1. Start the app server as in Tuesday's step 3 (needed every week, not just the playoffs).
2. `python3 scripts/newsletter/league_email.py --platform mfl --league 37804 --team 0010 --out /tmp/le`
3. Create the Gmail draft as in Tuesday's step 10 with subject
   `[Preview] Your league this week: <league name>, Week <week>` and `htmlBody` from `/tmp/le/email.html`.
   Don't edit the HTML: if something looks wrong, say what in the message to Sean.

# Breaking alerts

Each run checks Sleeper's player directory against `snapshot.json` on the **`alerts-state` branch** and drafts a short alert for anything
big: a team change for a top-300 player (trade, signing or release), a move to IR/PUP/suspension for a top-200
player, or a new "Out" for a top-75 player (ranks from our Superflex trade values).
1. `git pull`, then check out the state branch beside the repo:
   `git fetch origin alerts-state && git worktree add /tmp/alerts-state origin/alerts-state -B alerts-state`.
   Run `python3 scripts/alerts/detect.py --out /tmp/alerts --snapshot /tmp/alerts-state/snapshot.json`. It updates
   the snapshot and writes `/tmp/alerts/events.json`. If there are no events, commit and push the snapshot in
   /tmp/alerts-state (`git -C /tmp/alerts-state commit -am "Alerts: snapshot" && git -C /tmp/alerts-state push origin alerts-state`)
   and finish with one line: "No new alerts." Never commit the snapshot to main: every push to main redeploys the app.
2. For each event, at most the first three (they're sorted by value rank): search the web for the news. Find out what
   actually happened (a trade, a signing, a release, the injury and how long) from a named source in the last day,
   and write it in your own words. If you can't confirm it, say only what Sleeper shows and put the rest in
   `[[check: ...]]`. Skip an event that turns out to be a data correction rather than news (say so in your message).
3. Write `/tmp/alerts/takes.json`: `{"<index>": {"headline", "what_happened", "source_name", "source_url", "take"}}`.
   The take is in Sean's voice (voice guide above): what it means for his value and what to do, for contenders and
   rebuilders, using only numbers from events.json.
4. `python3 scripts/alerts/render.py --out /tmp/alerts --event <index>` for each, then one Gmail draft per alert as in
   the Tuesday step 10, with subject `[Alert] <headline>` and `htmlBody` from `/tmp/alerts/email-<index>.html`.
5. Commit and push the updated snapshot on the alerts-state branch, as in step 1, so the same news isn't drafted twice. If more than three events came in, list the others by name in your message.
6. Finish with one line per draft: the headline and the draft's link.
