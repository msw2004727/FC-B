import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/preact';

const openStore = vi.hoisted(() => vi.fn());
vi.mock('./open-store', async (importOriginal) => ({ ...(await importOriginal<typeof import('./open-store')>()), openStore }));
import { setLocale } from '@/i18n/i18n';
import { LOCALES } from '@/i18n/locales';
import { StoreModal } from './StoreModal';

afterEach(async () => {
  cleanup();
  openStore.mockReset();
  await setLocale('zh-TW');
});

describe('StoreModal', () => {
  it('兩顆下載按鈕，各開自己的商城；焦點不落在關閉鈕', () => {
    render(<StoreModal open onClose={vi.fn()} />);
    expect(document.querySelector('.store-modal .ui-modal__title')?.textContent).toBe('熱門活動不漏接\n搶先報名快一步！');
    expect(document.activeElement?.classList.contains('ui-modal__panel')).toBe(true);
    expect(document.querySelector('.is-apple')?.textContent).toBe('App Store立即下載');
    expect(document.querySelector('.is-google')?.textContent).toBe('Google Play立即下載');
    document.querySelectorAll<HTMLButtonElement>('.store-modal__btn').forEach((b) => fireEvent.click(b));
    expect(openStore.mock.calls).toEqual([['https://toosterx.com/ios'], ['https://toosterx.com/Android']]);
  });

  it.each(LOCALES)('%s：切換語言後，手動與每日共用相同標題、按鈕和關閉文字', async (locale) => {
    render(<StoreModal open onClose={vi.fn()} />);
    await act(async () => { await setLocale(locale); });
    const dict = JSON.parse(readFileSync(`src/features/app-download/locales-lazy/${locale}.json`, 'utf8'));
    expect(document.querySelectorAll('.store-marquee__icon img')).toHaveLength(2);
    expect(document.querySelector('.store-marquee .ui-modal__title')?.textContent).toBe(dict.dailyTitle);
    expect(document.querySelectorAll('.store-marquee .store-modal__btn')).toHaveLength(2);
    const close = document.querySelector('.store-marquee .ui-modal__close')!;
    expect(close.textContent).toBe(dict.tapToClose);
    expect(close.getAttribute('aria-label')).toBe(dict.tapToClose);
    expect(dict.dailyTitle.split('\n')).toHaveLength(2);
    expect(dict.dailyTitle).not.toMatch(/[,，、]/);
    if (locale === 'zh-TW') {
      expect([...document.querySelectorAll('.store-marquee__copy small')].map(el => el.textContent)).toEqual(['立即下載', '立即下載']);
    }
    expect([...document.querySelectorAll('.store-marquee__copy small')].map(el => el.textContent)).toEqual([dict.downloadNow, dict.downloadNow]);
    expect(document.querySelector('.store-marquee__runner')).toBeTruthy();
  });

  it('樣式：不用 :has()，毛玻璃有 -webkit- 前綴與不支援時的底色', () => {
    const css = readFileSync('src/features/app-download/store-modal.css', 'utf8');
    expect(css).not.toContain(':has(');
    expect(css).toMatch(/-webkit-backdrop-filter: blur/);
    expect(css.indexOf('rgba(255, 255, 255, .94)')).toBeLessThan(css.indexOf('@supports'));
  });
});
