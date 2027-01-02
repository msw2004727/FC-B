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
  it('一句話加兩顆官方徽章，各開自己的商城；焦點不落在關閉鈕', () => {
    render(<StoreModal open onClose={vi.fn()} />);
    expect(document.querySelector('.store-modal .ui-modal__title')?.textContent).toBe('到商城下載 ToosterX App');
    expect(document.activeElement?.classList.contains('ui-modal__panel')).toBe(true);
    const imgs = [...document.querySelectorAll('.store-modal__btn img')];
    expect(imgs.map((i) => i.getAttribute('alt'))).toEqual(['App Store 下載', 'Google Play 下載']);
    document.querySelectorAll<HTMLButtonElement>('.store-modal__btn').forEach((b) => fireEvent.click(b));
    expect(openStore.mock.calls).toEqual([['https://toosterx.com/ios'], ['https://toosterx.com/Android']]);
  });

  it.each(LOCALES)('%s：文字與徽章都是該語言（简体沿用繁中徽章）', async (locale) => {
    render(<StoreModal open onClose={vi.fn()} />);
    await act(async () => { await setLocale(locale); });
    const dict = JSON.parse(readFileSync(`src/features/app-download/locales-lazy/${locale}.json`, 'utf8')) as Record<string, string>;
    expect(document.querySelector('.store-modal .ui-modal__title')?.textContent).toBe(dict.title);
    const srcs = [...document.querySelectorAll('.store-modal__btn img')].map((i) => i.getAttribute('src'));
    const badge = locale.startsWith('zh') ? 'zh-tw' : locale;
    expect(srcs[0]).toContain(`appstore-${badge}`);
    expect(srcs[1]).toContain(`googleplay-${badge}`);
  });

  it.each(LOCALES)('%s：每日提示使用招牌，手動開啟沿用簡潔版', async (locale) => {
    await setLocale(locale);
    const dict = JSON.parse(readFileSync(`src/features/app-download/locales-lazy/${locale}.json`, 'utf8'));
    const r = render(<StoreModal open daily onClose={vi.fn()} />);
    expect(document.querySelector('.store-marquee .ui-modal__title')?.textContent).toBe(dict.dailyTitle);
    expect(document.querySelectorAll('.store-marquee .store-modal__btn')).toHaveLength(2);
    expect(dict.dailyTitle.split('\n')).toHaveLength(2);
    expect(dict.dailyTitle).not.toMatch(/[,，、]/);
    if (locale === 'zh-TW') {
      expect([...document.querySelectorAll('.store-marquee__copy small')].map(el => el.textContent)).toEqual(['立即下載', '立即下載']);
    }
    expect([...document.querySelectorAll('.store-marquee__copy small')].map(el => el.textContent)).toEqual([dict.downloadNow, dict.downloadNow]);
    r.rerender(<StoreModal open onClose={vi.fn()} />);
    expect(document.querySelector('.store-marquee')).toBeNull();
    expect(document.querySelector('.store-modal .ui-modal__title')?.textContent).toBe(dict.title);
  });

  it('樣式：不用 :has()，毛玻璃有 -webkit- 前綴與不支援時的底色', () => {
    const css = readFileSync('src/features/app-download/store-modal.css', 'utf8');
    expect(css).not.toContain(':has(');
    expect(css).toMatch(/-webkit-backdrop-filter: blur/);
    expect(css.indexOf('rgba(255, 255, 255, .94)')).toBeLessThan(css.indexOf('@supports'));
  });
});
