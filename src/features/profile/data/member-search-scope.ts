/**
 * 找人範圍：「搜尋所有會員」開關關閉時只列出好友與關注。
 * 只能被延遲載入的頁面 import，不進首頁入口。
 */
import { users as usersCollection } from '@/data/paths';
import { getFirebase } from '@/data/firebase';
import type { GraphView } from '@/features/profile/friends/friends-cache';

import { isDefaultOnCodeEnabled } from './default-on-codes';
import { isBuiltinRole } from './permissions';

/** 一般用戶（roleActivityCapabilities 系統）。 */
export const USER_MEMBER_SEARCH_CODE = 'user.member.search_all';
/** 教練以上（rolePermissions 系統）。 */
export const MEMBER_SEARCH_CODE = 'member.search_all';

export type MemberSearchScope = 'all' | 'connections';

const CONNECTIONS_MAX = 500;
const USER_BATCH = 30;

/** 讀取失敗或關閉紀錄格式不對就往外丟，由呼叫端決定畫面；不可當成任一種範圍。 */
export async function readMemberSearchScope(role: string): Promise<MemberSearchScope> {
  if (role === 'super_admin') return 'all';
  if (!role || role === 'guest') return 'connections';
  const userLevel = role === 'user' || role === 'reviewer';
  const [{ db }, { doc, getDoc }] = await Promise.all([getFirebase(), import('firebase/firestore')]);
  const snap = await getDoc(userLevel
    ? doc(db, 'roleActivityCapabilities', 'user')
    : doc(db, 'rolePermissions', role));
  if (!snap.exists() && !isBuiltinRole(role) && role !== 'reviewer') return 'connections';
  const data = snap.data() as Record<string, unknown> | undefined;
  const disabled = data?.disabledCodes;
  if (disabled !== undefined && !Array.isArray(disabled)) throw new Error('invalid disabledCodes');
  return isDefaultOnCodeEnabled(disabled, userLevel ? USER_MEMBER_SEARCH_CODE : MEMBER_SEARCH_CODE)
    ? 'all'
    : 'connections';
}

/** 好友在前、關注在後，排除本人，最多 500 位；只有對方關注我不算。 */
export function selectConnections(view: GraphView, ownerUid: string): { uids: string[]; truncated: boolean } {
  const friends: string[] = [];
  const follows: string[] = [];
  for (const [uid, entry] of Object.entries(view.entries)) {
    if (!uid || uid === ownerUid) continue;
    if (entry.fr === true) friends.push(uid);
    else if (entry.f === true) follows.push(uid);
  }
  const all = [...friends, ...follows];
  return { uids: all.slice(0, CONNECTIONS_MAX), truncated: all.length > CONNECTIONS_MAX };
}

export async function loadConnections(ownerUid: string): Promise<{ uids: string[]; truncated: boolean }> {
  const { loadGraph } = await import('@/features/profile/friends/friends-cache');
  return selectConnections(await loadGraph(ownerUid, { force: true }), ownerUid);
}

/** 依代號讀會員文件；不存在的略過，任一批失敗就整個失敗。 */
export async function readUserDocs(ids: readonly string[]): Promise<{ id: string; data: Record<string, unknown> }[]> {
  const unique = [...new Set(ids.map(id => String(id || '').trim()).filter(Boolean))];
  if (unique.length === 0) return [];
  const [{ db }, { collection, documentId, getDocs, query, where }] =
    await Promise.all([getFirebase(), import('firebase/firestore')]);
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += USER_BATCH) batches.push(unique.slice(i, i + USER_BATCH));
  const snaps = await Promise.all(batches.map(batch =>
    getDocs(query(collection(db, usersCollection), where(documentId(), 'in', batch)))));
  return snaps.flatMap(snap => snap.docs.map(d => ({ id: d.id, data: d.data() as Record<string, unknown> })));
}
