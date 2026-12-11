// 賽事瀏覽次數（站長 12-11）：數字加千分位、讀屏念「瀏覽次數 N」；畫面 +1 只在文件還是加之前的數字時。
import { cleanup, render } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { viewsShown } from '../pages/CompetitionDetailPage';
import { ViewCount } from './view-count';

afterEach(cleanup);

describe('ViewCount', () => {
  it('千分位與標籤', () => {
    const { container } = render(<ViewCount n={1286} label="瀏覽次數" />);
    const el = container.querySelector('.cp-vc')!;
    expect(el.textContent).toBe((1286).toLocaleString());
    expect(el.getAttribute('aria-label')).toBe(`瀏覽次數 ${(1286).toLocaleString()}`);
  });
});

describe('viewsShown', () => {
  it.each([
    ['沒有加過', 5, null, 'cp_a', 5],
    ['剛加 1、文件還是舊數字', 5, { cid: 'cp_a', base: 5 }, 'cp_a', 6],
    ['重讀後文件已含這次', 6, { cid: 'cp_a', base: 5 }, 'cp_a', 6],
    ['換了賽事', 5, { cid: 'cp_b', base: 5 }, 'cp_a', 5],
  ] as const)('%s', (_n, doc, bump, cid, want) => {
    expect(viewsShown(doc, bump, cid)).toBe(want);
  });
});
