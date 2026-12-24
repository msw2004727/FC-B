import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { _resetLeavingForTest, holdForAppSignIn, holdForSignIn, mustDeferReload, SIGN_IN_HOLD_MS } from './leaving';

// iOS App 登入期間不自動重整。用 setSystemTime 只改時鐘、不推進計時器，模擬去 LINE 時網頁暫停。
const NOW = Date.UTC(2026, 11, 24, 6, 0, 0);
const MIN = 60_000;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  _resetLeavingForTest();
});
afterEach(() => {
  _resetLeavingForTest();
  vi.useRealTimers();
});

describe('App 登入記錄', () => {
  it.each([['1 秒', 1000], ['31 秒', 31_000], ['5 分鐘', 5 * MIN]])('%s後仍擋住', (_label, ms) => {
    holdForAppSignIn();
    vi.setSystemTime(NOW + ms);
    expect(mustDeferReload()).toBe(true);
  });

  it.each([['背景停 7 分鐘', 7 * MIN], ['時鐘往後跳一天', 24 * 60 * MIN], ['時鐘往回調', -1000]])(
    '%s：放開，之後時鐘回來也不會再擋', (_label, ms) => {
      holdForAppSignIn();
      vi.setSystemTime(NOW + ms);
      expect(mustDeferReload()).toBe(false);
      vi.setSystemTime(NOW + 1000);
      expect(mustDeferReload()).toBe(false);
    });

  it('呼叫放開就立刻放開；舊的放開函式不影響新的一次', () => {
    const first = holdForAppSignIn();
    const second = holdForAppSignIn();
    first();
    expect(mustDeferReload()).toBe(true);
    second();
    expect(mustDeferReload()).toBe(false);
  });
});

describe('和一般登入的 30 秒互不影響', () => {
  it('一般登入先放開：App 記錄仍擋住', () => {
    holdForAppSignIn();
    holdForSignIn()();
    expect(mustDeferReload()).toBe(true);
  });

  it('App 記錄先放開：一般登入仍擋住', () => {
    const release = holdForAppSignIn();
    holdForSignIn();
    release();
    expect(mustDeferReload()).toBe(true);
  });

  it('一般網頁登入仍是 30 秒', () => {
    holdForSignIn();
    vi.advanceTimersByTime(SIGN_IN_HOLD_MS - 1);
    expect(mustDeferReload()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(mustDeferReload()).toBe(false);
    expect(SIGN_IN_HOLD_MS).toBe(30_000);
  });
});
