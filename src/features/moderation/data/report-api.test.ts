import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  callFn: vi.fn(),
  reviewer: false,
  demo: vi.fn(),
}));
vi.mock('@/data/callables', () => ({ callFn: mocks.callFn, registerMock: vi.fn() }));
vi.mock('@/data/reviewer-mode', () => ({
  isReviewerMode: () => mocks.reviewer,
  showReviewerDemo: mocks.demo,
}));

import { REPORT_REASONS_CONTENT, REPORT_REASONS_PEOPLE } from '@/data/contract/callables';
import {
  REPORT_CALL_TIMEOUT_MS,
  ReportError,
  buildReportRequest,
  canSubmitReport,
  detailLength,
  reasonsFor,
  reportErrorKey,
  sendReport,
  toReportError,
} from './report-api';
import type { ReportTarget } from './report-api';

beforeEach(() => {
  mocks.callFn.mockReset();
  mocks.demo.mockReset();
  mocks.demo.mockResolvedValue(undefined);
  mocks.reviewer = false;
});

describe('reasonsFor', () => {
  it('活動與俱樂部用 CONTENT，其餘用 PEOPLE，且各 6 項', () => {
    expect(reasonsFor('event')).toBe(REPORT_REASONS_CONTENT);
    expect(reasonsFor('team')).toBe(REPORT_REASONS_CONTENT);
    for (const t of ['user', 'pmPeer', 'comment', 'reply'] as const) {
      expect(reasonsFor(t)).toBe(REPORT_REASONS_PEOPLE);
    }
    expect(REPORT_REASONS_PEOPLE).toHaveLength(6);
    expect(REPORT_REASONS_CONTENT).toHaveLength(6);
    expect([...REPORT_REASONS_PEOPLE]).toEqual([
      'harassment',
      'spam',
      'inappropriate',
      'impersonation',
      'privacy',
      'other',
    ]);
    expect([...REPORT_REASONS_CONTENT]).toEqual([
      'fake',
      'spam',
      'inappropriate',
      'impersonation',
      'privacy',
      'other',
    ]);
  });
});

describe('buildReportRequest', () => {
  it('六種類型各只帶必要 key', () => {
    const cases: Array<{ target: ReportTarget; keys: string[] }> = [
      { target: { targetType: 'user', uid: 'U1' }, keys: ['reason', 'targetType', 'uid'] },
      { target: { targetType: 'pmPeer', uid: 'U1' }, keys: ['reason', 'targetType', 'uid'] },
      {
        target: { targetType: 'comment', eventId: 'E1', commentId: 'C1' },
        keys: ['commentId', 'eventId', 'reason', 'targetType'],
      },
      {
        target: { targetType: 'reply', eventId: 'E1', commentId: 'C1', replyId: 'R1' },
        keys: ['commentId', 'eventId', 'reason', 'replyId', 'targetType'],
      },
      { target: { targetType: 'event', eventId: 'E1' }, keys: ['eventId', 'reason', 'targetType'] },
      { target: { targetType: 'team', teamId: 'T1' }, keys: ['reason', 'targetType', 'teamId'] },
    ];
    for (const c of cases) {
      const req = buildReportRequest(c.target, 'spam', '');
      expect(Object.keys(req).sort()).toEqual(c.keys);
    }
  });

  it('detail 空白不帶、有字時 trim', () => {
    const target: ReportTarget = { targetType: 'user', uid: 'U1' };
    const blank = buildReportRequest(target, 'spam', '   ');
    expect('detail' in blank).toBe(false);
    const withDetail = buildReportRequest(target, 'spam', '  hello  ');
    expect(withDetail.detail).toBe('hello');
  });
});

describe('canSubmitReport', () => {
  it('必填與長度規則', () => {
    expect(canSubmitReport(null, '')).toBe(false);
    expect(canSubmitReport('other', '')).toBe(false);
    expect(canSubmitReport('other', '   ')).toBe(false);
    expect(canSubmitReport('other', 'x')).toBe(true);
    expect(canSubmitReport('spam', '')).toBe(true);
    expect(canSubmitReport('spam', 'a'.repeat(301))).toBe(false);
    expect(canSubmitReport('spam', 'a'.repeat(300))).toBe(true);
    const emoji300 = '😀'.repeat(300);
    expect(detailLength(emoji300)).toBe(300);
    expect(canSubmitReport('spam', emoji300)).toBe(true);
    expect(canSubmitReport('spam', '😀'.repeat(301))).toBe(false);
  });
});

