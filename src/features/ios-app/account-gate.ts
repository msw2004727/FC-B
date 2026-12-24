// 「補充說明同意狀態已確定」的唯一判斷點：回 true 才把帳號交給 App（account.set）。
// 同意功能合併前一律回 false（不送）；合併時只改這個檔。清除（account.clear）不看這裡。

export interface AccountGate {
  settled(uid: string): boolean;
  /** 狀態變成已確定時呼叫 changed，讓帳號補送；回傳取消訂閱。 */
  watch(changed: () => void): () => void;
}

export const accountGate: AccountGate = {
  settled: () => false,
  watch: () => () => undefined,
};
