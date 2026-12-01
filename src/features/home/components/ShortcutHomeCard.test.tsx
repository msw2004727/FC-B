// 首頁「加到手機桌面」卡片（4B）：只在 MINI App 內、可加入、30 天內沒按過 ×、30 天內沒從捷徑開過時出現。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/preact';

const api = {
  canCreateShortcut: vi.fn(async () => true),
  createHomeShortcut: vi.fn(async () => true),
};
vi.mock('@/features/pwa/shortcut', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/pwa/shortcut')>()),
  canCreateShortcut: () => api.canCreateShortcut(),
  createHomeShortcut: () => api.createHomeShortcut(),
}));

import { SHORTCUT_STORE_KEY, readShortcutStore } from '@/features/pwa/shortcut-launch';
import { SHORTCUT_REMIND_MS } from '@/features/pwa/shortcut';
import { getToasts, toast } from '@/ui/Toast';
import { setLocale } from '@/i18n/i18n';
import { ShortcutHomeCardLoader } from './ShortcutHomeCardLoader';
import { _resetHomeCardForTest } from './ShortcutHomeCard';

const MINI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/26.1.0 LIFF';
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';

function stubUa(ua: string): void {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
}

/** 載入器延遲 1.5 秒才下載卡片；動態載入與兩段 await 要多讓幾輪。 */
async function settle(): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(1600);
  });
  for (let i = 0; i < 20; i += 1) {
    await act(async () => {
      await vi.dynamicImportSettled();
      await Promise.resolve();
    });
  }
}

