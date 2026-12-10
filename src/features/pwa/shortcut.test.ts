// 加到手機桌面：網址參數判斷、本機紀錄、首頁卡片出現條件、能否加入（LIFF）與呼叫參數。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sdk = {
  isInClient: vi.fn(() => true),
  isApiAvailable: vi.fn((_name: string) => true),
  createShortcutOnHomeScreen: vi.fn(async (_p: { url: string }) => undefined),
};
const ensureLiffInit = vi.fn(async () => sdk);
vi.mock('@/data/liff-init', () => ({ ensureLiffInit: () => ensureLiffInit() }));

import {
  SHORTCUT_STORE_KEY,
  isShortcutLaunch,
  readShortcutStore,
  recordShortcutLaunch,
  stripShortcutParam,
  writeShortcutStore,
} from './shortcut-launch';
import {
  SHORTCUT_REMIND_MS,
  _resetShortcutForTest,
  canCreateShortcut,
  createHomeShortcut,
  dismissHomeCard,
  homeCardAllowedNow,
  knownCanCreateShortcut,
  shortcutUrl,
  shouldShowHomeCard,
} from './shortcut';
import { LINE_SHARE_ORIGIN } from '@/ui/mini-app-share-url';

const MINI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/26.1.0 LIFF';
const LINE_CHAT = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/26.1.0';
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
const DAY = 86_400_000;
const NOW = 1_780_000_000_000;

