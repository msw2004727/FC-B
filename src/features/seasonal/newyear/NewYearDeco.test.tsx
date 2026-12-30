// 跨年主題：掛載期間 html 帶 ny-on（頁尾留白綁這個 class）；裝飾不可聚焦、不可點、不含效果；不動首頁兩顆光球的位置。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { NewYearDeco } from './NewYearDeco';

afterEach(cleanup);

describe('NewYearDeco', () => {
  it('掛載加 html.ny-on，卸載移除', () => {
    const root = document.documentElement;
    const { unmount } = render(<NewYearDeco />);
    expect(root.classList.contains('ny-on')).toBe(true);
    unmount();
    expect(root.classList.contains('ny-on')).toBe(false);
  });
  it('有摩天輪與 101，全部是裝飾，不含煙火與下雪', () => {
    const { container } = render(<NewYearDeco />);
    expect(container.querySelector('.ny-ferris .ny-wheel')).not.toBeNull();
    expect(container.querySelector('.ny-tower')).not.toBeNull();
    container.querySelectorAll('.ny').forEach((el) => expect(el.getAttribute('aria-hidden')).toBe('true'));
    expect(container.querySelector('a, button, input, [tabindex], canvas')).toBeNull();
  });
  it('樣式不碰首頁兩顆光球（站長 12-28：保持原本位置）', () => {
    expect(readFileSync(resolve('src/features/seasonal/newyear/newyear-deco.css'), 'utf8')).not.toMatch(/-fab|fab-/);
  });
});
