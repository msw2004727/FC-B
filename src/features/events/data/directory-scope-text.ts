/** 找人欄位共用的範圍判斷與畫面文字。 */
import { lt } from '@/i18n/i18n';
import { MEMBER_SEARCH_CODE, USER_MEMBER_SEARCH_CODE } from '@/features/profile/data/member-search-scope';

import { getUserDirectoryScope, isUserDirectoryTruncated } from './user-directory';

export const directoryHintText = (): string => lt('僅能搜尋已關注與好友的用戶...', '僅能搜尋已關注與好友的用戶...');
export const directoryClubHintText = (): string => lt('可搜尋俱樂部成員、已關注與好友', '可搜尋俱樂部成員、已關注與好友');
export const directoryNoMatchText = (): string => lt('找不到符合的好友或關注', '找不到符合的好友或關注');
export const directoryLoadFailedText = (): string => lt('資料載入失敗，請重試', '資料載入失敗，請重試');
export const directoryTruncatedText = (): string => lt('只列出前 500 位', '只列出前 500 位');

/** 名單已載入時以名單範圍為準；還沒載入時看開頁讀到的關閉紀錄。 */
export function isDirectoryLimited(viewer: {
  role?: string;
  permissionSources?: { disabledCodes?: readonly string[] | null };
}): boolean {
  const scope = getUserDirectoryScope();
  if (scope) return scope === 'connections';
  const role = viewer.role;
  const codes = viewer.permissionSources?.disabledCodes;
  if (!role || role === 'guest' || role === 'super_admin' || !Array.isArray(codes)) return false;
  return codes.includes(role === 'user' || role === 'reviewer' ? USER_MEMBER_SEARCH_CODE : MEMBER_SEARCH_CODE);
}

/** 名單受限且超過上限。 */
export function isDirectoryCapped(): boolean {
  return getUserDirectoryScope() === 'connections' && isUserDirectoryTruncated();
}
