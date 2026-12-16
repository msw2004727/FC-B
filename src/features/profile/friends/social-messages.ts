import { lt } from '@/i18n/i18n';

import type { SocialAction, SocialErrorCode } from './social-callable';

/**
 * 錯誤碼 → 使用者文案（build-spec C.3；文案在延後區塊內用 lt，不新增 profile 字典 key）。
 * 失敗回滾的提示依動作不同（預覽 05「關注沒有成功，請稍後再試」、預覽 09「沒有取消成功，{name} 仍在關注名單」）。
 */
export function socialErrorText(code: SocialErrorCode): string {
  switch (code) {
    case 'REQ_TODAY':
      return lt('今天已送出過申請，明天再試', '今天已送出過申請，明天再試');
    case 'RATE_MINUTE':
      return lt('操作太頻繁，請稍後再試', '操作太頻繁，請稍後再試');
    case 'RATE_DAY':
      return lt('今天的好友申請已達上限，明天再試', '今天的好友申請已達上限，明天再試');
    case 'GRAPH_FULL':
      return lt('好友加關注已達 500 人上限', '好友加關注已達 500 人上限');
    case 'SOCIAL_DISABLED':
      return lt('好友功能暫停中', '好友功能暫停中');
    case 'PEER_UNAVAILABLE':
      return lt('目前無法對這位會員操作', '目前無法對這位會員操作');
    case 'CALLER_RESTRICTED':
      return lt('帳號目前無法使用此功能', '帳號目前無法使用此功能');
    case 'CALLER_NO_PROFILE':
    case 'UNAUTHENTICATED':
      return lt('請重新登入後再試', '請重新登入後再試');
    case 'EXPIRED':
      return lt('這筆好友申請已過期', '這筆好友申請已過期');
    case 'NOT_PENDING':
      return lt('這筆好友申請已處理', '這筆好友申請已處理');
    case 'BLOCK_LIST_FULL':
      return lt('封鎖名單已達 500 人上限', '封鎖名單已達 500 人上限');
    case 'BLOCKED_BY_YOU':
      return lt('你已封鎖這位會員，解除封鎖後才能操作', '你已封鎖這位會員，解除封鎖後才能操作');
    default:
      return '';
  }
}

/** 樂觀改動失敗時的提示：有專屬文案用專屬，否則依動作給「沒有成功」。 */
export function socialFailText(
  code: SocialErrorCode,
  action: SocialAction,
  name: string,
): string {
  const special = socialErrorText(code);
  if (special) return special;
  switch (action) {
    case 'follow':
      return lt('關注沒有成功，請稍後再試', '關注沒有成功，請稍後再試');
    case 'unfollow':
      return lt('沒有取消成功，{name} 仍在關注名單', '沒有取消成功，{name} 仍在關注名單', { name });
    case 'unfriend':
      return lt('沒有解除成功，{name} 仍是你的好友', '沒有解除成功，{name} 仍是你的好友', { name });
    case 'request':
      return lt('好友申請沒有送出，請稍後再試', '好友申請沒有送出，請稍後再試');
    case 'cancel':
      return lt('沒有取消成功，申請仍在等待回覆', '沒有取消成功，申請仍在等待回覆');
    default:
      return lt('操作失敗，請重試。', '操作失敗，請重試。');
  }
}
