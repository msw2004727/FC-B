import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  _resetBackGuardForTest,
  _resetHistoryTrackForTest,
  initBackGuard,
  isAuthRequiredRoute,
  markHistoryRoot,
  normalizeRoutePath,
  shouldInstallBootSentinel,
  trackHistoryEntry,
} from './back-guard';

function setUserAgent(ua: string): void {
  Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true });
}

describe('back-guard（M-034、M-037、M-045、M-046）', () => {
  const originalUa = navigator.userAgent;

  afterEach(() => {
    _resetBackGuardForTest();
    setUserAgent(originalUa);
    history.replaceState(null, '', '/');
    vi.restoreAllMocks();
  });

  it('需要登入的頁面照 A AUTH_REQUIRED_PAGES（個人、訊息）', () => {
    expect(isAuthRequiredRoute('/profile')).toBe(true);
    expect(isAuthRequiredRoute('/inbox?tab=1')).toBe(true);
    expect(isAuthRequiredRoute('page-messages')).toBe(true);
    expect(isAuthRequiredRoute('/profile/abc')).toBe(false);
    expect(isAuthRequiredRoute('/activities')).toBe(false);
  });

  it('normalizeRoutePath 去掉查詢與錨點', () => {
    expect(normalizeRoutePath('/teams?x=1#a')).toBe('/teams');
    expect(normalizeRoutePath('')).toBe('/');
    expect(normalizeRoutePath('teams')).toBe('/teams');
  });

  it('markHistoryRoot 保留原本的 state 並加上起點標記', () => {
    history.replaceState({ keep: 1 }, '', '/activities');
    markHistoryRoot();
    expect(history.state).toEqual({ keep: 1, __fcbRoot: true });
    expect(location.pathname).toBe('/activities');
  });

  it('一般瀏覽器不裝哨兵，只標記起點', () => {
    setUserAgent('Mozilla/5.0 (Windows NT 10.0) Chrome/130');
    const push = vi.spyOn(history, 'pushState');
    history.replaceState(null, '', '/events/e1');
    const stop = initBackGuard();
    expect(push).not.toHaveBeenCalled();
    expect(history.state).toEqual({ __fcbRoot: true });
    stop();
  });

  it('LINE 內照 A 雙寫：第一筆改成首頁哨兵，再推回目前頁；退到哨兵時補推一筆', () => {
    setUserAgent('Mozilla/5.0 (iPhone) Line/14.0.0');
    expect(shouldInstallBootSentinel()).toBe(true);
    history.replaceState(null, '', '/events/e1');
    const replace = vi.spyOn(history, 'replaceState');
    const push = vi.spyOn(history, 'pushState');
    const stop = initBackGuard();
    expect(replace.mock.calls[0]?.[0]).toEqual({ source: 'sportshub', sentinel: true });
    expect(replace.mock.calls[0]?.[2]).toBe('/');
    expect(push.mock.calls[0]?.[2]).toContain('/events/e1');

    window.dispatchEvent(
      new PopStateEvent('popstate', { state: { source: 'sportshub', sentinel: true } }),
    );
    expect(push).toHaveBeenCalledTimes(2);
    expect(push.mock.calls[1]?.[0]).toEqual({ source: 'sportshub', sentinel: true });

    window.dispatchEvent(new PopStateEvent('popstate', { state: { other: true } }));
    expect(push).toHaveBeenCalledTimes(2);
    stop();
  });
});

describe('LINE 內建瀏覽器哨兵與歷史位置編號（顧問 §3.1655）', () => {
  const originalUa = navigator.userAgent;
  const state = () => (history.state ?? {}) as Record<string, unknown>;

  afterEach(() => {
    _resetBackGuardForTest();
    _resetHistoryTrackForTest();
    setUserAgent(originalUa);
    history.replaceState(null, '', '/');
  });

  it('開站雙寫後第一筆（推回的目前頁）編在最後一格，哨兵與起點標記都留著；退到哨兵補推後沿用同一格', async () => {
    setUserAgent('Mozilla/5.0 (iPhone) Line/14.0.0');
    history.pushState(null, '', '/competitions/cup/staff');
    const lenBefore = history.length;
    const stop = initBackGuard();
    trackHistoryEntry('/competitions/cup/staff');
    // 雙寫：目前這筆改成首頁哨兵，再推回目前頁，所以多一筆
    expect(history.length).toBe(lenBefore + 1);
    expect(state()['__fcbIdx']).toBe(history.length - 1);
    expect(state()['__fcbRoot']).toBe(true);
    const pageIdx = state()['__fcbIdx'];

    // 實體返回退到哨兵：哨兵監聽補推一筆哨兵（砍掉原本的頁），之後換頁追蹤照常
    await new Promise<void>((resolve) => {
      window.addEventListener('popstate', () => resolve(), { once: true });
      history.back();
    });
    expect(location.pathname).toBe('/');
    expect(state()['sentinel']).toBe(true);
    trackHistoryEntry('/');
    expect(history.length).toBe(lenBefore + 1);
    expect(state()['__fcbIdx']).toBe(pageIdx);
    expect(state()['sentinel']).toBe(true);
    expect(state()['source']).toBe('sportshub');
    stop();
  });
});