describe('sendReport', () => {
  const target: ReportTarget = { targetType: 'comment', eventId: 'E1', commentId: 'C1' };

  it('成功回 ok 且 callFn 參數正確', async () => {
    mocks.callFn.mockResolvedValue({ ok: true });
    await expect(sendReport(target, 'harassment', '  bad  ')).resolves.toBe('ok');
    expect(mocks.callFn).toHaveBeenCalledWith(
      'submitReport',
      { targetType: 'comment', eventId: 'E1', commentId: 'C1', reason: 'harassment', detail: 'bad' },
      { timeout: REPORT_CALL_TIMEOUT_MS },
    );
  });

  it('回傳形狀錯 → INTERNAL', async () => {
    mocks.callFn.mockResolvedValue({ ok: false });
    await expect(sendReport(target, 'spam', '')).rejects.toMatchObject({ code: 'INTERNAL' });
    mocks.callFn.mockResolvedValue(null);
    await expect(sendReport(target, 'spam', '')).rejects.toMatchObject({ code: 'INTERNAL' });
  });

  it('伺服器錯誤碼對應', async () => {
    const maps: Array<[unknown, string]> = [
      [{ details: { code: 'REPORT_INVALID' } }, 'REPORT_INVALID'],
      [{ details: { code: 'REPORT_TARGET_NOT_FOUND' } }, 'REPORT_TARGET_NOT_FOUND'],
      [{ details: { code: 'REPORT_SELF' } }, 'REPORT_SELF'],
      [{ details: { code: 'REPORT_RATE_LIMITED' } }, 'REPORT_RATE_LIMITED'],
      [{ details: { code: 'REPORTS_PAUSED' } }, 'REPORTS_PAUSED'],
    ];
    for (const [err, code] of maps) {
      mocks.callFn.mockRejectedValue(err);
      await expect(sendReport(target, 'spam', '')).rejects.toMatchObject({ code });
    }
  });

  it('審查模式比照一般會員送出檢舉、不跳示範（§3.2002）', async () => {
    mocks.reviewer = true;
    mocks.callFn.mockResolvedValue({ ok: true });
    await expect(sendReport(target, 'spam', '')).resolves.toBe('ok');
    expect(mocks.callFn).toHaveBeenCalledTimes(1);
    expect(mocks.demo).not.toHaveBeenCalled();
  });
});

describe('toReportError', () => {
  it('各錯誤碼與前綴對應', () => {
    const cases: Array<[unknown, string]> = [
      [{ details: { code: 'REPORT_INVALID' } }, 'REPORT_INVALID'],
      [{ details: { code: 'REPORT_TARGET_NOT_FOUND' } }, 'REPORT_TARGET_NOT_FOUND'],
      [{ details: { code: 'REPORT_SELF' } }, 'REPORT_SELF'],
      [{ details: { code: 'REPORT_RATE_LIMITED' } }, 'REPORT_RATE_LIMITED'],
      [{ details: { code: 'REPORTS_PAUSED' } }, 'REPORTS_PAUSED'],
      [{ details: { code: 'REPORT_FAILED' } }, 'INTERNAL'],
      [{ code: 'functions/deadline-exceeded' }, 'TIMEOUT'],
      [{ code: 'functions/unauthenticated' }, 'UNAUTHENTICATED'],
      [new Error('boom'), 'INTERNAL'],
    ];
    for (const [err, code] of cases) {
      expect(toReportError(err).code).toBe(code);
    }
  });

  it('已是 ReportError 原樣回', () => {
    const e = new ReportError('REPORT_SELF');
    expect(toReportError(e)).toBe(e);
  });
});

describe('reportErrorKey', () => {
  it('對應字典 key', () => {
    expect(reportErrorKey('REPORT_INVALID')).toBe('err.invalid');
    expect(reportErrorKey('REPORT_TARGET_NOT_FOUND')).toBe('err.notFound');
    expect(reportErrorKey('REPORT_SELF')).toBe('err.self');
    expect(reportErrorKey('REPORT_RATE_LIMITED')).toBe('err.rate');
    expect(reportErrorKey('REPORTS_PAUSED')).toBe('err.paused');
    expect(reportErrorKey('TIMEOUT')).toBe('err.report');
    expect(reportErrorKey('INTERNAL')).toBe('err.report');
    expect(reportErrorKey('UNAUTHENTICATED')).toBe('err.report');
  });
});
