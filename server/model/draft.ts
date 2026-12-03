/**
 * Live draft state for the draft assistant: the league's draft (Sleeper or MFL), its order and every pick so far,
 * normalized so the client can mark players off and recommend the next pick. In-person drafts use the client's manual
 * mode instead.
 */
import { fetchJson } from '../http';
import { LeagueSyncError } from '../leagues/types';

export interface LiveDraft {
  platform: 'sleeper' | 'mfl';
  draft_id: string;
  status: 'pre_draft' | 'drafting' | 'paused' | 'complete';
  type: 'snake' | 'linear' | 'auction' | 'third_round_reversal';
  /** Rookie-only draft (Sleeper player_type 1) */
  rookies_only: boolean;
  season: string;
  teams: number;
  rounds: number;
  my_slot: number | null;
  /** Your team id in this draft */
  my_team: string | null;
  /** Team that owns each overall pick (index 0 = pick 1), after pick trades */
  owner_by_pick: (string | null)[];
  slots: { slot: number; team_id: string | null; team_name: string | null }[];
  picks: { pick_no: number; round: number; slot: number; team_id: string | null; player_id: string | null; name: string; position: string }[];
}

const asArray = <T>(v: T | T[] | undefined | null): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);

async function sleeperDraft(leagueId: string, myRoster: string | null, draftId?: string): Promise<LiveDraft> {
  const S = 'https://api.sleeper.app/v1';
  const drafts = await fetchJson<any[]>(`${S}/league/${leagueId}/drafts`);
  if (!drafts?.length) throw new LeagueSyncError('This league has no draft scheduled on Sleeper yet. Use manual mode.');
  const chosen =
    drafts.find((d) => d.draft_id === draftId) ??
    drafts.find((d) => d.status === 'drafting' || d.status === 'paused') ??
    drafts.find((d) => d.status === 'pre_draft') ??
    drafts[0];
  const [draft, picks, traded, rosters, users] = await Promise.all([
    fetchJson<any>(`${S}/draft/${chosen.draft_id}`),
    fetchJson<any[]>(`${S}/draft/${chosen.draft_id}/picks`),
    fetchJson<any[]>(`${S}/draft/${chosen.draft_id}/traded_picks`).catch(() => []),
    fetchJson<any[]>(`${S}/league/${leagueId}/rosters`).catch(() => []),
    fetchJson<any[]>(`${S}/league/${leagueId}/users`).catch(() => []),
  ]);
  const st = draft.settings || {};
  const teams = Number(st.teams) || 12;
  const userName = new Map((users || []).map((u: any) => [String(u.user_id), String(u.metadata?.team_name || u.display_name || 'Team')]));
  const rosterOwner = new Map((rosters || []).map((r: any) => [String(r.roster_id), String(r.owner_id ?? '')]));
  const slotToRoster = new Map<number, string>(Object.entries(draft.slot_to_roster_id || {}).map(([s, r]) => [Number(s), String(r)]));
  // Fill gaps from draft_order (user -> slot) and from picks already made.
  for (const [user, slot] of Object.entries<number>(draft.draft_order || {})) {
    if (!slotToRoster.has(slot)) for (const [rid, owner] of rosterOwner) if (owner === user) slotToRoster.set(slot, rid);
  }
  for (const p of picks || []) if (p.roster_id != null && !slotToRoster.has(p.draft_slot)) slotToRoster.set(p.draft_slot, String(p.roster_id));
  const slots = Array.from({ length: teams }, (_, i) => {
    const rid = slotToRoster.get(i + 1) ?? null;
    return { slot: i + 1, team_id: rid, team_name: rid ? userName.get(rosterOwner.get(rid) ?? '') ?? `Team ${rid}` : null };
  });
  const mySlot = myRoster ? slots.find((s) => s.team_id === myRoster)?.slot ?? null : null;
  const type = draft.type === 'auction' ? 'auction' : draft.type === 'linear' ? 'linear' : Number(st.reversal_round) === 3 ? 'third_round_reversal' : 'snake';
  const rounds = Number(st.rounds) || 15;
  // Who owns each pick: the slot's team, unless the pick was traded (or already made by someone else).
  const tradedTo = new Map<string, string>((traded || []).map((t: any) => [`${t.round}|${t.roster_id}`, String(t.owner_id)]));
  const madeBy = new Map<number, string>((picks || []).filter((p: any) => p.roster_id != null).map((p: any) => [Number(p.pick_no), String(p.roster_id)]));
  const owner_by_pick: (string | null)[] = [];
  for (let n = 1; n <= teams * rounds; n++) {
    const round = Math.ceil(n / teams);
    const i = (n - 1) % teams;
    let reverse = type !== 'linear' && round % 2 === 0;
    if (type === 'third_round_reversal' && round >= 3) reverse = !reverse;
    const slot = reverse ? teams - i : i + 1;
    const orig = slots[slot - 1]?.team_id ?? null;
    owner_by_pick.push(madeBy.get(n) ?? (orig ? tradedTo.get(`${round}|${orig}`) ?? orig : null));
  }
  return {
    platform: 'sleeper',
    draft_id: String(chosen.draft_id),
    status: draft.status,
    type,
    rookies_only: Number(st.player_type) === 1,
    season: String(draft.season),
    teams,
    rounds,
    my_slot: mySlot,
    my_team: myRoster,
    owner_by_pick,
    slots,
    picks: (picks || [])
      .map((p: any) => ({
        pick_no: Number(p.pick_no),
        round: Number(p.round),
        slot: Number(p.draft_slot),
        team_id: p.roster_id != null ? String(p.roster_id) : null,
        player_id: p.player_id ? String(p.player_id) : null,
        name: `${p.metadata?.first_name ?? ''} ${p.metadata?.last_name ?? ''}`.trim() || String(p.player_id),
        position: String(p.metadata?.position ?? ''),
      }))
      .sort((a, b) => a.pick_no - b.pick_no),
  };
}

