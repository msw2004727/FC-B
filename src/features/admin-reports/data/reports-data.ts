// 後台檢舉處理的資料呼叫：listReports（列表、各筆）、resolveReport（標記結果）。FC functions/moderation-admin.js；
// resetReportedProfile（重設暱稱與頭像）。FC functions/moderation-profile-reset.js。
// 個資（被檢舉者名稱、檢舉說明、留言摘錄、備註）不寫 console、不進錯誤回報：失敗只丟出錯誤碼，原錯誤不往外帶。
// 審查帳號：伺服器回 REVIEWER_DENIED（審查帳號沒有後台權限），這裡收成 REPORT_FORBIDDEN。
import { callFn } from '@/data/callables';
import type {
  ListReportsEntriesResponse,
  ListReportsTargetsResponse,
  ReportOutcome,
  ResetReportedProfileResponse,
} from '@/data/contract/callables';
import { REVIEWER_DENIED } from '@/data/reviewer-mode';

/** reportTargetId 與 cursor 的格式（伺服器 REPORT_TARGET_ID_RE）。 */
export const REPORT_TARGET_ID_RE = /^[a-f0-9]{40}$/;
export const LIST_PAGE_SIZE = 20;
/** 各筆一次取伺服器上限 50；本輪人數（count）通常遠小於此。 */
export const ENTRY_PAGE_SIZE = 50;

export type ReportStatus = 'open' | 'resolved';

/** 失敗時只帶伺服器的 details.code（例 REPORT_ALREADY_RESOLVED），讀不到為 REPORT_FAILED。 */
export class ReportCallError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.name = 'ReportCallError';
    this.code = code;
  }
}

function errorCode(err: unknown): string {
  if (!err || typeof err !== 'object') return 'REPORT_FAILED';
  const e = err as { code?: unknown; message?: unknown; details?: unknown };
  if (e.message === REVIEWER_DENIED) return 'REPORT_FORBIDDEN';
  const details = e.details;
  if (details && typeof details === 'object') {
    const code = (details as { code?: unknown }).code;
    if (typeof code === 'string' && code) return code;
  }
  if (e.code === 'permission-denied' || e.code === 'functions/permission-denied') return 'REPORT_FORBIDDEN';
  return 'REPORT_FAILED';
}

function cursorOrNull(value: unknown): string | null {
  return typeof value === 'string' && REPORT_TARGET_ID_RE.test(value) ? value : null;
}

export async function listReportTargets(
  status: ReportStatus,
  cursor: string | null,
): Promise<ListReportsTargetsResponse> {
  let res: unknown;
  try {
    res = await callFn('listReports', {
      mode: 'targets',
      status,
      limit: LIST_PAGE_SIZE,
      ...(cursor ? { cursor } : {}),
    });
  } catch (err) {
    throw new ReportCallError(errorCode(err));
  }
  const r = res as Partial<ListReportsTargetsResponse> | null;
  if (!r || !Array.isArray(r.items)) throw new ReportCallError('REPORT_FAILED');
  const items = r.items.filter(
    (row) => !!row && typeof row === 'object' && typeof row.reportTargetId === 'string' && !!row.display,
  );
  return { items, nextCursor: cursorOrNull(r.nextCursor) };
}

export async function listReportEntries(
  reportTargetId: string,
  cursor: string | null,
): Promise<ListReportsEntriesResponse> {
  let res: unknown;
  try {
    res = await callFn('listReports', {
      mode: 'reports',
      reportTargetId,
      limit: ENTRY_PAGE_SIZE,
      ...(cursor ? { cursor } : {}),
    });
  } catch (err) {
    throw new ReportCallError(errorCode(err));
  }
  const r = res as Partial<ListReportsEntriesResponse> | null;
  if (!r || !Array.isArray(r.items)) throw new ReportCallError('REPORT_FAILED');
  return {
    currentCycle: typeof r.currentCycle === 'number' ? r.currentCycle : null,
    items: r.items.filter((row) => !!row && typeof row === 'object'),
    nextCursor: cursorOrNull(r.nextCursor),
  };
}

/** 備註去頭尾空白，空的不送（伺服器空字串也存 null）。 */
export async function resolveReport(
  reportTargetId: string,
  outcome: ReportOutcome,
  note: string,
): Promise<void> {
  const trimmed = note.trim();
  try {
    await callFn('resolveReport', { reportTargetId, outcome, ...(trimmed ? { note: trimmed } : {}) });
  } catch (err) {
    throw new ReportCallError(errorCode(err));
  }
}

/** 重設被檢舉會員的暱稱與頭像；可重按。伺服器沒明說圖片已刪完就當沒刪完。 */
export async function resetReportedProfile(reportTargetId: string): Promise<{ filesDeleted: boolean }> {
  let res: unknown;
  try {
    res = await callFn('resetReportedProfile', { reportTargetId });
  } catch (err) {
    throw new ReportCallError(errorCode(err));
  }
  const r = res as Partial<ResetReportedProfileResponse> | null;
  if (r?.ok !== true) throw new ReportCallError('REPORT_FAILED');
  return { filesDeleted: r.filesDeleted === true };
}
