import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest';

const mockIsTallyLoading = vi.hoisted(() => vi.fn(() => false));
const mockShowChunkFailurePrompt = vi.hoisted(() => vi.fn());
const mockShowReloadBusyToast = vi.hoisted(() => vi.fn());
const mockCanReloadAfterChunkFailure = vi.hoisted(() => vi.fn(() => ({ safe: true })));
const mockEvaluateReloadSafety = vi.hoisted(() => vi.fn((..._args: unknown[]) => ({ safe: true })));
const mockRefreshThenReload = vi.hoisted(() => vi.fn());

vi.mock('./tally', () => ({
  isTallyLoading: () => mockIsTallyLoading(),
}));

vi.mock('./reload-safety', () => ({
  showChunkFailurePrompt: (...a: unknown[]) => mockShowChunkFailurePrompt(...a),
  showReloadBusyToast: (...a: unknown[]) => mockShowReloadBusyToast(...a),
  canReloadAfterChunkFailure: () => mockCanReloadAfterChunkFailure(),
  evaluateReloadSafety: (...a: unknown[]) => mockEvaluateReloadSafety(...a),
}));

vi.mock('./refresh-reload', () => ({
  refreshThenReload: (...a: unknown[]) => mockRefreshThenReload(...a),
  AUTO_REFRESH_TIMEOUT_MS: 10_000,
  REFRESH_TIMEOUT_MS: 3000,
}));

import { installChunkReloadGuard, _resetChunkReloadGuardForTest, RELOAD_AT_KEY } from './chunk-reload';
import { beginRouteLoad } from './route-load-pending';

function dispatchPreloadError(payload: unknown, withPayload = true): Event {
  const ev = new Event('vite:preloadError', { cancelable: true });
  if (withPayload) (ev as Event & { payload?: unknown }).payload = payload;
  window.dispatchEvent(ev);
  return ev;
}

describe('core/chunk-reload — 統計檔例外', () => {
  beforeAll(() => {
    installChunkReloadGuard();
  });

  beforeEach(() => {
    _resetChunkReloadGuardForTest();
    sessionStorage.clear();
    localStorage.clear();
    mockIsTallyLoading.mockReset();
    mockIsTallyLoading.mockReturnValue(false);
    mockShowChunkFailurePrompt.mockReset();
    mockShowReloadBusyToast.mockReset();
    mockCanReloadAfterChunkFailure.mockReset();
    mockCanReloadAfterChunkFailure.mockReturnValue({ safe: true });
    mockEvaluateReloadSafety.mockReset();
    mockEvaluateReloadSafety.mockReturnValue({ safe: true });
    mockRefreshThenReload.mockReset();
  });

  afterEach(() => {
    _resetChunkReloadGuardForTest();
    sessionStorage.clear();
  });

  it('統計檔下載中、沒有路由載入、訊息含 tally-rt → 略過（不 preventDefault、不重整、不提示）', () => {
    mockIsTallyLoading.mockReturnValue(true);

    const ev = dispatchPreloadError(new Error('/assets/tally-rt-AbCd1234.js'));

    expect(ev.defaultPrevented).toBe(false);
    expect(mockRefreshThenReload).not.toHaveBeenCalled();
    expect(mockShowChunkFailurePrompt).not.toHaveBeenCalled();
    expect(mockShowReloadBusyToast).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(RELOAD_AT_KEY)).toBeNull();
  });

  it('訊息沒有檔名（Importing a module script failed.）→ 略過', () => {
    mockIsTallyLoading.mockReturnValue(true);

    const ev = dispatchPreloadError(new Error('Importing a module script failed.'));

    expect(ev.defaultPrevented).toBe(false);
    expect(mockRefreshThenReload).not.toHaveBeenCalled();
    expect(mockShowChunkFailurePrompt).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(RELOAD_AT_KEY)).toBeNull();
  });

  it('payload 不存在 → 略過', () => {
    mockIsTallyLoading.mockReturnValue(true);

    const ev = dispatchPreloadError(undefined, false);

    expect(ev.defaultPrevented).toBe(false);
    expect(mockRefreshThenReload).not.toHaveBeenCalled();
    expect(mockShowChunkFailurePrompt).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(RELOAD_AT_KEY)).toBeNull();
  });

  it.each(['/assets/Foo-AbCd1234.js', '/assets/Foo-AbCd1234.css'])(
    '訊息是別的檔（%s）→ 照原流程處理',
    (msg) => {
      mockIsTallyLoading.mockReturnValue(true);

      const ev = dispatchPreloadError(new Error(msg));

      expect(ev.defaultPrevented).toBe(true);
      expect(mockRefreshThenReload).toHaveBeenCalledTimes(1);
      expect(sessionStorage.getItem(RELOAD_AT_KEY)).not.toBeNull();
    },
  );

  it('有路由正在載入 → 照原流程', () => {
    mockIsTallyLoading.mockReturnValue(true);
    const endRoute = beginRouteLoad();
    try {
      const ev = dispatchPreloadError(new Error('/assets/tally-rt-AbCd1234.js'));
      expect(ev.defaultPrevented).toBe(true);
      expect(mockRefreshThenReload).toHaveBeenCalledTimes(1);
    } finally {
      endRoute();
    }
  });

  it('統計檔沒在下載 → 照原流程', () => {
    mockIsTallyLoading.mockReturnValue(false);

    const ev = dispatchPreloadError(new Error('/assets/tally-rt-AbCd1234.js'));

    expect(ev.defaultPrevented).toBe(true);
    expect(mockRefreshThenReload).toHaveBeenCalledTimes(1);
  });

  it('本頁已排重整後再來統計檔失敗 → 照舊 preventDefault', () => {
    mockIsTallyLoading.mockReturnValue(false);
    const ev1 = dispatchPreloadError(new Error('/assets/Foo-AbCd1234.js'));
    expect(ev1.defaultPrevented).toBe(true);
    expect(sessionStorage.getItem(RELOAD_AT_KEY)).not.toBeNull();

    mockIsTallyLoading.mockReturnValue(true);
    const ev2 = dispatchPreloadError(new Error('/assets/tally-rt-AbCd1234.js'));
    expect(ev2.defaultPrevented).toBe(true);
  });
});
