// 俱樂部：`team_join_request` 的收件匣動作登錄。
//
// club-unify plan §10.11（站長 r2「拿掉，只在成員頁審」）：站內信的入隊申請只當提醒，
// 不再在收件匣同意／拒絕／忽略；「前往審核」連結由 InboxPage 直接畫（已審的信也保留連結），
// 審核一律走俱樂部成員頁的審核清單（伺服器 reviewTeamJoin 把關）。
// canAct 一律 false、actions 清空：收件匣不畫審核鈕，也不為了判斷權限去讀俱樂部文件。

import { registerMessageAction, type MessageActionHandler } from '@/core/action-registry';

const handler: MessageActionHandler = {
  canAct: () => false,
  actions: [],
};

registerMessageAction('team_join_request', handler);
