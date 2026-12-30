// 「補充說明同意狀態已確定」的唯一判斷點：回 true 才把帳號交給 App（account.set）。
// 只有確定已同意目前版本才算；檢查中、讀不到、還沒同意都回 false。清除（account.clear）不看這裡。

import { confirmedIosConsentUid, subscribeIosConsent } from '@/features/ios-login/consent';

export interface AccountGate {
  settled(uid: string): boolean;
  /** 狀態變成已確定時呼叫 changed，讓帳號補送；回傳取消訂閱。 */
  watch(changed: () => void): () => void;
}

export const accountGate: AccountGate = {
  settled: (uid) => confirmedIosConsentUid() === uid,
  watch: subscribeIosConsent,
};
