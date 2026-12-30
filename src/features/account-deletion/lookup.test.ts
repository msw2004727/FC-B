import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ callFn: vi.fn() }));
vi.mock('@/data/callables', () => ({ callFn: h.callFn }));

import { clearAccountLocalState, snapshotAccountLocalState } from '@/data/auth';
import {
  LOOKUP_STORE_KEY,
  checkDeletionNotice,
  clearRecord,
  forgetWithdrawn,
  formatCode,
  lookupStatus,
  normalizeCode,
  readRecord,
  rememberCase,
} from './lookup';

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 24, 12, 0).getTime();
const CODE = 'K7QM3XRP9TDH';
const view = (over: Record<string, unknown> = {}) => ({
  caseId: 'DR-1215-7KQ3',
  status: 'submitted' as const,
  canWithdraw: true,
  submittedAt: NOW - 8 * DAY,
  withdrawableUntil: NOW - DAY,
  dueAt: NOW + 22 * DAY,
  holdReason: null,
  statusCode: CODE,
  ...over,
});

beforeEach(() => {
  h.callFn.mockReset();
  localStorage.clear();
});

describe('查詢碼格式', () => {
  it('不分大小寫，忽略空白與連字號', () => {
    expect(normalizeCode(' k7qm-3xrp 9tdh ')).toBe(CODE);
    expect(normalizeCode('Ｋ７ＱＭ－３ＸＲＰ－９ＴＤＨ')).toBe(CODE);
    expect(formatCode(CODE)).toBe('K7QM-3XRP-9TDH');
  });
  it.each(['', 'K7QM', 'K7QM-3XRP-9TD', 'K7QM-3XRP-9TDHA', 'K7QM-3XRP-9TD0', 'K7QM-3XRP-9TDI', 'DR-1215-7KQ3', 'DR-12-15-7KQ3-AB'])(
    '格式不對：%s',
    (raw) => {
      expect(normalizeCode(raw)).toBeNull();
    },
  );
});

describe('查詢', () => {
  it('只送 { code }，五種回應各自對到畫面', async () => {
    h.callFn.mockResolvedValueOnce({ status: 'completed', completedAt: NOW });
    expect(await lookupStatus(CODE, NOW)).toEqual({ kind: 'completed', at: NOW });
    expect(h.callFn).toHaveBeenCalledWith('accountDeletionStatusLookup', { code: CODE });
    h.callFn.mockResolvedValueOnce({ status: 'pending', dueAt: NOW + DAY });
    expect(await lookupStatus(CODE, NOW)).toEqual({ kind: 'pending', at: NOW + DAY });
    h.callFn.mockResolvedValueOnce({ status: 'pending', dueAt: NOW - DAY });
    expect(await lookupStatus(CODE, NOW)).toEqual({ kind: 'overdue' });
    h.callFn.mockResolvedValueOnce({ status: 'not_found' });
    expect(await lookupStatus(CODE, NOW)).toEqual({ kind: 'notFound' });
    h.callFn.mockRejectedValueOnce({ details: { code: 'RATE_LIMITED' } });
    expect(await lookupStatus(CODE, NOW)).toEqual({ kind: 'rateLimited' });
  });
  it('期限當天還不算超過', async () => {
    h.callFn.mockResolvedValueOnce({ status: 'pending', dueAt: new Date(2026, 11, 24).getTime() });
    expect((await lookupStatus(CODE, NOW)).kind).toBe('pending');
  });
  it('INVALID_ARGUMENT 當查不到；連線失敗與看不懂的回應當連不上', async () => {
    h.callFn.mockRejectedValueOnce({ details: { code: 'INVALID_ARGUMENT' } });
    expect((await lookupStatus(CODE, NOW)).kind).toBe('notFound');
    h.callFn.mockRejectedValueOnce(new Error('offline'));
    expect((await lookupStatus(CODE, NOW)).kind).toBe('network');
    h.callFn.mockResolvedValueOnce({ status: 'completed' });
    expect((await lookupStatus(CODE, NOW)).kind).toBe('network');
  });
});

