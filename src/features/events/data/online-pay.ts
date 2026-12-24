/**
 * 線上支付預留畫面（站長 12-02 看過預覽、四題選建議）：純顯示，不接金流、不寫任何資料。
 * - 本人正取（主按鈕是「取消報名」）且活動有收費才出現入口鈕；候補、未報名、免費、已結束、列表快取先畫都不出現。
 * - 一次付清本人加正取同行者；候補同行者不算。
 * - iPhone App 內不出現（入口鈕與彈窗都看這裡的結果）。
 * 文字改讀 events locales-lazy 的 detail.pay.*。
 */
import { isIosApp } from '@/core/android-app';
import type { EventFormT } from '../components/event-form/form-i18n';
import { isActiveRegistration, isCompanion, registrationOwner, type DetailRegistration } from './detail-model';

/** 彈窗 6 格：信用卡、Apple Pay 排前面（可原路退款），其後是建立活動頁現有的其他 4 種。 */
export const ONLINE_PAY_METHODS = [
  { key: 'card' },
  { key: 'applepay' },
  { key: 'linepay' },
  { key: 'bank' },
  { key: 'crypto' },
  { key: 'thirdparty' },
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
  if (isIosApp()) return null;
  if (input.provisional || input.stateKind !== 'cancel' || !(input.fee > 0) || !input.uid) return null;
  const companions = input.registrations.filter((reg) =>
    isActiveRegistration(reg)
    && reg.status === 'confirmed'
    && isCompanion(reg)
    && registrationOwner(reg) === input.uid).length;
  const people = companions + 1;
  return { companions, people, total: people * input.fee };
}

export function onlinePaySummaryWho(summary: OnlinePaySummary, ft: EventFormT): string {
  return summary.companions > 0
    ? ft('detail.pay.whoWithCompanions', { companions: summary.companions, people: summary.people })
    : ft('detail.pay.whoSelf');
}
