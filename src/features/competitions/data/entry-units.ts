// 以小組報名（俱樂部小組第三段，後端契約見 functions-cp registerEntry §2.1～2.4）。
// - 教練的俱樂部清單：主站 teams where coachUids array-contains 本人，俱樂部 id 一律用文件路徑 id（顧問 §3.254）。
//   viewer 的球隊掃描已查過 coachUids 時沿用那份文件，不另讀。
// - 報名彈窗的小組：直接用第一段的 loadTeamSubgroups（teams/{文件 id}/subgroups，最多 20 份）。
// - 隊名預覽：跟後端同一個組法（subgroupEntryName，超過 30 碼位時縮俱樂部名、保留小組名）。
// 讀取時機：教練俱樂部清單在詳情頁「報名期間＋已登入＋正式頁（有注入 entryUnits）＋COACH_SUBGROUP_ENTRY_ENABLED」時查一次；
//   小組清單在打開報隊彈窗、選到某個俱樂部時才讀。不在報名期間或未登入時一筆都不讀。

import { on } from '@/core/events';
import { peekViewerTeamScan } from '@/features/profile/data/viewer-team-scan';
import type { CpClub } from '../access';
import { toBulkMembers } from './bulk-roster';
import type { BulkMember } from './bulk-roster';

/** 教練總開關（顧問 §3.1199 裁定 C），定義在 ../coach-entry-flag.ts；這裡轉出，既有呼叫端與測試不變。 */
export { COACH_SUBGROUP_ENTRY_ENABLED } from '../coach-entry-flag';

/** 報名彈窗用的小組（第一段 TeamSubgroup 的子集）。gen 是世代毫秒，報名時原樣送出。 */
export interface RegisterSubgroup {
  id: string;
  gen: number;
  name: string;
  memberUids: readonly string[];
}

/** 詳情頁注入點。正式頁用 liveEntryUnits；測試與 harness 換假的，省略＝不讀、不出現小組報名。 */
export interface EntryUnitsPort {
  coachClubs(uid: string): Promise<CpClub[]>;
  subgroups(teamId: string): Promise<RegisterSubgroup[]>;
  /** 俱樂部全員，供一鍵報名與手動勾選；未登入回 null；讀取失敗往外丟。 */
  members?(teamId: string): Promise<BulkMember[] | null>;
}

/** 後端 registerEntry 寫入的隊名上限（碼位）。 */
export const ENTRY_NAME_MAX = 30;

/** 隊名縮短俱樂部名時接在後面的省略符號（U+2026，算 1 個碼位）。 */
export const ENTRY_NAME_ELLIPSIS = '…';

/**
 * 小組報名的隊名（顧問 §3.1197，第二段後端 composeSubgroupTeamName 須同規則、一字不差）：
 * - 先把俱樂部名裡原有的「…」（U+2026）全部換成「⋯」（U+22EF），避免跟截斷補上的省略號混淆、兩個小組撞名。
 * - 「俱樂部名 + 空白 + 小組名」，一律以碼位計數，上限 30；沒有俱樂部名時俱樂部名用「隊伍」。
 * - 超過 30：保留完整小組名，俱樂部名截到剩餘空間（30 − 小組名 − 空白 − 省略號），去尾空白後接「…」。
 * - 剩餘空間不足 1 個字：只放小組名；小組名本身超過 30 才截小組名。
 * - 最後整串去頭尾空白。
 * - 唯一性保證範圍：同一俱樂部、小組名不同且都 ≤ 27 碼點時隊名一定不同（28 碼點可能撞上「只放小組名」，≥ 29 本來就可能被截）。
 *   Rules 規定小組名 ≤ 20 字，正式環境一律成立。
 */
export function subgroupEntryName(clubName: string | null | undefined, subgroupName: string): string {
  // 俱樂部名裡原有的「…」先換成「⋯」（U+22EF），跟截斷補上的省略號分得出來（第二段發現的唯一性漏洞）。
  const club = Array.from((clubName ?? '').trim().replace(/…/g, '⋯') || '隊伍');
  const sg = Array.from(subgroupName);
  if (club.length + 1 + sg.length <= ENTRY_NAME_MAX) return `${club.join('')} ${sg.join('')}`.trim();
  if (sg.length >= ENTRY_NAME_MAX) return sg.slice(0, ENTRY_NAME_MAX).join('').trim();
  const room = ENTRY_NAME_MAX - sg.length - 2;
  if (room < 1) return sg.join('').trim();
  return `${club.slice(0, room).join('').trimEnd()}${ENTRY_NAME_ELLIPSIS} ${sg.join('')}`.trim();
}

// 與後端 functions-cp/src/cp/text.ts 的 INVISIBLE_RE／cleanLine 相同（FC 3c8b8f32c）：控制、零寬、雙向控制、軟連字號、看不見的填充字。
// eslint-disable-next-line no-control-regex
const INVISIBLE_RE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\u00ad\u061c\u180e\ufeff\u115f\u1160\u3164\uffa0\u2800]/g;

