// 顧問 §3.1197：小組隊的隊名拆成俱樂部段（可省略）與小組段（不縮），小組名一定看得到。
import { cleanup, render } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { EntryNameParts, EntryTitle, splitEntryName } from './entry-name';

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
  it('俱樂部段優先縮（超過 4 字才給 4em 下限），兩段間距 0.25em，小組段最後才省略', () => {
    const view = render(<span class="cp3-tn"><EntryNameParts name="臺北市立大安森林… 超級長名稱小組" subgroupName="超級長名稱小組" /></span>);
    const head = view.container.querySelector('[data-entry-head]') as HTMLElement;
    const tail = view.container.querySelector('[data-entry-tail]') as HTMLElement;
    expect(head.textContent).toBe('臺北市立大安森林…');
    expect(head.style.minWidth).toBe('4em');
    expect(Number(head.style.flexShrink)).toBeGreaterThan(100);
    expect((head.parentElement as HTMLElement).style.gap).toBe('0.25em');
    expect(tail.textContent).toBe('超級長名稱小組');
    expect(tail.style.textOverflow).toBe('ellipsis');
    view.unmount();
    const short = render(<span class="cp3-tn"><EntryNameParts name="雷霆 FC A 隊" subgroupName="A 隊" /></span>);
    const shortHead = short.container.querySelector('[data-entry-head]') as HTMLElement;
    expect(shortHead.style.minWidth).toBe('');
    expect(shortHead.style.flexShrink).toBe('0');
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
