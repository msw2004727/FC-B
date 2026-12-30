import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { setTheme } from '@/core/theme';
import { setLocale } from '@/i18n/i18n';
import { LOCALES } from '@/i18n/locales';

import { AppleButton } from './LoginButton';

const image = (): HTMLImageElement | null => document.querySelector('.ios-apple-image');
const show = (official?: boolean): void => {
  render(<AppleButton busy={false} disabled={false} onPress={vi.fn()} official={official}>測試字</AppleButton>);
};

afterEach(async () => {
  cleanup();
  setTheme('light');
  await setLocale('zh-TW');
});

describe('Apple 登入鈕的官方圖', () => {
  it.each(LOCALES.flatMap((locale) => [[locale, 'light', 'black'], [locale, 'dark', 'white']] as const))('%s %s：用自己那一張', async (locale, theme, color) => {
    await setLocale(locale);
    setTheme(theme);
    show();
    expect(document.querySelectorAll('.ios-apple-image')).toHaveLength(1);
    expect(image()!.src).toContain(`/apple-button/${locale}-${color}.png`);
  });

  it('開著時換深淺色：換成另一張，載到之前看得到文字', async () => {
    setTheme('light');
    show();
    fireEvent.load(image()!);
    expect(screen.getByText('測試字').className).toBe('ios-apple-text');
    await act(() => setTheme('dark'));
    expect(image()!.src).toContain('zh-TW-white.png');
    expect(screen.getByText('測試字').className).toBe('');
  });

  it('圖載不到：看得到文字；載到後按鈕名稱仍是文字', () => {
    show();
    fireEvent.error(image()!);
    expect(image()!.classList.contains('is-waiting')).toBe(true);
    expect(screen.getByText('測試字').className).toBe('');
    fireEvent.load(image()!);
    expect(image()!.classList.contains('is-waiting')).toBe(false);
    expect(screen.getByRole('button', { name: '測試字' })).toBeTruthy();
  });

  it('分流頁的「建立帳號」不放官方圖', () => {
    show(false);
    expect(image()).toBeNull();
    expect(screen.getByRole('button').textContent).toBe('測試字');
  });
});
