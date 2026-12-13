import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  _resetBackGuardForTest,
  _resetHistoryTrackForTest,
  initBackGuard,
  isAuthRequiredRoute,
  markHistoryRoot,
  normalizeRoutePath,
  shouldInstallBootSentinel,
  stepsBackTo,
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

describe('歷史位置追蹤（賽事房子鈕）', () => {
  const idxOf = (): unknown => (history.state as Record<string, unknown> | null)?.['__fcbIdx'];

  afterEach(() => {
    _resetHistoryTrackForTest();
    history.replaceState(null, '', '/');
  });

  it('推入編下一格、取代沿用目前位置；合併 state 不蓋掉起點與哨兵', () => {
    history.replaceState({ source: 'sportshub', sentinel: true, __fcbRoot: true }, '', '/competitions/cup');
    trackHistoryEntry('/competitions/cup');
    const base = idxOf() as number;
    expect(base).toBe(history.length - 1);
    expect(history.state).toMatchObject({ sentinel: true, __fcbRoot: true });

    history.pushState(null, '', '/competitions/cup/staff');
    trackHistoryEntry('/competitions/cup/staff');
    expect(idxOf()).toBe(base + 1);

    history.replaceState(null, '', '/competitions/cup/my-matches');
    trackHistoryEntry('/competitions/cup/my-matches');
    expect(idxOf()).toBe(base + 1);

    history.pushState(null, '', '/competitions/cup/staff/assign');
    trackHistoryEntry('/competitions/cup/staff/assign');
    expect(idxOf()).toBe(base + 2);
    expect(stepsBackTo('/competitions/cup', '/competitions/cup/')).toBe(2);
    expect(stepsBackTo('/competitions/cup/my-matches', '/competitions/cup/')).toBe(1);
    // 被取代掉的人員頁那筆已不在路上
    expect(stepsBackTo('/competitions/cup/staff', '/competitions/cup/')).toBe(0);
  });

  it('中間夾了賽事以外的頁就不退；彈窗同網址紀錄（空格）可跨過；已編號的紀錄回來時沿用', () => {
    history.replaceState(null, '', '/competitions/cup');
    trackHistoryEntry('/competitions/cup');
    history.pushState(null, '', '/teams/t1');
    trackHistoryEntry('/teams/t1');
    history.pushState(null, '', '/competitions/cup/staff');
    trackHistoryEntry('/competitions/cup/staff');
    expect(stepsBackTo('/competitions/cup', '/competitions/cup/')).toBe(0);

    history.pushState(null, '', '/competitions/cup');
    trackHistoryEntry('/competitions/cup');
    history.pushState(null, '', '/competitions/cup/rules');
    trackHistoryEntry('/competitions/cup/rules');
    const rulesIdx = idxOf() as number;
    // 彈窗：推一筆同網址（複製 state），沒換頁所以不追蹤
    history.pushState({ ...(history.state as object), __overlay: 1 }, '', location.href);
    history.pushState(null, '', '/competitions/cup/staff');
    trackHistoryEntry('/competitions/cup/staff');
    expect(idxOf()).toBe(rulesIdx + 2);
    expect(stepsBackTo('/competitions/cup', '/competitions/cup/')).toBe(3);

    // 重新整理後記憶體清空：找不到就回 0（改走往前導頁）
    _resetHistoryTrackForTest();
    trackHistoryEntry('/competitions/cup/staff');
    expect(idxOf()).toBe(rulesIdx + 2);
    expect(stepsBackTo('/competitions/cup', '/competitions/cup/')).toBe(0);
  });

  it('退回後再推入編在退回那筆的下一格；退兩筆後取代沿用目前位置', async () => {
    const back = (n: number) => new Promise<void>((resolve) => {
      window.addEventListener('popstate', () => resolve(), { once: true });
      history.go(-n);
    });
    const visit = (path: string, replace = false) => {
      if (replace) history.replaceState(null, '', path);
      else history.pushState(null, '', path);
      trackHistoryEntry(path);
    };
    visit('/competitions/cup', true);
    const base = idxOf() as number;
    visit('/competitions/cup/staff');
    visit('/competitions/cup/staff/assign');
    await back(1);
    trackHistoryEntry('/competitions/cup/staff');
    expect(idxOf()).toBe(base + 1);
    visit('/competitions/cup/staff/invite');
    expect(idxOf()).toBe(base + 2);
    expect(stepsBackTo('/competitions/cup', '/competitions/cup/')).toBe(2);

    await back(2);
    trackHistoryEntry('/competitions/cup');
    visit('/tournaments', true);
    expect(idxOf()).toBe(base);
  });

  it('目前這筆沒編號時不退', () => {
    history.replaceState(null, '', '/competitions/cup/staff');
    expect(stepsBackTo('/competitions/cup', '/competitions/cup/')).toBe(0);
  });
});
