// 好友申請：`friend_request` 的收件匣可操作訊息登錄（plan-v2 §5、§7；範本 clubs/register-actions.ts 的 team_join_request）。
//
// - 只有收件人本人可操作：訊息在自己的收件匣、actionStatus 為 pending、meta.expiresAt 未過、meta.fromUid 是合法 LINE UID。
// - 同意／拒絕都呼叫 socialAction（accept／reject，peerUid＝申請者）；伺服器會把這封訊息的 actionStatus 改成
//   approved／rejected（或過期時 expired），收件匣即時監聽會更新畫面。
// - 錯誤一律包成 UserFacingError，收件匣才顯示專屬文案（getUserFacingMessage）。

import {
  registerMessageAction,
  type InboxMessageLike,
  type MessageActionHandler,
  type MessageActionViewer,
} from '@/core/action-registry';
import { UserFacingError } from '@/features/clubs/data/user-team-errors';
import { lt } from '@/i18n/i18n';

import { runSocialAction, SocialBusyError } from './friends-cache';
import { SocialCallError } from './social-callable';
import { socialErrorText } from './social-messages';

const UID_RE = /^U[0-9a-f]{32}$/i;

function applicantOf(message: InboxMessageLike): string {
  const meta = message?.meta as { fromUid?: unknown } | null | undefined;
  const uid = String(meta?.fromUid ?? '').trim();
  return UID_RE.test(uid) ? uid : '';
}

function isExpired(message: InboxMessageLike, now = Date.now()): boolean {
  const meta = message?.meta as { expiresAt?: unknown } | null | undefined;
  const exp = meta?.expiresAt;
  return typeof exp === 'number' && Number.isFinite(exp) && exp < now;
}

async function run(message: InboxMessageLike, viewer: MessageActionViewer, action: 'accept' | 'reject'): Promise<void> {
  if (!(await handler.canAct(viewer, message))) {
    throw new UserFacingError(lt('這筆好友申請已處理', '這筆好友申請已處理'));
  }
  try {
    await runSocialAction(String(viewer.uid), applicantOf(message), action);
  } catch (err) {
    if (err instanceof SocialBusyError) throw new UserFacingError(lt('處理中，請稍候', '處理中，請稍候'));
    const code = err instanceof SocialCallError ? err.code : 'INTERNAL';
    const text = socialErrorText(code);
    throw new UserFacingError(text || lt('操作失敗，請重試。', '操作失敗，請重試。'));
  }
}

const handler: MessageActionHandler = {
  canAct(viewer: MessageActionViewer, message: InboxMessageLike): boolean {
    const uid = String(viewer?.uid ?? '').trim();
    if (!uid) return false;
    if (String(message?.actionStatus ?? '').trim().toLowerCase() !== 'pending') return false;
    if (isExpired(message)) return false;
    const applicant = applicantOf(message);
    return Boolean(applicant) && applicant !== uid;
  },
  actions: [
    {
      key: 'approve',
      labelKey: 'inbox.action.approve',
      run: (message, viewer) => run(message, viewer, 'accept'),
    },
    {
      key: 'reject',
      labelKey: 'inbox.action.reject',
      run: (message, viewer) => run(message, viewer, 'reject'),
    },
  ],
};

registerMessageAction('friend_request', handler);

export { handler as friendRequestHandler };