describe('本機紀錄', () => {
  it('寫入查詢碼、案號、期限；沒有查詢碼不寫', () => {
    rememberCase(view({ statusCode: undefined }), NOW);
    expect(localStorage.getItem(LOOKUP_STORE_KEY)).toBeNull();
    rememberCase(view(), NOW);
    expect(readRecord(NOW)).toEqual({ code: CODE, caseId: 'DR-1215-7KQ3', dueAt: NOW + 22 * DAY, submittedAt: NOW - 8 * DAY });
  });
  it('撤回只清同一案號的紀錄', () => {
    rememberCase(view(), NOW);
    forgetWithdrawn('DR-0101-AAAA', NOW);
    expect(readRecord(NOW)).not.toBeNull();
    forgetWithdrawn('DR-1215-7KQ3', NOW);
    expect(readRecord(NOW)).toBeNull();
  });
  it('期限後 90 天清掉；壞掉的內容清掉', () => {
    rememberCase(view(), NOW);
    expect(readRecord(NOW + 111 * DAY)).not.toBeNull();
    expect(readRecord(NOW + 113 * DAY)).toBeNull();
    expect(localStorage.getItem(LOOKUP_STORE_KEY)).toBeNull();
    localStorage.setItem(LOOKUP_STORE_KEY, '{壞');
    expect(readRecord(NOW)).toBeNull();
  });
  it('登出清資料與換帳號清資料都不掃掉它', () => {
    rememberCase(view(), NOW);
    expect(snapshotAccountLocalState().has(LOOKUP_STORE_KEY)).toBe(false);
    clearAccountLocalState();
    expect(localStorage.getItem(LOOKUP_STORE_KEY)).not.toBeNull();
  });
  it('本機儲存不能用：讀寫清都不丟錯', () => {
    const blocked = () => { throw new Error('denied'); };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
    expect(() => { rememberCase(view(), NOW); clearRecord(); forgetWithdrawn('x', NOW); }).not.toThrow();
    expect(readRecord(NOW)).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe('首頁自動查詢', () => {
  it('沒有紀錄或送出不到 7 天：不查', async () => {
    expect(await checkDeletionNotice(NOW)).toBeNull();
    rememberCase(view({ submittedAt: NOW - 6 * DAY }), NOW);
    expect(await checkDeletionNotice(NOW)).toBeNull();
    expect(h.callFn).not.toHaveBeenCalled();
  });
  it('一天最多查一次（含連不上），隔天再查', async () => {
    rememberCase(view(), NOW);
    h.callFn.mockRejectedValueOnce(new Error('offline'));
    expect(await checkDeletionNotice(NOW)).toBeNull();
    expect(await checkDeletionNotice(NOW + 3_600_000)).toBeNull();
    expect(h.callFn).toHaveBeenCalledTimes(1);
    h.callFn.mockResolvedValueOnce({ status: 'pending', dueAt: NOW + 22 * DAY });
    expect(await checkDeletionNotice(NOW + DAY)).toBeNull();
    expect(h.callFn).toHaveBeenCalledTimes(2);
    expect(readRecord(NOW)).not.toBeNull();
  });
  it('已完成：回完成日期，沒按知道了就繼續顯示且不再查', async () => {
    rememberCase(view(), NOW);
    h.callFn.mockResolvedValueOnce({ status: 'completed', completedAt: NOW - DAY });
    expect(await checkDeletionNotice(NOW)).toBe(NOW - DAY);
    expect(await checkDeletionNotice(NOW + 5 * DAY)).toBe(NOW - DAY);
    expect(h.callFn).toHaveBeenCalledTimes(1);
    expect(await checkDeletionNotice(NOW + 90 * DAY)).toBeNull();
    expect(localStorage.getItem(LOOKUP_STORE_KEY)).toBeNull();
  });
  it('查無紀錄：清掉', async () => {
    rememberCase(view(), NOW);
    h.callFn.mockResolvedValueOnce({ status: 'not_found' });
    expect(await checkDeletionNotice(NOW)).toBeNull();
    expect(localStorage.getItem(LOOKUP_STORE_KEY)).toBeNull();
  });
});