const card = (): Element | null => document.querySelector('.home-shortcut-card');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(new Date('2026-12-01T10:00:00+08:00'));
  localStorage.clear();
  history.replaceState(null, '', '/');
  _resetHomeCardForTest();
  toast.clear();
  api.canCreateShortcut.mockReset().mockResolvedValue(true);
  api.createHomeShortcut.mockReset().mockResolvedValue(true);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ShortcutHomeCardLoader', () => {
  it('MINI App 內、可加入、沒紀錄：出現卡片（圖示＋一句話＋加入＋×）', async () => {
    stubUa(MINI);
    render(<ShortcutHomeCardLoader />);
    expect(card()).toBeNull();
    await settle();
    expect(card()).not.toBeNull();
    expect(card()!.querySelector('img.home-shortcut-app')).not.toBeNull();
    expect(card()!.querySelector('.home-shortcut-tx')!.textContent).toBeTruthy();
    expect(card()!.querySelector('.home-shortcut-go')).not.toBeNull();
    expect(card()!.querySelector('.home-shortcut-x')!.getAttribute('aria-label')).toBeTruthy();
  });

  it('一般瀏覽器：不出現、不判斷能否加入', async () => {
    stubUa(SAFARI);
    render(<ShortcutHomeCardLoader />);
    await settle();
    expect(card()).toBeNull();
    expect(api.canCreateShortcut).not.toHaveBeenCalled();
  });

  it('MINI App 內但不能加入（未認證）：不出現', async () => {
    stubUa(MINI);
    api.canCreateShortcut.mockResolvedValue(false);
    render(<ShortcutHomeCardLoader />);
    await settle();
    expect(card()).toBeNull();
  });

  it('按 ×：記在本機並收起；30 天內再開不出現，滿 30 天再出現一次', async () => {
    stubUa(MINI);
    const first = render(<ShortcutHomeCardLoader />);
    await settle();
    const t0 = Date.now();
    fireEvent.click(card()!.querySelector('.home-shortcut-x')!);
    expect(readShortcutStore().dismissedAt).toBe(t0);
    await settle();
    expect(card()).toBeNull();
    first.unmount();
    _resetHomeCardForTest(); // 模擬下次開站（同一次開站按過 × 本來就不再出現）
    vi.setSystemTime(t0 + SHORTCUT_REMIND_MS - 60_000);
    const second = render(<ShortcutHomeCardLoader />);
    await settle();
    expect(card()).toBeNull();
    second.unmount();
    vi.setSystemTime(t0 + SHORTCUT_REMIND_MS);
    render(<ShortcutHomeCardLoader />);
    await settle();
    expect(card()).not.toBeNull();
    expect(api.createHomeShortcut).not.toHaveBeenCalled();
  });

  it('從捷徑開啟（網址帶參數）：記下時間、不出現', async () => {
    stubUa(MINI);
    history.replaceState(null, '', '/?fcbLaunch=shortcut');
    const t0 = Date.now();
    render(<ShortcutHomeCardLoader />);
    await settle();
    expect(readShortcutStore().launchedAt).toBe(t0);
    expect(card()).toBeNull();
  });

  it('從捷徑開啟（參數還包在 liff.state 裡）也算', async () => {
    stubUa(MINI);
    history.replaceState(null, '', `/?liff.state=${encodeURIComponent('?fcbLaunch=shortcut')}`);
    const t0 = Date.now();
    render(<ShortcutHomeCardLoader />);
    await settle();
    expect(readShortcutStore().launchedAt).toBe(t0);
    expect(card()).toBeNull();
  });

  it('從捷徑開過、30 天沒再從捷徑開：再出現一次', async () => {
    stubUa(MINI);
    localStorage.setItem(SHORTCUT_STORE_KEY, JSON.stringify({ launchedAt: Date.now() - SHORTCUT_REMIND_MS + 60_000 }));
    const first = render(<ShortcutHomeCardLoader />);
    await settle();
    expect(card()).toBeNull();
    first.unmount();
    vi.setSystemTime(Date.now() + 60_000);
    render(<ShortcutHomeCardLoader />);
    await settle();
    expect(card()).not.toBeNull();
  });

  it('按「加入」：呼叫加到桌面，成功後這次開站不再出現，但沒寫「已關閉」', async () => {
    stubUa(MINI);
    const first = render(<ShortcutHomeCardLoader />);
    await settle();
    fireEvent.click(card()!.querySelector('.home-shortcut-go')!);
    await settle();
    expect(api.createHomeShortcut).toHaveBeenCalledTimes(1);
    expect(card()).toBeNull();
    expect(readShortcutStore().dismissedAt).toBeUndefined();
    first.unmount();
    render(<ShortcutHomeCardLoader />);
    await settle();
    expect(card()).toBeNull();
  });

  it('「加入」失敗：卡片留著、跳提示', async () => {
    stubUa(MINI);
    api.createHomeShortcut.mockResolvedValue(false);
    render(<ShortcutHomeCardLoader />);
    await settle();
    fireEvent.click(card()!.querySelector('.home-shortcut-go')!);
    await settle();
    expect(card()).not.toBeNull();
    expect(getToasts().length).toBe(1);
  });

  it('延遲下載前就離開首頁：不下載、不判斷', async () => {
    stubUa(MINI);
    const view = render(<ShortcutHomeCardLoader />);
    view.unmount();
    await settle();
    expect(api.canCreateShortcut).not.toHaveBeenCalled();
  });

  it('按 × 時本機寫不進去：這次開站回首頁也不再出現', async () => {
    stubUa(MINI);
    const first = render(<ShortcutHomeCardLoader />);
    await settle();
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    fireEvent.click(card()!.querySelector('.home-shortcut-x')!);
    setItem.mockRestore();
    await settle();
    expect(card()).toBeNull();
    expect(localStorage.getItem(SHORTCUT_STORE_KEY)).toBeNull();
    first.unmount();
    render(<ShortcutHomeCardLoader />);
    await settle();
    expect(card()).toBeNull();
  });

  it('從捷徑開啟：記完後網址上的參數拿掉（其他參數保留）', async () => {
    stubUa(MINI);
    history.replaceState(null, '', '/?a=1&fcbLaunch=shortcut');
    render(<ShortcutHomeCardLoader />);
    expect(location.pathname + location.search).toBe('/?a=1');
  });

  it('卡片文字照語系的換行字元分兩行、不讓瀏覽器自動折行', async () => {
    await setLocale('zh-TW');
    stubUa(MINI);
    render(<ShortcutHomeCardLoader />);
    await settle();
    expect(card()!.querySelector('.home-shortcut-tx')!.textContent).toBe('把 ToosterX\n加到手機桌面');
    const css = readFileSync(join(process.cwd(), 'src/features/home/components/shortcut-home-card.css'), 'utf8');
    expect(css).toMatch(/\.home-shortcut-tx \{[^}]*white-space: pre;/);
  });
});
