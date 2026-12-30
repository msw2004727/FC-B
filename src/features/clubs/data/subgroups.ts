/**
 * 俱樂部小組讀寫層：`teams/{teamDocId}/subgroups/{sgId}`（共用 Rules 把關，2026-12-02 方案甲）。
 *
 * 契約：
 * - 代號固定 sg01～sg20（每俱樂部最多 20 組）；身分＝代號＋世代 gen（建立當下的伺服器時間，刪掉重建一定不同）。
 * - 文件欄位：name（1～20 字）、memberUids（≤200，不重複）、gen、createdByUid、createdAt、updatedAt。
 * - 貼標一次只動一位成員：新增用 arrayUnion（接在尾端，對應 Rules「一次加一位、在尾端」），移除用 arrayRemove。
 * - 路徑用俱樂部文件代號（_docId 優先），Rules 的 teamId 是路徑代號。
 * - 讀取失敗一律往外拋，不靜默回空陣列。
 * - `firebase/firestore` 以動態 import 載入（同 teams-repo）。
 */

import { withSubmitting } from '@/core/submit-guard';
import { tallyWrite } from '@/core/tally';
import { getFirebase } from '@/data/firebase';
import { teams as teamsCollection } from '@/data/paths';
import type { TeamDoc } from './types';

export const SUBGROUP_LIMIT = 20;
export const SUBGROUP_NAME_MAX = 20;
export const SUBGROUP_MEMBER_MAX = 200;
const SUBGROUP_ID_RE = /^sg(0[1-9]|1[0-9]|20)$/;
const SUBGROUPS = 'subgroups';

export interface TeamSubgroup {
  /** sg01～sg20 */
  id: string;
  /** 世代：建立時的伺服器時間（毫秒）；報名端用 id＋gen 認同一個小組。 */
  gen: number;
  name: string;
  memberUids: string[];
}

export type SubgroupWriteErrorCode = 'full' | 'invalid-name' | 'member-full';

export class SubgroupWriteError extends Error {
  constructor(readonly code: SubgroupWriteErrorCode) {
    super(`[subgroups] ${code}`);
    this.name = 'SubgroupWriteError';
  }
}

export function isSubgroupId(value: unknown): value is string {
  return typeof value === 'string' && SUBGROUP_ID_RE.test(value);
}

/** 小組路徑用的俱樂部文件代號：_docId 優先，缺少時用 id。 */
export function subgroupTeamDocId(team: Pick<TeamDoc, 'id' | '_docId'>): string {
  const docId = typeof team?._docId === 'string' ? team._docId.trim() : '';
  const id = typeof team?.id === 'string' ? team.id.trim() : '';
  return docId || id;
}

/** 去頭尾空白；空白或超過 20 字（UTF-16 長度，不寬於 Rules）回 null。 */
export function normalizeSubgroupName(raw: string): string | null {
  const name = String(raw ?? '').trim();
  if (!name || name.length > SUBGROUP_NAME_MAX) return null;
  return name;
}

/** 第一個沒用到的代號；20 個都用了回 null。takenIds 要含所有已存在的文件代號（包含解析失敗、沒列進清單的）。 */
export function nextFreeSubgroupId(takenIds: Iterable<string>): string | null {
  const used = new Set(takenIds);
  for (let n = 1; n <= SUBGROUP_LIMIT; n += 1) {
    const id = `sg${String(n).padStart(2, '0')}`;
    if (!used.has(id)) return id;
  }
  return null;
}

function toMillis(value: unknown): number {
  if (value && typeof (value as { toMillis?: unknown }).toMillis === 'function') {
    const ms = (value as { toMillis: () => number }).toMillis();
    return Number.isFinite(ms) ? ms : 0;
  }
  return 0;
}

function parseSubgroup(id: string, data: Record<string, unknown> | undefined): TeamSubgroup | null {
  if (!isSubgroupId(id) || !data) return null;
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  if (!name) return null;
  const memberUids = Array.isArray(data.memberUids)
    ? data.memberUids.filter((uid): uid is string => typeof uid === 'string' && uid.trim() !== '')
    : [];
  return { id, gen: toMillis(data.gen), name, memberUids };
}

async function context(teamDocId: string) {
  const docId = String(teamDocId ?? '').trim();
  if (!docId || docId.includes('/')) throw new Error('[subgroups] team doc id missing');
  const [firestore, { db }] = await Promise.all([import('firebase/firestore'), getFirebase()]);
  return {
    firestore,
    db,
    col: firestore.collection(db, teamsCollection, docId, SUBGROUPS),
    ref: (sgId: string) => firestore.doc(db, teamsCollection, docId, SUBGROUPS, sgId),
  };
}

