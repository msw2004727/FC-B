// 查詢碼不得出現在網址、使用次數統計、錯誤紀錄與主控台。走真的 callFn 與統計排隊，只假掉 Firebase。
import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureFeatureLocale, setLocale } from '@/i18n/i18n';

const h = vi.hoisted(() => ({ callable: vi.fn(), report: vi.fn(), tallied: [] as unknown[] }));

vi.mock('firebase/functions', () => ({ getFunctions: () => ({}), httpsCallable: () => h.callable }));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ functions: {} }), shouldUseEmulator: () => false }));
vi.mock('@/core/error-report', () => ({ reportClientError: h.report, installErrorReporter: () => undefined }));
vi.mock('@/core/tally-rt', () => ({
  boot: async (_deps: unknown, queued: unknown[]) => {
    h.tallied.push(...queued);
    return { push: (item: unknown) => h.tallied.push(item) };
  },
}));
vi.mock('@/data/reviewer-mode', () => ({ isReviewerMode: () => false, isReviewerExpectedDenial: () => false }));
vi.mock('@/data/auth', () => ({ signIn: async () => undefined }));
vi.mock('@/features/profile/data/viewer', () => ({ useViewer: () => ({ uid: null, authPending: false }) }));

import { hurryTally, startTally } from '@/core/tally';
import AccountDeletionPage from './pages/AccountDeletionPage';

const CODE = 'K7QM3XRP9TDH';
const LEAK = /K7QM.?3XRP.?9TDH/i;
const logs: unknown[][] = [];

beforeEach(async () => {
  vi.stubEnv('VITE_CALLABLE_MODE', 'live');
  logs.length = 0;
  h.tallied.length = 0;
  h.report.mockReset();
  localStorage.clear();
  sessionStorage.clear();
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { logs.push(args); });
  }
  await setLocale('zh-TW');
  await ensureFeatureLocale('account-deletion');
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const dump = (value: unknown): string =>
  JSON.stringify(value, (_k, v) => (v instanceof Error ? `${v.message} ${v.stack} ${JSON.stringify({ ...v })}` : v));

describe('查詢碼不外洩', () => {
  it('成功與各種失敗之後，網址、統計、錯誤紀錄、主控台、儲存都找不到', async () => {
    vi.stubEnv('PROD', true);
    const real = location;
    vi.stubGlobal('location', { hostname: 'toosterx.com', href: real.href, search: '', pathname: '/account/delete' });
    startTally({ roleOf: () => null, firstRun: () => false });
    hurryTally();
    // 等統計的延後檔接手（開機事件排進來就代表接好了）。
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.stubEnv('VITE_CALLABLE_MODE', 'live');

    render(<AccountDeletionPage />);
    const input = document.querySelector('.ad-lookup input') as HTMLInputElement;
    await act(async () => { fireEvent.input(input, { target: { value: CODE } }); });
    const replies = [
      () => Promise.resolve({ data: { status: 'not_found' } }),
      () => Promise.reject(Object.assign(new Error('internal'), { code: 'functions/internal' })),
      () => Promise.reject(Object.assign(new Error('slow'), { code: 'functions/resource-exhausted', details: { code: 'RATE_LIMITED' } })),
    ];
    for (const reply of replies) {
      h.callable.mockImplementationOnce(reply);
      await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
      await vi.waitFor(() => expect(document.querySelector('.ad-lookup [aria-busy="true"]')).toBeNull());
    }
    await vi.waitFor(() => expect(h.tallied.length).toBeGreaterThanOrEqual(3));

    expect(h.callable).toHaveBeenCalledTimes(3);
    expect(dump(h.tallied)).not.toMatch(LEAK);
    expect(dump(h.report.mock.calls)).not.toMatch(LEAK);
    expect(dump(logs)).not.toMatch(LEAK);
    expect(location.href).not.toMatch(LEAK);
    expect(dump([{ ...localStorage }, { ...sessionStorage }, history.state])).not.toMatch(LEAK);
    expect(document.querySelector('.ad-lookup form[action]')).toBeNull();
    expect(input.getAttribute('name')).toBeNull();
  });
});
