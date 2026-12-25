import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ callFn: vi.fn() }));
vi.mock('@/data/callables', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/data/callables')>()),
  callFn: h.callFn,
}));

import { CallableError } from '@/data/callables';
import {
  ENTRY_PAGE_SIZE,
  LIST_PAGE_SIZE,
  ReportCallError,
  listReportEntries,
  listReportTargets,
  resetReportedProfile,
  resolveReport,
} from './reports-data';

const TID = 'a'.repeat(40);
const CUR = 'b'.repeat(40);

function row(id: string) {
  return {
    reportTargetId: id, targetType: 'user', ids: { uid: 'u-x' }, reportedUid: 'u-x', status: 'open', count: 1, cycle: 1,
    lastReason: 'spam', firstReportAtMs: 1, lastReportAtMs: 2, outcome: null, resolvedAtMs: null, note: null,
    display: { reportedName: null, reportedAvatar: null, title: null, excerpt: null, contentDeleted: false, cancelled: false },
    targetGone: false,
  };
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(ReportCallError);
    return (err as ReportCallError).code;
  }
  throw new Error('expected rejection');
}

beforeEach(() => h.callFn.mockReset());

describe('請求形狀（對 FC functions/moderation-admin.js parseListReportsInput／parseResolveInput）', () => {
  it('列表只帶 mode、status、limit，有 cursor 才帶', async () => {
    h.callFn.mockResolvedValue({ items: [], nextCursor: null });
    await listReportTargets('open', null);
    await listReportTargets('resolved', CUR);
    expect(h.callFn.mock.calls).toEqual([
      ['listReports', { mode: 'targets', status: 'open', limit: LIST_PAGE_SIZE }],
      ['listReports', { mode: 'targets', status: 'resolved', limit: LIST_PAGE_SIZE, cursor: CUR }],
    ]);
    expect(LIST_PAGE_SIZE).toBeGreaterThanOrEqual(1);
    expect(LIST_PAGE_SIZE).toBeLessThanOrEqual(30);
  });

  it('各筆只帶 mode、reportTargetId、limit（伺服器上限 50）', async () => {
    h.callFn.mockResolvedValue({ currentCycle: 2, items: [], nextCursor: null });
    await listReportEntries(TID, null);
    expect(h.callFn).toHaveBeenCalledWith('listReports', { mode: 'reports', reportTargetId: TID, limit: ENTRY_PAGE_SIZE });
    expect(ENTRY_PAGE_SIZE).toBeLessThanOrEqual(50);
  });

  it('標記只帶 reportTargetId、outcome；備註去空白後有字才帶', async () => {
    h.callFn.mockResolvedValue({ ok: true });
    await resolveReport(TID, 'warned', '  已提醒  ');
    await resolveReport(TID, 'dismissed', '   ');
    expect(h.callFn.mock.calls).toEqual([
      ['resolveReport', { reportTargetId: TID, outcome: 'warned', note: '已提醒' }],
      ['resolveReport', { reportTargetId: TID, outcome: 'dismissed' }],
    ]);
  });
});

describe('回傳整理', () => {
  it('nextCursor 不是 40 碼 hex 一律當沒有下一頁；缺 display 的列丟掉', async () => {
    h.callFn.mockResolvedValueOnce({ items: [row(TID), { reportTargetId: CUR }], nextCursor: 'zzz' });
    const res = await listReportTargets('open', null);
    expect(res.items.map((r) => r.reportTargetId)).toEqual([TID]);
    expect(res.nextCursor).toBeNull();
    h.callFn.mockResolvedValueOnce({ items: [row(TID)], nextCursor: CUR });
    expect((await listReportTargets('open', null)).nextCursor).toBe(CUR);
  });

  it('形狀不對當 REPORT_FAILED', async () => {
    h.callFn.mockResolvedValueOnce(null);
    expect(await codeOf(listReportTargets('open', null))).toBe('REPORT_FAILED');
    h.callFn.mockResolvedValueOnce({ currentCycle: 1 });
    expect(await codeOf(listReportEntries(TID, null))).toBe('REPORT_FAILED');
  });
});

describe('錯誤只帶錯誤碼', () => {
  it('伺服器 details.code 照帶；權限與審查帳號收成 REPORT_FORBIDDEN；其他 REPORT_FAILED', async () => {
    h.callFn.mockRejectedValueOnce(new CallableError('functions/failed-precondition', 'REPORT_ALREADY_RESOLVED', { code: 'REPORT_ALREADY_RESOLVED' }));
    expect(await codeOf(resolveReport(TID, 'warned', ''))).toBe('REPORT_ALREADY_RESOLVED');
    h.callFn.mockRejectedValueOnce(new CallableError('functions/failed-precondition', 'REPORT_OUTCOME_MISMATCH', { code: 'REPORT_OUTCOME_MISMATCH' }));
    expect(await codeOf(resolveReport(TID, 'restricted', ''))).toBe('REPORT_OUTCOME_MISMATCH');
    h.callFn.mockRejectedValueOnce(new CallableError('permission-denied', 'REVIEWER_DENIED'));
    expect(await codeOf(listReportTargets('open', null))).toBe('REPORT_FORBIDDEN');
    h.callFn.mockRejectedValueOnce(new CallableError('functions/permission-denied', 'x'));
    expect(await codeOf(listReportTargets('open', null))).toBe('REPORT_FORBIDDEN');
    h.callFn.mockRejectedValueOnce(new Error('network'));
    expect(await codeOf(listReportEntries(TID, null))).toBe('REPORT_FAILED');
  });

  it('錯誤物件不帶原錯誤（訊息就是錯誤碼）', async () => {
    h.callFn.mockRejectedValueOnce(new CallableError('functions/internal', '某某人 的留言', { code: 'REPORT_FAILED' }));
    try {
      await listReportEntries(TID, null);
    } catch (err) {
      expect((err as Error).message).toBe('REPORT_FAILED');
      expect(Object.keys(err as object)).not.toContain('cause');
    }
  });
});

describe('重設暱稱與頭像（對 FC functions/moderation-profile-reset.js）', () => {
  it('只帶 reportTargetId；filesDeleted 明確為 true 才算刪完', async () => {
    h.callFn.mockResolvedValueOnce({ ok: true, filesDeleted: true });
    expect(await resetReportedProfile(TID)).toEqual({ filesDeleted: true });
    expect(h.callFn.mock.calls).toEqual([['resetReportedProfile', { reportTargetId: TID }]]);
    h.callFn.mockResolvedValueOnce({ ok: true, filesDeleted: false });
    expect(await resetReportedProfile(TID)).toEqual({ filesDeleted: false });
    h.callFn.mockResolvedValueOnce({ ok: true });
    expect(await resetReportedProfile(TID)).toEqual({ filesDeleted: false });
  });

  it('形狀不對當失敗；伺服器錯誤碼照帶', async () => {
    h.callFn.mockResolvedValueOnce(null);
    expect(await codeOf(resetReportedProfile(TID))).toBe('REPORT_FAILED');
    h.callFn.mockRejectedValueOnce(new CallableError('functions/failed-precondition', 'x', { code: 'RESET_NOT_ALLOWED' }));
    expect(await codeOf(resetReportedProfile(TID))).toBe('RESET_NOT_ALLOWED');
  });
});
