import { isReviewerMode, REVIEWER_DEMO_EVENT_ID } from '@/data/reviewer-mode';

// 常數搬到 data/reviewer-mode.ts（審查橫幅的示範活動卡片也要用，避免 review-login 引用 events 功能）。
export { REVIEWER_DEMO_EVENT_ID };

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

/** 審查模式且正在看示範活動（嚴格比對）：示範活動頁隱藏「幫夥伴報名」（設計書 4.3；伺服器也只收本人）。 */
export function isReviewerDemoEvent(eventId?: string | null): boolean {
  return isReviewerMode() && eventId === REVIEWER_DEMO_EVENT_ID;
}
