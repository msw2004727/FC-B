/** 找人欄位共用的範圍判斷與畫面文字。 */
import { lt } from '@/i18n/i18n';
import { getUserDirectoryOwner, getUserDirectoryScope, isUserDirectoryTruncated } from './user-directory';

export const directoryHintText = (): string => lt('僅能搜尋已關注與好友的用戶...', '僅能搜尋已關注與好友的用戶...');
export const directoryClubHintText = (): string => lt('可搜尋俱樂部成員、已關注與好友', '可搜尋俱樂部成員、已關注與好友');
export const directoryNoMatchText = (): string => lt('找不到符合的好友或關注', '找不到符合的好友或關注');
export const directoryLoadFailedText = (): string => lt('資料載入失敗，請重試', '資料載入失敗，請重試');
export const directoryTruncatedText = (): string => lt('只列出前 500 位', '只列出前 500 位');

/** 別的帳號載入的名單不算數。 */
const scopeFor = (uid: string | null | undefined) =>
  uid && getUserDirectoryOwner() === uid ? getUserDirectoryScope() : null;

/** 本人的名單已載入時以名單範圍為準；否則看開頁讀到的關閉紀錄。 */
export function isDirectoryLimited(viewer: {
  uid?: string | null;
  role?: string;
  permissionSources?: { disabledCodes?: readonly string[] | null };
}): boolean {
  const scope = scopeFor(viewer.uid);
  if (scope) return scope === 'connections';
  const role = viewer.role;
  const codes = viewer.permissionSources?.disabledCodes;
  if (!role || role === 'guest' || role === 'super_admin' || !Array.isArray(codes)) return false;
  return codes.includes(role === 'user' || role === 'reviewer' ? 'user.member.search_all' : 'member.search_all');
}

/** 名單受限且超過上限。 */
export function isDirectoryCapped(uid: string | null | undefined): boolean {
  return scopeFor(uid) === 'connections' && isUserDirectoryTruncated();
}
