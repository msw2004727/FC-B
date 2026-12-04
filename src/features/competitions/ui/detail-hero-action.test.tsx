// 詳情頂部卡右下角的動作（草稿「發布」，站長 12-01）：有記分板放數字列最右邊，沒有記分板自成一列。
import { cleanup, render } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import type { DetailHero as HeroModel } from '../data/schedule-present';
import { DetailHero } from './detail-hero';

afterEach(() => cleanup());

const ct = ((key: string) => key) as never;
const base = { ct, status: '草稿', danger: false, category: '聯賽', name: '示範盃', date: '', venue: '', now: 0 };
const board: HeroModel = { board: true, lit: false, cells: [{ kind: 'countdown', n: 5 }], reason: null, champions: [] };
const plain: HeroModel = { board: false, lit: false, cells: [], reason: null, champions: [] };

describe('DetailHero action', () => {
  it('有記分板：放在數字列最後', () => {
    render(<DetailHero {...base} hero={board} action={<button type="button">發布</button>} />);
    expect(document.querySelector('.d2-cells > .d2-cells__act:last-child button')?.textContent).toBe('發布');
    expect(document.querySelector('.d2-cells')?.classList.contains('d2-cells--act')).toBe(true); // 窄螢幕換行只套這一列
    expect(document.querySelector('.d2-hero__act')).toBeNull();
  });

  it('沒有記分板：自成一列', () => {
    render(<DetailHero {...base} hero={plain} action={<button type="button">發布</button>} />);
    expect(document.querySelector('.d2-hero__act button')?.textContent).toBe('發布');
    expect(document.querySelector('.d2-cells')).toBeNull();
  });

  it('沒有動作：兩處都不畫', () => {
    render(<DetailHero {...base} hero={board} />);
    expect(document.querySelector('.d2-cells__act, .d2-hero__act')).toBeNull();
    expect(document.querySelector('.d2-cells')?.classList.contains('d2-cells--act')).toBe(false);
  });
});
