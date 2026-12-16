// 審查帳號（3b）：listReports／resolveReport 不在免守門與示範名單，callFn 在本機擋下、伺服器呼叫 0 次。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearMocks, registerMock, startRecording, stopRecording } from '@/data/callables';
import { noteReviewerAuthUid, rememberReviewerUid } from '@/data/reviewer-mode';
import { ReportCallError, listReportEntries, listReportTargets, resolveReport } from './reports-data';

const TID = 'c'.repeat(40);

describe('審查帳號呼叫檢舉後台', () => {
  const list = vi.fn(() => ({ items: [], nextCursor: null }));
  const resolve = vi.fn(() => ({ ok: true as const }));

  beforeEach(() => {
    localStorage.clear();
    registerMock('listReports', list as never);
    registerMock('resolveReport', resolve as never);
    rememberReviewerUid('rv-test');
    noteReviewerAuthUid('rv-test');
  });

  afterEach(() => {
    noteReviewerAuthUid(null);
    rememberReviewerUid(null);
    clearMocks();
  });

  it('列表、各筆、標記一律 REPORT_FORBIDDEN，不送出也不記錄', async () => {
    startRecording();
    for (const p of [listReportTargets('open', null), listReportEntries(TID, null), resolveReport(TID, 'dismissed', '')]) {
      await expect(p).rejects.toBeInstanceOf(ReportCallError);
      await expect(p).rejects.toMatchObject({ code: 'REPORT_FORBIDDEN' });
    }
    expect(stopRecording()).toEqual([]);
    expect(list).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
  });
});
