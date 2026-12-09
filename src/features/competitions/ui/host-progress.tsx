/**
 * 主辦卡開賽前四步的完成判斷（籤位模型 S0，顧問 §3.1111）：①編輯賽事←info、②報隊管理←teams、③排賽程←schedule、④指派工作人員←publish。
 * 站長 12-09：拿掉上方進度列，改成每完成一項、主辦卡 1～4 號圓圈底色填滿；未完成的列把說明小字換成「還差：…」（顧問 §3.1466 B1）。
 * 只用詳情頁已讀到的資料判斷；記分員那項要另讀 staff 清單與全部摘要片（呼叫端決定要不要讀，沒讀或讀不到就傳 null＝未完成）。
 */
import type { CompetitionPhase } from '../data/present';
import type { CompetitionDoc, DivisionDoc, StaffAssignment, SummaryEntry } from '../data/types';
import { slotPending } from '../data/slot-lock';

export type HostProgressKey = 'info' | 'teams' | 'schedule' | 'publish';
/** 缺項（字典 key 與參數）：未完成時畫成「還差：…」，完成時是空陣列。 */
export interface HostProgressNeed { key: string; params?: Record<string, number> }
export interface HostProgressItem { key: HostProgressKey; done: boolean; needs: HostProgressNeed[] }

/**
 * ④ 是否要求「已發布」（顧問 §3.1466 C）：true＝記分員排滿而且不是草稿；false＝只看每場都有記分員。
 * 站長另選對法時只改這一個值。
 */
export const STEP4_NEEDS_PUBLISH = true;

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
  divisions: readonly Pick<DivisionDoc, 'maxTeams' | 'approvedCount' | 'entryCount' | 'scheduledMatches' | 'slotMode' | 'slotDrawn'>[];
  staff: readonly StaffAssignment[] | null;
  matches: readonly Pick<SummaryEntry, 'id' | 'st'>[] | null;
  now: number;
  /** ④ 要不要求已發布；預設 STEP4_NEEDS_PUBLISH。 */
  needsPublish?: boolean;
}): HostProgressItem[] {
  const { competition, divisions } = input;
  const locked = competition.rostersLockedAt != null;
  const info: HostProgressNeed[] = [];
  if (competition.venues.length === 0) info.push({ key: 'hostNeedVenue' });
  if (competition.cover == null) info.push({ key: 'hostNeedCover' });
  // 隊數到位＝每組核准數等於報隊上限、沒有待審（籤位模型 Q1／Q2／Q4 的鎖定前提）；已鎖定就算完成
  const teamsDone = locked || (divisions.length > 0 && divisions.every((d) =>
    d.approvedCount === d.maxTeams && d.entryCount === d.approvedCount));
  const pending = divisions.reduce((sum, d) => sum + Math.max(0, d.entryCount - d.approvedCount), 0);
  const teams: HostProgressNeed[] = teamsDone ? [] : [pending > 0 ? { key: 'hostNeedPending', params: { n: pending } } : { key: 'hostNeedSlots' }];
  // 籤位模型 S2（顧問 §3.1133）：任一組還待抽籤（slot 模式、沒有 draw）就不算完成，缺項只寫「抽籤」
  const schedule: HostProgressNeed[] = [];
  if (locked && divisions.some(slotPending)) schedule.push({ key: 'hostNeedDraw' });
  else {
    if (!locked) schedule.push({ key: 'hostNeedLock' });
    if (divisions.length === 0 || !divisions.every((d) => (d.scheduledMatches ?? 0) > 0)) schedule.push({ key: 'hostNeedSchedule' });
  }
  const publish: HostProgressNeed[] = [];
  if (!scorersCover(input.staff, input.matches, input.now)) publish.push({ key: 'hostNeedScorers' });
  else if ((input.needsPublish ?? STEP4_NEEDS_PUBLISH) && competition.status === 'draft') publish.push({ key: 'hostNeedPublish' });
  return [
    { key: 'info', done: info.length === 0, needs: info },
    { key: 'teams', done: teams.length === 0, needs: teams },
    { key: 'schedule', done: schedule.length === 0, needs: schedule },
    { key: 'publish', done: publish.length === 0, needs: publish },
  ];
}