/** 後端 cleanLine 的前端等價：NFKC、去不可見字元、空白收斂成一個半形空白、去頭尾。 */
export function cleanLine(value: string): string {
  return value.normalize('NFKC').replace(INVISIBLE_RE, '').replace(/\s+/g, ' ').trim();
}

/**
 * 報名彈窗的隊名預覽：後端組隊名前會先對小組名做 cleanLine（FC 3c8b8f32c entry.ts registerEntry），這裡照做，
 * 預覽才會跟實際寫入的隊名一字不差。俱樂部名後端不清理（直接用鏡像名），這裡也不動。
 */
export function previewSubgroupEntryName(clubName: string | null | undefined, subgroupName: string): string {
  return subgroupEntryName(clubName, cleanLine(subgroupName));
}

/**
 * 能拿來報名的小組。世代不是正安全整數的跳過（後端一定回 SUBGROUP_NOT_FOUND）。
 * coachOnly：只是教練（不是代表）時，只留本人在 memberUids 裡的小組（站長定案 E2）。
 */
export function registrableSubgroups(
  groups: readonly RegisterSubgroup[],
  uid: string,
  coachOnly: boolean,
): RegisterSubgroup[] {
  return groups.filter((group) => Number.isSafeInteger(group.gen) && group.gen > 0
    && (!coachOnly || (!!uid && group.memberUids.includes(uid))));
}

/** 教練的俱樂部：文件的 coachUids 含本人、有名稱；已在代表清單的不重複列（代表身分優先）。 */
export function collectCoachClubs(
  uid: string,
  docs: ReadonlyArray<{ id: string; data: Record<string, unknown> }>,
  repClubIds: readonly string[] = [],
): CpClub[] {
  const clubs: CpClub[] = [];
  if (!uid) return clubs;
  for (const doc of docs) {
    const coaches = doc.data.coachUids;
    if (!Array.isArray(coaches) || !coaches.includes(uid)) continue;
    const id = String(doc.id).trim();
    const name = String(doc.data.name || doc.data.teamName || '').trim();
    if (!id || !name || repClubIds.includes(id)) continue;
    if (clubs.some((club) => club.id === id)) continue;
    clubs.push({ id, name });
  }
  return clubs;
}

const coachCache = new Map<string, CpClub[]>();
const coachInflight = new Map<string, Promise<CpClub[]>>();

function clearCoachClubs(): void {
  coachCache.clear();
  coachInflight.clear();
}

on('auth:changed', clearCoachClubs);
on('viewer:refresh', clearCoachClubs);

/** 測試用：清掉 session 快取。 */
export function resetCoachClubsCacheForTest(): void {
  clearCoachClubs();
}

async function fetchCoachDocs(uid: string): Promise<Array<{ id: string; data: Record<string, unknown> }>> {
  const scan = peekViewerTeamScan(uid);
  if (scan?.fields.has('coachUids')) {
    return scan.docs.map((doc) => ({ id: doc.docId, data: doc.data }));
  }
  const [{ getFirebase }, fs] = await Promise.all([import('@/data/firebase'), import('firebase/firestore')]);
  const { db } = await getFirebase();
  const snap = await fs.getDocs(fs.query(fs.collection(db, 'teams'), fs.where('coachUids', 'array-contains', uid)));
  return snap.docs.map((doc) => ({ id: doc.id, data: doc.data() as Record<string, unknown> }));
}

/** 正式頁的教練俱樂部清單。同一 uid 在登入期間只讀一次；失敗不寫快取、往外丟。 */
async function liveCoachClubs(uid: string): Promise<CpClub[]> {
  if (!uid) return [];
  const hit = coachCache.get(uid);
  if (hit) return hit.map((club) => ({ ...club }));
  let request = coachInflight.get(uid);
  if (!request) {
    const started = fetchCoachDocs(uid).then((docs) => collectCoachClubs(uid, docs));
    request = started;
    coachInflight.set(uid, started);
    started.then(
      (clubs) => {
        if (coachInflight.get(uid) !== started) return;
        coachInflight.delete(uid);
        coachCache.set(uid, clubs);
      },
      () => {
        if (coachInflight.get(uid) === started) coachInflight.delete(uid);
      },
    );
  }
  return (await request).map((club) => ({ ...club }));
}

async function liveSubgroups(teamId: string): Promise<RegisterSubgroup[]> {
  const { loadTeamSubgroups } = await import('@/features/clubs/data/subgroups');
  const { groups } = await loadTeamSubgroups(teamId);
  return groups;
}

async function liveMembers(teamId: string): Promise<BulkMember[] | null> {
  const [{ loadTeam, loadTeamMembers }, { buildTeamRoster }] = await Promise.all([
    import('@/features/clubs/data/teams-repo'),
    import('@/features/clubs/data/team-detail-model'),
  ]);
  const team = await loadTeam(teamId);
  if (!team) return null;
  const users = await loadTeamMembers(team);
  if (!users) return null;
  return toBulkMembers(buildTeamRoster(team, users));
}

export const liveEntryUnits: EntryUnitsPort = {
  coachClubs: liveCoachClubs,
  subgroups: liveSubgroups,
  members: liveMembers,
};
