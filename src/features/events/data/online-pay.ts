/**
 * 線上支付預留畫面（站長 12-02 看過預覽、四題選建議）：純顯示，不接金流、不寫任何資料。
 * - 本人正取（主按鈕是「取消報名」）且活動有收費才出現入口鈕；候補、未報名、免費、已結束、列表快取先畫都不出現。
 * - 一次付清本人加正取同行者；候補同行者不算。
 * 用字「籌劃中」與建立活動頁 `form.pay.soon`（events locales-lazy）一致，由測試把關；
 * 這裡不引用延後字典 key（表單字典只跟表單一起載入）。
 */
import { isActiveRegistration, isCompanion, registrationOwner, type DetailRegistration } from './detail-model';

export const ONLINE_PAY_SOON = '籌劃中';

/** 彈窗 6 格：信用卡、Apple Pay 排前面（可原路退款），其後是建立活動頁現有的其他 4 種。 */
export const ONLINE_PAY_METHODS = [
  { key: 'card', name: '信用卡' },
  { key: 'applepay', name: 'Apple Pay' },
  { key: 'linepay', name: 'LINE Pay' },
  { key: 'bank', name: '網銀轉帳' },
  { key: 'crypto', name: '虛擬幣' },
  { key: 'thirdparty', name: '第三方支付' },
] as const;

export interface OnlinePaySummary {
  companions: number;
  people: number;
  total: number;
}

export interface OnlinePayInput {
  /** getSignupButtonState 的 kind；只有 'cancel'（本人正取、未結束）才出現。 */
  stateKind: string;
  /** 每人費用（活動頁既有算法：feeEnabled 才算）。 */
  fee: number;
  provisional: boolean;
  uid: string | null;
  registrations: readonly DetailRegistration[];
}

export function getOnlinePaySummary(input: OnlinePayInput): OnlinePaySummary | null {
  if (input.provisional || input.stateKind !== 'cancel' || !(input.fee > 0) || !input.uid) return null;
  const companions = input.registrations.filter((reg) =>
    isActiveRegistration(reg)
    && reg.status === 'confirmed'
    && isCompanion(reg)
    && registrationOwner(reg) === input.uid).length;
  const people = companions + 1;
  return { companions, people, total: people * input.fee };
}

export function onlinePaySummaryWho(summary: OnlinePaySummary): string {
  return summary.companions > 0
    ? `本人＋${summary.companions} 位同行者（共 ${summary.people} 位）`
    : '本人（1 位）';
}