beforeEach(() => {
  localStorage.clear();
  _resetShortcutForTest();
  ensureLiffInit.mockClear();
  ensureLiffInit.mockImplementation(async () => sdk);
  sdk.isInClient.mockReset().mockReturnValue(true);
  sdk.isApiAvailable.mockReset().mockReturnValue(true);
  sdk.createShortcutOnHomeScreen.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('isShortcutLaunch', () => {
  it('網址直接帶 fcbLaunch=shortcut', () => {
    expect(isShortcutLaunch('?fcbLaunch=shortcut')).toBe(true);
    expect(isShortcutLaunch('?a=1&fcbLaunch=shortcut')).toBe(true);
  });
  it('包在 LINE 第一次導向的 liff.state 裡（編碼過）', () => {
    expect(isShortcutLaunch(`?liff.state=${encodeURIComponent('?fcbLaunch=shortcut')}`)).toBe(true);
    expect(isShortcutLaunch(`?liff.state=${encodeURIComponent('/?x=1&fcbLaunch=shortcut')}`)).toBe(true);
  });
  it('其他網址不算：一般開啟、分享活動、值不同、參數名不同', () => {
    expect(isShortcutLaunch('')).toBe(false);
    expect(isShortcutLaunch(`?liff.state=${encodeURIComponent('?event=abc')}`)).toBe(false);
    expect(isShortcutLaunch('?fcbLaunch=share')).toBe(false);
    expect(isShortcutLaunch('?from=shortcut')).toBe(false);
    expect(isShortcutLaunch('?liff.state=fcbLaunch%3Dshortcut')).toBe(false);
  });
});

describe('本機紀錄', () => {
  it('從捷徑開啟才記時間；其他開啟不寫', () => {
    expect(recordShortcutLaunch('?event=1', NOW)).toBe(false);
    expect(localStorage.getItem(SHORTCUT_STORE_KEY)).toBeNull();
    expect(recordShortcutLaunch('?fcbLaunch=shortcut', NOW)).toBe(true);
    expect(readShortcutStore()).toEqual({ launchedAt: NOW });
  });
  it('寫入保留另一個欄位', () => {
    writeShortcutStore({ dismissedAt: 5 });
    recordShortcutLaunch('?fcbLaunch=shortcut', NOW);
    expect(readShortcutStore()).toEqual({ dismissedAt: 5, launchedAt: NOW });
  });
  it('記完後拿掉網址參數；還在 liff.state 裡時不動', () => {
    expect(stripShortcutParam('https://toosterx.com/?fcbLaunch=shortcut')).toBe('/');
    expect(stripShortcutParam('https://toosterx.com/?a=1&fcbLaunch=shortcut#x')).toBe('/?a=1#x');
    expect(stripShortcutParam(`https://toosterx.com/?liff.state=${encodeURIComponent('?fcbLaunch=shortcut')}`)).toBeNull();
    expect(stripShortcutParam('https://toosterx.com/?event=1')).toBeNull();
  });
  it('壞資料當沒有紀錄', () => {
    localStorage.setItem(SHORTCUT_STORE_KEY, '{bad');
    expect(readShortcutStore()).toEqual({});
    localStorage.setItem(SHORTCUT_STORE_KEY, JSON.stringify({ dismissedAt: 'x', launchedAt: null }));
    expect(readShortcutStore()).toEqual({});
  });
});

describe('shouldShowHomeCard', () => {
  it('沒有紀錄：顯示', () => {
    expect(shouldShowHomeCard({}, NOW)).toBe(true);
  });
  it('按過 ×：30 天內不顯示，滿 30 天再出現（站長 12-01）', () => {
    expect(shouldShowHomeCard({ dismissedAt: NOW - 1 }, NOW)).toBe(false);
    expect(shouldShowHomeCard({ dismissedAt: NOW - SHORTCUT_REMIND_MS + 1 }, NOW)).toBe(false);
    expect(shouldShowHomeCard({ dismissedAt: NOW - SHORTCUT_REMIND_MS }, NOW)).toBe(true);
    expect(shouldShowHomeCard({ dismissedAt: NOW - 400 * DAY }, NOW)).toBe(true);
  });
  it('× 與從捷徑開過同時有紀錄：任一條還在 30 天內就不顯示，兩條都過了才顯示', () => {
    expect(shouldShowHomeCard({ dismissedAt: NOW - 40 * DAY, launchedAt: NOW - 5 * DAY }, NOW)).toBe(false);
    expect(shouldShowHomeCard({ dismissedAt: NOW - 5 * DAY, launchedAt: NOW - 40 * DAY }, NOW)).toBe(false);
    expect(shouldShowHomeCard({ dismissedAt: NOW - 5 * DAY, launchedAt: NOW - 5 * DAY }, NOW)).toBe(false);
    expect(shouldShowHomeCard({ dismissedAt: NOW - 40 * DAY, launchedAt: NOW - 31 * DAY }, NOW)).toBe(true);
  });
  it('從捷徑開過：30 天內不顯示，滿 30 天再出現', () => {
    expect(shouldShowHomeCard({ launchedAt: NOW - 1 }, NOW)).toBe(false);
    expect(shouldShowHomeCard({ launchedAt: NOW - SHORTCUT_REMIND_MS + 1 }, NOW)).toBe(false);
    expect(shouldShowHomeCard({ launchedAt: NOW - SHORTCUT_REMIND_MS }, NOW)).toBe(true);
  });
  it('紀錄時間在未來（時鐘被調回）：視為無效、照常顯示', () => {
    expect(shouldShowHomeCard({ launchedAt: NOW + 5 * DAY }, NOW)).toBe(true);
    expect(shouldShowHomeCard({ dismissedAt: NOW + 5 * DAY }, NOW)).toBe(true);
  });
  it('homeCardAllowedNow／dismissHomeCard 讀寫同一份紀錄', () => {
    expect(homeCardAllowedNow(NOW)).toBe(true);
    dismissHomeCard(NOW);
    expect(homeCardAllowedNow(NOW + DAY)).toBe(false);
    expect(homeCardAllowedNow(NOW + SHORTCUT_REMIND_MS)).toBe(true);
  });
});

describe('canCreateShortcut', () => {
  it('一般瀏覽器、LINE 聊天室內建瀏覽器：false，不載 LIFF', async () => {
    await expect(canCreateShortcut(SAFARI)).resolves.toBe(false);
    await expect(canCreateShortcut(LINE_CHAT)).resolves.toBe(false);
    expect(ensureLiffInit).not.toHaveBeenCalled();
  });
  it('MINI App 內且 API 可用：true；同一次開站只問一次；判斷完同步讀得到', async () => {
    expect(knownCanCreateShortcut(MINI)).toBe(false);
    await expect(canCreateShortcut(MINI)).resolves.toBe(true);
    expect(knownCanCreateShortcut(MINI)).toBe(true);
    expect(knownCanCreateShortcut(SAFARI)).toBe(false);
    await expect(canCreateShortcut(MINI)).resolves.toBe(true);
    expect(sdk.isApiAvailable).toHaveBeenCalledWith('createShortcutOnHomeScreen');
    expect(ensureLiffInit).toHaveBeenCalledTimes(1);
  });
  it('未認證（API 不可用）或不在 LINE 內：false', async () => {
    sdk.isApiAvailable.mockReturnValue(false);
    await expect(canCreateShortcut(MINI)).resolves.toBe(false);
    _resetShortcutForTest();
    sdk.isApiAvailable.mockReturnValue(true);
    sdk.isInClient.mockReturnValue(false);
    await expect(canCreateShortcut(MINI)).resolves.toBe(false);
  });
  it('第一次 LIFF 初始化失敗回 false，第二次重新初始化成功回 true', async () => {
    ensureLiffInit.mockRejectedValueOnce(new Error('init failed'));
    await expect(canCreateShortcut(MINI)).resolves.toBe(false);
    await expect(canCreateShortcut(MINI)).resolves.toBe(true);
    expect(ensureLiffInit).toHaveBeenCalledTimes(2);
  });
  it('isApiAvailable 丟錯：false、不 reject', async () => {
    sdk.isApiAvailable.mockImplementation(() => {
      throw new Error('boom');
    });
    await expect(canCreateShortcut(MINI)).resolves.toBe(false);
  });
});

describe('createHomeShortcut', () => {
  it('帶捷徑網址（MINI App 網址＋fcbLaunch=shortcut）', async () => {
    await expect(createHomeShortcut()).resolves.toBe(true);
    expect(sdk.createShortcutOnHomeScreen).toHaveBeenCalledWith({ url: shortcutUrl() });
    expect(shortcutUrl().startsWith(`${LINE_SHARE_ORIGIN}/`)).toBe(true);
    expect(shortcutUrl().slice(LINE_SHARE_ORIGIN.length)).toMatch(/^\/[^?]*\?fcbLaunch=shortcut$/);
    expect(isShortcutLaunch(new URL(shortcutUrl()).search)).toBe(true);
  });
  it('連點：進行中回同一支，只跳一次畫面；結束後可再按', async () => {
    let done!: () => void;
    sdk.createShortcutOnHomeScreen.mockImplementationOnce(() => new Promise<undefined>((r) => { done = () => r(undefined); }));
    const a = createHomeShortcut();
    const b = createHomeShortcut();
    expect(b).toBe(a);
    await Promise.resolve();
    await Promise.resolve();
    done();
    await expect(a).resolves.toBe(true);
    expect(sdk.createShortcutOnHomeScreen).toHaveBeenCalledTimes(1);
    await expect(createHomeShortcut()).resolves.toBe(true);
    expect(sdk.createShortcutOnHomeScreen).toHaveBeenCalledTimes(2);
  });
  it('失敗回 false、不丟錯', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    sdk.createShortcutOnHomeScreen.mockRejectedValueOnce(new Error('denied'));
    await expect(createHomeShortcut()).resolves.toBe(false);
  });
});
