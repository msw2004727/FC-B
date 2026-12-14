import { isReviewerMode } from '@/data/reviewer-mode';

/** 示範活動 id（與後端 functions/reviewer-demo-event.js 的 REVIEWER_DEMO_EVENT_ID 相同；3b 乙，設計書 Q7 前後端常數）。 */
export const REVIEWER_DEMO_EVENT_ID = 'rv-demo-event-0001';

/** 呼叫點的動作：主按鈕的 signup／earlyBird／completeProfile，或「幫夥伴報名」companion。 */
export type ReviewerSignupAction = 'signup' | 'earlyBird' | 'completeProfile' | 'companion';

/**
 * 審查帳號報名的切換點（3b，顧問 §3.1742；3b 乙 D3：示範活動本人報名改走真流程）：
 * true＝只跳示範回應、不送出（由伺服器做最終判斷）；false＝照常走真的報名流程。
 * - 不是審查模式 → false（一般使用者、訪客照常）。
 * - 審查模式，且 action 為 'signup'（未傳時預設 'signup'）且 eventId 嚴格等於示範活動 id
 *   （不 trim、不改大小寫）→ false（走真的報名流程，由伺服器做最終判斷）。
 * - 其他審查模式情況（其他活動、沒傳 eventId、早鳥、完善資料、幫夥伴報名）→ true
 *   （照舊只跳示範回應；伺服器也只收本人一人）。
 */
export function isReviewerDemoSignup(
  eventId?: string | null,
  action: ReviewerSignupAction = 'signup',
): boolean {
  if (!isReviewerMode()) return false;
  if (action === 'signup' && eventId === REVIEWER_DEMO_EVENT_ID) return false;
  return true;
}
