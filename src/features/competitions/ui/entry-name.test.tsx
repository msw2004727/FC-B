// 顧問 §3.1197：小組隊的隊名拆成俱樂部段（可省略）與小組段（不縮），小組名一定看得到。
// 站長 12-10：順序改成小組名在前、俱樂部名在後（次要字色、先省略）；純文字處用 subgroupFirst；隊徽角標字用 subgroupMark。
import { cleanup, render } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { EntryNameParts, EntryTitle, splitEntryName, subgroupFirst, subgroupMark } from './entry-name';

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

describe('subgroupMark（隊徽角標字）', () => {
  it('取小組名第一個字，去頭尾空白', () => {
    expect(subgroupMark('  藍隊')).toBe('藍');
    expect(subgroupMark('A 隊')).toBe('A');
  });
  it('emoji 與補充平面字不切半', () => {
    expect(subgroupMark('🦅鷹隊')).toBe('🦅');
    expect(subgroupMark('𠮷組')).toBe('𠮷');
  });
  it('沒有小組名：空字串', () => {
    expect(subgroupMark(undefined)).toBe('');
    expect(subgroupMark(null)).toBe('');
    expect(subgroupMark('   ')).toBe('');
  });
});
