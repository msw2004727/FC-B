// 預覽專用：取代 src/features/clubs/data/club-comp-members.ts（dev-harness/vite.club-hex.config.ts 的 alias），
// 回寫死的假資料，不連 Firebase。鍵是 users 文件 id（m2 的 users.uid 欄位故意和文件 id 不同）。
import type { MemberStats } from '@/features/clubs/comp-stats/member-hex';
import type { TeamDoc, TeamRosterRow } from '@/features/clubs/data/types';

export type ClubCompMembers = Readonly<Record<string, MemberStats>>;

const FIXTURE: ClubCompMembers = {
  manager: { comps: 2, reg: 4, w: 2, d: 1, l: 1, cs: 2, champ: 1, g: 1, y: 0, r: 0 },
  me: { comps: 2, reg: 5, w: 3, d: 1, l: 1, cs: 2, champ: 1, g: 2, y: 1, r: 0 },
  'doc-m2': { comps: 2, reg: 6, w: 4, d: 1, l: 1, cs: 2, champ: 1, g: 3, y: 0, r: 0 },
  m3: { comps: 1, reg: 3, w: 1, d: 1, l: 1, cs: 1, champ: 0, g: 0, y: 2, r: 0 },
  m4: { comps: 1, reg: 1, w: 1, d: 0, l: 0, cs: 1, champ: 0, g: 2, y: 0, r: 0 },
};

export function clubCompTeamDocId(team: Pick<TeamDoc, 'id' | '_docId'>): string {
  return String(team?._docId ?? team?.id ?? '').trim();
}
export function memberStatsKey(row: Pick<TeamRosterRow, 'user'>): string {
  return row.user && typeof row.user._docId === 'string' ? row.user._docId.trim() : '';
}
export function parseClubCompMembers(): ClubCompMembers {
  return FIXTURE;
}
export async function loadClubCompMembers(): Promise<ClubCompMembers | null> {
  (window as unknown as { __COMP_READS?: number }).__COMP_READS = ((window as unknown as { __COMP_READS?: number }).__COMP_READS ?? 0) + 1;
  return FIXTURE;
}
