/**
 * Collect rookie drafts (Sleeper player_type 1) from leagues we already know, for real rookie ADP by format.
 * Output: one line per draft pick {season, league_id, superflex, te_premium, teams, rounds, pick_no, round, player_id}.
 * No usernames.
 *
 *   NODE_USE_ENV_PROXY=1 npx tsx scripts/collect/rookie-drafts.ts <known leagues .ndjson(.gz)> <out.ndjson> [leagues=1500]
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import { fetchJson } from '../../server/http';

const API = 'https://api.sleeper.app/v1';
const [src, out, nArg] = process.argv.slice(2);
const N = Number(nArg) || 1500;
const raw = fs.readFileSync(src);
const lines = (src.endsWith('.gz') ? zlib.gunzipSync(raw) : raw).toString().split('\n').filter(Boolean);
const all = lines.map((l) => JSON.parse(l));
const step = Math.max(1, Math.floor(all.length / N));
const sample = all.filter((_, i) => i % step === 0).slice(0, N);

let last = 0;
async function get<T>(path: string): Promise<T | null> {
  const wait = Math.max(0, last + 85 - Date.now());
  last = Date.now() + wait;
  if (wait) await new Promise((r) => setTimeout(r, wait));
  return fetchJson<T>(`${API}${path}`, { timeoutMs: 15000 }).catch(() => null);
}

const ws = fs.createWriteStream(out, { flags: 'a' });
let drafts = 0;
let picks = 0;
for (const [i, l] of sample.entries()) {
  // This season's league and last season's (rookie drafts often happen in the new league year).
  let id: string | null = String(l.league_id);
  for (let hop = 0; id && hop < 2; hop++) {
    const lg: any = await get<any>(`/league/${id}`);
    if (!lg || lg.settings?.type !== 2) break;
    const ds = (await get<any[]>(`/league/${id}/drafts`)) || [];
    for (const d of ds) {
      if (Number(d.settings?.player_type) !== 1 || d.status !== 'complete') continue;
      const ps = (await get<any[]>(`/draft/${d.draft_id}/picks`)) || [];
      const pos = lg.roster_positions || [];
      const superflex = pos.includes('SUPER_FLEX') || pos.filter((p: string) => p === 'QB').length > 1;
      const tep = Number(lg.scoring_settings?.bonus_rec_te) > 0;
      for (const p of ps) {
        if (!p.player_id) continue;
        ws.write(
          JSON.stringify({
            season: Number(d.season),
            league_id: String(id),
            superflex,
            te_premium: tep,
            teams: Number(d.settings?.teams) || null,
            rounds: Number(d.settings?.rounds) || null,
            pick_no: Number(p.pick_no),
            round: Number(p.round),
            player_id: String(p.player_id),
          }) + '\n'
        );
        picks++;
      }
      drafts++;
    }
    id = lg.previous_league_id && lg.previous_league_id !== '0' ? String(lg.previous_league_id) : null;
  }
  if (i % 100 === 0) console.log(`${i + 1}/${sample.length} leagues, ${drafts} rookie drafts, ${picks} picks`);
}
ws.end();
console.log(`done: ${drafts} rookie drafts, ${picks} picks`);
