/**
 * 主辦卡開賽前四步的完成判斷（籤位模型 S0，顧問 §3.1111）：①編輯賽事←info、②報隊管理←teams、③排賽程←schedule、④指派工作人員←publish。
 * 站長 12-09：拿掉上方進度列，改成每完成一項、主辦卡 1～4 號圓圈底色填滿；未完成的列把說明小字換成「還差：…」（顧問 §3.1466 B1）。
 * 站長 12-09（三題）：鎖定、抽籤、發布都歸 ②（報隊管理），③ 只看產生賽程，④ 只看記分員；空組（核准 0、沒有賽程）在 ②③ 跳過。
 * 只用詳情頁已讀到的資料判斷；記分員那項要另讀 staff 清單與全部摘要片（呼叫端決定要不要讀，沒讀或讀不到就傳 null＝未完成）。
 */
import type { CompetitionPhase } from '../data/present';
import type { CompetitionDoc, DivisionDoc, StaffAssignment, SummaryEntry } from '../data/types';
import { lockReadiness, slotPending } from '../data/slot-lock';

export type HostProgressKey = 'info' | 'teams' | 'schedule' | 'publish';
/** 缺項（字典 key 與參數）：未完成時畫成「還差：…」，完成時是空陣列。 */
export interface HostProgressNeed { key: string; params?: Record<string, number> }
export interface HostProgressItem { key: HostProgressKey; done: boolean; needs: HostProgressNeed[] }

/**
 * ④ 是否要求「已發布」（顧問 §3.1466 C）：true＝記分員排滿而且不是草稿；false＝只看每場都有記分員。
 * 站長另選對法時只改這一個值。
 */
// 站長 12-09 第 2 題「草稿時放 ② 第一項」：發布改成 ② 的第一個缺項，④ 只看記分員（取代 §3.1466 C 的 true）。
export const STEP4_NEEDS_PUBLISH = false;

/** 只在開賽前（招募／預熱，詳情頁已讀組別）畫給主辦或共同主辦（含管理員、俱樂部目前代表）。 */
export function hostProgressShown(input: { canHost: boolean; phase: CompetitionPhase }): boolean {
  return input.canHost && (input.phase === 'recruit' || input.phase === 'warm');
}

/** 要不要為記分員那項另讀 staff 清單與摘要片：會畫進度列、而且至少一組已有賽程（沒有賽程這項一定未完成，不必讀）。 */
export function hostProgressNeedsStaff(input: {
  canHost: boolean;
  phase: CompetitionPhase;
  divisions: readonly Pick<DivisionDoc, 'scheduledMatches'>[];
}): boolean {
  return hostProgressShown(input) && input.divisions.some((d) => (d.scheduledMatches ?? 0) > 0);
}

/**
 * 記分員覆蓋（顧問 §3.1114 採 B）：目前每一場（摘要片裡的場次，已取消的不算）都有至少一位未過期的記分員（scorer）被指派。
 * 用場次 id 精確比對：清除或重新產生賽程後 staff 可能還留著舊的 matchIds，只比數量會誤判。
 * staff 或場次沒讀到（null）、或沒有場次，一律未完成（讀取失敗不能打勾）。
 */
export function scorersCover(
  staff: readonly StaffAssignment[] | null,
  matches: readonly Pick<SummaryEntry, 'id' | 'st'>[] | null,
  now: number,
): boolean {
  if (staff == null || matches == null) return false;
  const need = matches.filter((m) => m.st !== 'cancelled').map((m) => m.id);
  if (need.length === 0) return false;
  const covered = new Set<string>();
  for (const row of staff) {
    if (!row.roles.includes('scorer')) continue;
    if (row.expiresAt != null && row.expiresAt <= now) continue;
    for (const id of row.matchIds) covered.add(id);
  }
  return need.every((id) => covered.has(id));
}

export function hostProgressOf(input: {
  competition: Pick<CompetitionDoc, 'status' | 'cover' | 'venues' | 'rostersLockedAt'>;
  divisions: readonly Pick<DivisionDoc, 'dvId' | 'name' | 'maxTeams' | 'approvedCount' | 'entryCount' | 'scheduledMatches' | 'slotMode' | 'slotDrawn'>[];
  staff: readonly StaffAssignment[] | null;
  matches: readonly Pick<SummaryEntry, 'id' | 'st'>[] | null;
  now: number;
  /** ④ 要不要求已發布；預設 STEP4_NEEDS_PUBLISH。 */
  needsPublish?: boolean;
  /** 上方賽事卡有沒有「發布」鈕（下架、退賽處理中沒有）；沒有就不把發布列成 ② 的缺項。預設 true。 */
  canPublish?: boolean;
}): HostProgressItem[] {
  const { competition, divisions } = input;
  const locked = competition.rostersLockedAt != null;
  const draft = competition.status === 'draft';
  const info: HostProgressNeed[] = [];
  if (competition.venues.length === 0) info.push({ key: 'hostNeedVenue' });
  if (competition.cover == null) info.push({ key: 'hostNeedCover' });
  // 站長 12-09 第 1 題「搬到 ② 報隊管理」：鎖定與抽籤都在報隊管理做，缺項依序只列下一步——
  // （草稿）發布 → 待審 N 隊 → 每組隊數補滿上限 → 鎖定名單 → 抽籤；完成＝已鎖定而且沒有組待抽籤。
  // 隊數判斷同報隊管理的鎖定前提 lockReadiness：核准 0 隊又沒有賽程的空組放行（後端 §3.1132）。
  const ready = lockReadiness(divisions, 0);
  let teamsNeed: HostProgressNeed | null = null;
  if (draft && input.canPublish !== false) teamsNeed = { key: 'hostNeedPublish' };
  else if (!locked && ready.pending > 0) teamsNeed = { key: 'hostNeedPending', params: { n: ready.pending } };
  else if (!locked && (divisions.length === 0 || ready.short.length > 0 || ready.empty.length === divisions.length)) teamsNeed = { key: 'hostNeedSlots' };
  else if (!locked) teamsNeed = { key: 'hostNeedLock' };
  else if (divisions.some(slotPending)) teamsNeed = { key: 'hostNeedDraw' };
  const teams: HostProgressNeed[] = teamsNeed ? [teamsNeed] : [];
  // ③ 只看產生賽程；空組（核准 0 隊、沒有賽程）不必排，跳過。全部都是空組時仍未完成。
  const toSchedule = divisions.filter((d) => !(d.approvedCount === 0 && (d.scheduledMatches ?? 0) === 0));
  const schedule: HostProgressNeed[] = toSchedule.length === 0 || !toSchedule.every((d) => (d.scheduledMatches ?? 0) > 0)
    ? [{ key: 'hostNeedSchedule' }] : [];
  const publish: HostProgressNeed[] = [];
  if (!scorersCover(input.staff, input.matches, input.now)) publish.push({ key: 'hostNeedScorers' });
  else if ((input.needsPublish ?? STEP4_NEEDS_PUBLISH) && draft) publish.push({ key: 'hostNeedPublish' });
  return [
    { key: 'info', done: info.length === 0, needs: info },
    { key: 'teams', done: teams.length === 0, needs: teams },
    { key: 'schedule', done: schedule.length === 0, needs: schedule },
    { key: 'publish', done: publish.length === 0, needs: publish },
  ];
}