async function mflDraft(leagueId: string, myFranchise: string | null, season: number): Promise<LiveDraft> {
  const base = `https://api.myfantasyleague.com/${season}/export?L=${leagueId}&JSON=1`;
  const [res, lg] = await Promise.all([fetchJson<any>(`${base}&TYPE=draftResults`), fetchJson<any>(`${base}&TYPE=league`)]);
  const unit = asArray<any>(res?.draftResults?.draftUnit)[0];
  const all = asArray<any>(unit?.draftPick);
  if (!all.length) throw new LeagueSyncError('MFL has no online draft for this league (in-person drafts aren’t recorded there). Use manual mode.');
  const names = new Map(asArray<any>(lg?.league?.franchises?.franchise).map((f: any) => [String(f.id), String(f.name)]));
  const round1 = all.filter((p) => Number(p.round) === 1).sort((a, b) => Number(a.pick) - Number(b.pick));
  const teams = round1.length || names.size;
  const slotOf = new Map(round1.map((p, i) => [String(p.franchise), i + 1]));
  const r2 = all.filter((p) => Number(p.round) === 2).sort((a, b) => Number(a.pick) - Number(b.pick));
  const snake = r2.length > 0 && String(r2[0].franchise) === String(round1[round1.length - 1]?.franchise);
  const rounds = Math.max(...all.map((p) => Number(p.round)));
  const made = all.filter((p) => p.player);
  return {
    platform: 'mfl',
    draft_id: String(unit?.unit || 'LEAGUE'),
    status: made.length === 0 ? 'pre_draft' : made.length === all.length ? 'complete' : 'drafting',
    type: snake ? 'snake' : 'linear',
    rookies_only: false,
    season: String(season),
    teams,
    rounds,
    my_slot: myFranchise ? slotOf.get(myFranchise) ?? null : null,
    my_team: myFranchise,
    // MFL lists every pick with its current owner (traded picks included).
    owner_by_pick: all
      .slice()
      .sort((a, b) => Number(a.round) - Number(b.round) || Number(a.pick) - Number(b.pick))
      .map((p) => String(p.franchise)),
    slots: round1.map((p, i) => ({ slot: i + 1, team_id: String(p.franchise), team_name: names.get(String(p.franchise)) ?? null })),
    picks: made.map((p) => ({
      pick_no: (Number(p.round) - 1) * teams + Number(p.pick),
      round: Number(p.round),
      slot: slotOf.get(String(p.franchise)) ?? 0, // traded picks: who owned the slot originally
      team_id: String(p.franchise),
      player_id: String(p.player),
      name: '',
      position: '',
    })),
  };
}

export async function liveDraft(platform: string, leagueId: string, myTeam: string | null, season: number, draftId?: string): Promise<LiveDraft> {
  if (platform === 'sleeper') return sleeperDraft(leagueId, myTeam, draftId);
  if (platform === 'mfl') return mflDraft(leagueId, myTeam, season);
  throw new LeagueSyncError('Live drafts work with Sleeper and MFL for now. Use manual mode.');
}
