// 審查帳號（3b）：§3.2002 起 callFn 不在本機攔截，listReports／resolveReport 照常送出；伺服器回 REVIEWER_DENIED 時收成 REPORT_FORBIDDEN。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearMocks, registerMock } from '@/data/callables';
import { noteReviewerAuthUid, rememberReviewerUid } from '@/data/reviewer-mode';
import { ReportCallError, listReportEntries, listReportTargets, resolveReport } from './reports-data';

const TID = 'c'.repeat(40);

describe('審查帳號呼叫檢舉後台', () => {
  const denied = (): never => {
    throw Object.assign(new Error('REVIEWER_DENIED'), { code: 'functions/permission-denied' });
  };
  const list = vi.fn(denied);
  const resolve = vi.fn(denied);

  beforeEach(() => {
    vi.stubEnv('VITE_CALLABLE_MODE', 'mock');
    localStorage.clear();
    list.mockClear();
    resolve.mockClear();
    registerMock('listReports', list as never);
    registerMock('resolveReport', resolve as never);
    rememberReviewerUid('rv-test');
    noteReviewerAuthUid('rv-test');
  });

  afterEach(() => {
    noteReviewerAuthUid(null);
    rememberReviewerUid(null);
    clearMocks();
    vi.unstubAllEnvs();
  });

  it('伺服器回 REVIEWER_DENIED：列表、各筆、標記一律 REPORT_FORBIDDEN', async () => {
    for (const p of [listReportTargets('open', null), listReportEntries(TID, null), resolveReport(TID, 'dismissed', '')]) {
      await expect(p).rejects.toBeInstanceOf(ReportCallError);
      await expect(p).rejects.toMatchObject({ code: 'REPORT_FORBIDDEN' });
    }
    expect(list).toHaveBeenCalledTimes(2);
    expect(resolve).toHaveBeenCalledTimes(1);
  });
});
