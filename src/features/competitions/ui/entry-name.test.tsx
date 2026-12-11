// 顧問 §3.1197：小組隊的隊名拆成俱樂部段（可省略）與小組段（不縮），小組名一定看得到。
// 站長 12-10：順序改成小組名在前、俱樂部名在後（次要字色、先省略）；純文字處用 subgroupFirst。
// 站長 12-10 第二版：賽程、積分、隊伍清單用 stack 兩行（俱樂部名小灰字在下）；同俱樂部多組才有 subgroupDot 小點。
import { cleanup, render } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { EntryNameParts, EntryTitle, splitEntryName, SUBGROUP_DOT_COLORS, subgroupDot, subgroupFirst } from './entry-name';

afterEach(() => cleanup());

describe('splitEntryName', () => {
  it('小組隊：拆成俱樂部段與小組段（後端縮過的俱樂部名也一樣）', () => {
    expect(splitEntryName('雷霆 FC A 隊', 'A 隊')).toEqual({ head: '雷霆 FC', tail: 'A 隊' });
    expect(splitEntryName('臺北市立大安森林… 超級長名稱小組', '超級長名稱小組')).toEqual({ head: '臺北市立大安森林…', tail: '超級長名稱小組' });
  });
  it('俱樂部報名、舊報隊、只剩小組名、對不上：不拆', () => {
    expect(splitEntryName('雷霆 FC', undefined)).toBeNull();
    expect(splitEntryName('一一一', '一一一')).toBeNull();
    expect(splitEntryName('雷霆 FC 舊名', 'A 隊')).toBeNull();
    expect(splitEntryName('雷霆 FC A 隊', '  ')).toBeNull();
  });
});

describe('EntryNameParts', () => {
  it('小組段在前、俱樂部段在後；俱樂部段次要字色、優先縮到 2em，小組段超過 4 字才給 4em 下限', () => {
    const view = render(<span class="cp3-tn"><EntryNameParts name="臺北市立大安森林… 超級長名稱小組" subgroupName="超級長名稱小組" /></span>);
    const head = view.container.querySelector('[data-entry-head]') as HTMLElement;
    const tail = view.container.querySelector('[data-entry-tail]') as HTMLElement;
    const wrap = head.parentElement as HTMLElement;
    expect(wrap.firstElementChild).toBe(tail);
    expect(wrap.lastElementChild).toBe(head);
    expect(wrap.textContent).toBe('超級長名稱小組臺北市立大安森林…');
    expect(head.style.minWidth).toBe('2em');
    expect(Number(head.style.flexShrink)).toBeGreaterThan(100);
    expect(head.style.color).toBe('var(--d2-text-2)');
    expect(wrap.style.gap).toBe('0.25em');
    expect(tail.style.textOverflow).toBe('ellipsis');
    expect(tail.style.minWidth).toBe('4em');
    view.unmount();
    const short = render(<span class="cp3-tn"><EntryNameParts name="雷霆 FC A 隊" subgroupName="A 隊" /></span>);
    const shortTail = short.container.querySelector('[data-entry-tail]') as HTMLElement;
    expect(shortTail.style.minWidth).toBe('0px');
    expect(shortTail.style.flexShrink).toBe('0');
  });
  it('沒有小組名：整串一個 em', () => {
    const view = render(<span class="cp3-tn"><EntryNameParts name="雷霆 FC" /></span>);
    expect(view.container.querySelectorAll('em')).toHaveLength(1);
    expect(view.container.querySelector('[data-entry-tail]')).toBeNull();
  });
});

describe('EntryTitle（名單頁、登錄頁標題）', () => {
  it('舊報隊／俱樂部報名：純文字，沒有 .cp3-tn 外層（跟原本一樣）', () => {
    const view = render(<h2 class="cps-title"><EntryTitle name="雷霆 FC" /></h2>);
    expect((view.container.querySelector('h2') as HTMLElement).innerHTML).toBe('雷霆 FC');
  });
  it('小組隊：包 .cp3-tn 拆兩段', () => {
    const view = render(<h2 class="cps-title"><EntryTitle name="雷霆 FC A 隊" subgroupName="A 隊" /></h2>);
    expect(view.container.querySelector('h2 > .cp3-tn [data-entry-tail]')?.textContent).toBe('A 隊');
  });
});