export interface TeamSubgroupSnapshot {
  /** 解析成功的小組，依代號排序。 */
  groups: TeamSubgroup[];
  /** 所有已存在的文件代號（含解析失敗被濾掉的）；挑空號時要全部避開，否則會一直撞號被 Rules 拒絕。 */
  takenIds: string[];
}

/** 讀整包小組（最多 20 份，Rules 以固定代號封頂）。 */
export async function loadTeamSubgroups(teamDocId: string): Promise<TeamSubgroupSnapshot> {
  const { firestore, col } = await context(teamDocId);
  const snap = await firestore.getDocs(col);
  const groups: TeamSubgroup[] = [];
  const takenIds: string[] = [];
  snap.forEach((d) => {
    takenIds.push(d.id);
    const parsed = parseSubgroup(d.id, d.data() as Record<string, unknown>);
    if (parsed) groups.push(parsed);
  });
  return { groups: groups.sort((a, b) => a.id.localeCompare(b.id)), takenIds };
}

/**
 * 建立小組：取第一個沒被任何既有文件佔用的代號 setDoc，gen／createdAt／updatedAt 都是伺服器時間；寫完讀回 1 份取得 gen。
 * 同時有人搶到同一代號時，Rules 視為覆寫既有文件而拒絕（呼叫端重讀後再試）。
 */
export async function createTeamSubgroup(
  teamDocId: string,
  rawName: string,
  takenIds: Iterable<string>,
  creatorUid: string,
): Promise<TeamSubgroup> {
  const name = normalizeSubgroupName(rawName);
  if (!name) throw new SubgroupWriteError('invalid-name');
  const sgId = nextFreeSubgroupId(takenIds);
  if (!sgId) throw new SubgroupWriteError('full');
  const { firestore, ref } = await context(teamDocId);
  const now = firestore.serverTimestamp();
  await tallyWrite('club_subgroup_save', () => firestore.setDoc(ref(sgId), {
    name,
    memberUids: [],
    gen: now,
    createdByUid: creatorUid,
    createdAt: now,
    updatedAt: now,
  }));
  const snap = await firestore.getDoc(ref(sgId));
  return parseSubgroup(sgId, snap.data() as Record<string, unknown> | undefined)
    ?? { id: sgId, gen: 0, name, memberUids: [] };
}

/** 改名：只動 name／updatedAt（世代不變，已報名的隊名是快照不跟著改）。 */
export async function renameTeamSubgroup(teamDocId: string, sgId: string, rawName: string): Promise<string> {
  if (!isSubgroupId(sgId)) throw new Error('[subgroups] invalid id');
  const name = normalizeSubgroupName(rawName);
  if (!name) throw new SubgroupWriteError('invalid-name');
  const { firestore, ref } = await context(teamDocId);
  await tallyWrite('club_subgroup_save', () => firestore.updateDoc(ref(sgId), { name, updatedAt: firestore.serverTimestamp() }));
  return name;
}

export async function deleteTeamSubgroup(teamDocId: string, sgId: string): Promise<void> {
  if (!isSubgroupId(sgId)) throw new Error('[subgroups] invalid id');
  const { firestore, ref } = await context(teamDocId);
  await withSubmitting('club-save', () => tallyWrite('club_subgroup_delete', () => firestore.deleteDoc(ref(sgId))));
}

/**
 * 設定一位成員屬於哪些小組：只寫有變動的小組（加入 arrayUnion、移出 arrayRemove），同一個 batch 一起成功或失敗。
 * 回傳本地更新後的小組清單（不重讀）。
 */
export async function saveMemberSubgroups(
  teamDocId: string,
  memberUid: string,
  groups: readonly TeamSubgroup[],
  wantedIds: ReadonlySet<string>,
): Promise<TeamSubgroup[]> {
  const uid = String(memberUid ?? '').trim();
  if (!uid) throw new Error('[subgroups] member uid missing');
  const changes = groups.filter((g) => g.memberUids.includes(uid) !== wantedIds.has(g.id));
  if (changes.length === 0) return [...groups];
  if (changes.some((g) => wantedIds.has(g.id) && g.memberUids.length >= SUBGROUP_MEMBER_MAX)) {
    throw new SubgroupWriteError('member-full');
  }
  const { firestore, db, ref } = await context(teamDocId);
  const batch = firestore.writeBatch(db);
  for (const g of changes) {
    batch.update(ref(g.id), {
      memberUids: wantedIds.has(g.id) ? firestore.arrayUnion(uid) : firestore.arrayRemove(uid),
      updatedAt: firestore.serverTimestamp(),
    });
  }
  await tallyWrite('club_subgroup_members', () => batch.commit());
  return groups.map((g) => {
    if (!changes.includes(g)) return g;
    return {
      ...g,
      memberUids: wantedIds.has(g.id) ? [...g.memberUids, uid] : g.memberUids.filter((m) => m !== uid),
    };
  });
}
