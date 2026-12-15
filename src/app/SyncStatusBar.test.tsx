import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render } from '@testing-library/preact';
import { setLocale } from '@/i18n/i18n';
import { OFFLINE_SYNC_MSG } from '@/core/unavailable';
import { SyncStatusBar } from './SyncStatusBar';

// 離線提示條（§3.1810 Q3）：離線文字走舊版翻譯包，語系切換時跟著換；其他語系不再顯示中文。
const text = (): string => document.querySelector('#sync-bar .sync-bar__text')?.textContent ?? '';

afterEach(async () => {
  cleanup();
  await setLocale('zh-TW');
});

describe('SyncStatusBar 離線文字', () => {
  it('繁中顯示原文；切到英文即時換成英文；其餘語系都有翻譯', async () => {
    await setLocale('zh-TW');
    render(<SyncStatusBar />);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(document.getElementById('sync-bar')?.className).toContain('sync-bar--offline');
    expect(text()).toBe(OFFLINE_SYNC_MSG);
    await act(async () => {
      await setLocale('en');
    });
    expect(text()).toBe("You're offline. Changes sync when you're back.");
    for (const locale of ['ja', 'ko', 'th', 'vi'] as const) {
      await act(async () => {
        await setLocale(locale);
      });
      expect(text(), locale).not.toBe(OFFLINE_SYNC_MSG);
      expect(text(), locale).not.toMatch(/[一-鿿]{4}/);
    }
  });
});