describe('subgroupFirst（純文字隊名）', () => {
  const entries = [
    { name: '台北飛鷹 藍隊', subgroupName: '藍隊' },
    { name: '海風足球俱樂部' },
  ];
  it('小組隊：小組名在前', () => {
    expect(subgroupFirst('台北飛鷹 藍隊', entries)).toBe('藍隊 台北飛鷹');
  });
  it('俱樂部報名、對不到報隊、名字對不上小組名：原樣', () => {
    expect(subgroupFirst('海風足球俱樂部', entries)).toBe('海風足球俱樂部');
    expect(subgroupFirst('沒報名的隊', entries)).toBe('沒報名的隊');
    expect(subgroupFirst('台北飛鷹 白隊', [{ name: '台北飛鷹 白隊', subgroupName: '藍隊' }])).toBe('台北飛鷹 白隊');
  });
});

describe('EntryNameParts stack（兩行）', () => {
  it('小組名在上、俱樂部名小灰字在下，兩行合計 28px', () => {
    const view = render(<span class="cp3-tn"><EntryNameParts name="台北飛鷹 A隊" subgroupName="A隊" stack /></span>);
    const tail = view.container.querySelector('[data-entry-tail]') as HTMLElement;
    const head = view.container.querySelector('[data-entry-head]') as HTMLElement;
    expect(tail.parentElement?.firstElementChild).toBe(tail);
    expect(tail.textContent).toBe('A隊');
    expect(head.tagName).toBe('SMALL');
    expect(head.textContent).toBe('台北飛鷹');
    expect(head.style.fontSize).toBe('10px');
    expect(head.style.color).toBe('var(--d2-text-3)');
    expect(parseInt(tail.style.lineHeight, 10) + parseInt(head.style.lineHeight, 10)).toBe(28);
    expect(head.style.textOverflow).toBe('ellipsis');
  });
  it('非小組隊：stack 也是整串一個 em', () => {
    const view = render(<span class="cp3-tn"><EntryNameParts name="海風隊" stack /></span>);
    expect(view.container.querySelectorAll('em')).toHaveLength(1);
    expect(view.container.querySelector('small')).toBeNull();
  });
});

describe('subgroupDot（同俱樂部多組的小點顏色）', () => {
  const row = (id: string, teamId: string, subgroupName?: string, status: 'approved' | 'pending' = 'approved') => ({ id, teamId, status, ...(subgroupName ? { subgroupName } : {}) });
  it('同俱樂部兩組以上：依小組名排序取色，跟陣列順序無關', () => {
    const rows = [row('e3', 'fe', 'C組'), row('e1', 'fe', 'A組'), row('e2', 'fe', 'B組')];
    expect(subgroupDot('e1', rows)).toBe(SUBGROUP_DOT_COLORS[0]);
    expect(subgroupDot('e2', rows)).toBe(SUBGROUP_DOT_COLORS[1]);
    expect(subgroupDot('e3', rows)).toBe(SUBGROUP_DOT_COLORS[2]);
    expect(subgroupDot('e2', [...rows].reverse())).toBe(SUBGROUP_DOT_COLORS[1]);
  });
  it('只有一組、俱樂部報名、未核准、對不到：null；未核准的同俱樂部小組不算數', () => {
    const rows = [row('s1', 'sc', '甲組'), row('s2', 'sc', '乙組', 'pending'), row('h', 'hf'), row('p', 'fe', 'A組', 'pending')];
    expect(subgroupDot('s1', rows)).toBeNull();
    expect(subgroupDot('s2', rows)).toBeNull();
    expect(subgroupDot('h', rows)).toBeNull();
    expect(subgroupDot('p', rows)).toBeNull();
    expect(subgroupDot('none', rows)).toBeNull();
  });
  it('超過 8 組循環取色', () => {
    const rows = Array.from({ length: 9 }, (_, i) => row(`e${i}`, 'fe', `組${i}`));
    expect(subgroupDot('e8', rows)).toBe(SUBGROUP_DOT_COLORS[0]);
  });
});
