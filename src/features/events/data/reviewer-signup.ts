import { isReviewerMode } from '@/data/reviewer-mode';

/**
 * 審查帳號報名的切換點（3b，顧問 §3.1742）：true＝按報名（含早鳥、完善資料引導、幫夥伴報名）只跳示範回應、不送出。
 * 之後審查帳號改走真的報名流程（示範活動）時，只改這一個函式（改成回 false 或加活動條件），呼叫端不用動。
 */
export function isReviewerDemoSignup(): boolean {
  return isReviewerMode();
}
