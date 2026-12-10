// 富文字編輯器：初始內容、變更回報、中文組字期間不回報、貼上只收純文字、@俱樂部、網址檢查。
// jsdom 沒有 execCommand：用假的記錄呼叫並模擬最小效果（插入文字）；真實瀏覽器行為另由實機測試（顧問 §3.1567 S9）。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RichDoc } from '../model';
import RichTextEditor, { mentionQueryAt, type RichEditorLabels } from './RichTextEditor';

const LABELS: RichEditorLabels = {
  area: '補充規則內容', toolbar: '文字格式', size: '字級', heading: '小標', sizeLarge: '大字', sizeNormal: '一般', sizeSmall: '小字',
  bold: '粗體', italic: '斜體', color: '字色與底色', textColor: '字色', bgColor: '底色',
  colors: { none: '預設', red: '紅', orange: '橘', green: '綠', blue: '藍', muted: '灰' }, noBg: '無',
  link: '連結', linkUrl: '網址', linkText: '顯示文字', image: '圖片網址', imageWord: '圖片', imageUrl: '圖片網址', mention: '引用俱樂部',
  mentionEmpty: '找不到俱樂部', list: '清單', insert: '插入', cancel: '取消', urlInvalid: '只能用 https 網址',
};

const INITIAL: RichDoc = { v: 1, blocks: [{ k: 'p', s: [{ t: '原有' }, { t: '粗', b: 1 }] }] };

let calls: Array<[string, string | undefined]> = [];

function placeCaretAtEnd(node: Node): void {
  const r = document.createRange();
  r.selectNodeContents(node);
  r.collapse(false);
  const sel = document.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(r);
}

beforeEach(() => {
  calls = [];
  Object.defineProperty(document, 'execCommand', {
    configurable: true,
    value: (cmd: string, _ui: boolean, value?: string) => {
      calls.push([cmd, value]);
      if (cmd === 'insertText' && value) {
        const sel = document.getSelection();
        const r = sel?.rangeCount ? sel.getRangeAt(0) : null;
        if (r) {
          const t = document.createTextNode(value);
          r.insertNode(t);
          r.setStartAfter(t);
          r.collapse(true);
          sel?.removeAllRanges();
          sel?.addRange(r);
        }
      }
      return true;
    },
  });
  Object.defineProperty(document, 'queryCommandState', { configurable: true, value: () => false });
  Object.defineProperty(document, 'queryCommandValue', { configurable: true, value: () => '' });
});

afterEach(cleanup);

function area(): HTMLElement {
  return screen.getByRole('textbox', { name: '補充規則內容' });
}

describe('RichTextEditor', () => {
  it('依初始文件建內容，字數照碼位算', () => {
    render(<RichTextEditor initial={INITIAL} labels={LABELS} />);
    expect(area().querySelector('b')?.textContent).toBe('粗');
    expect(screen.getByText('3 / 5000')).toBeTruthy();
  });

  it('輸入後回報新文件；組字期間不回報，組字結束才回報', () => {
    const onChange = vi.fn();
    render(<RichTextEditor initial={INITIAL} labels={LABELS} onChange={onChange} />);
    const el = area();
    fireEvent.compositionStart(el);
    el.querySelector('p')?.append('ㄅ');
    fireEvent.input(el);
    expect(onChange).not.toHaveBeenCalled();
    el.querySelector('p')!.lastChild!.textContent = '比';
    fireEvent.compositionEnd(el);
    expect(onChange).toHaveBeenLastCalledWith({ v: 1, blocks: [{ k: 'p', s: [{ t: '原有' }, { t: '粗', b: 1 }, { t: '比' }] }] }, 4, null);
  });

  it('貼上只取純文字（交給 insertText），不吃 HTML', () => {
    render(<RichTextEditor initial={null} labels={LABELS} />);
    const el = area();
    placeCaretAtEnd(el.querySelector('p') as Node);
    const data = { getData: (type: string) => (type === 'text/plain' ? '純文字' : '<b onclick="x">HTML</b>') };
    fireEvent.paste(el, { clipboardData: data });
    expect(calls).toContainEqual(['insertText', '純文字']);
    expect(el.querySelector('b')).toBeNull();
  });

  it('打 @ 跳出俱樂部選單，選了變成不可編輯的俱樂部方塊', async () => {
    const source = vi.fn(async () => [{ id: 'tm_1', name: '藍鯨足球俱樂部', sub: '新北' }]);
    const onChange = vi.fn();
    render(<RichTextEditor initial={null} labels={LABELS} mentionSource={source} onChange={onChange} />);
    const el = area();
    const p = el.querySelector('p') as HTMLElement;
    p.replaceChildren(document.createTextNode('由 @藍'));
    placeCaretAtEnd(p.firstChild as Node);
    await act(async () => { fireEvent.input(el); });
    expect(source).toHaveBeenCalledWith('藍');
    const opt = await screen.findByRole('option', { name: /藍鯨足球俱樂部/ });
    fireEvent.click(opt);
    const atom = el.querySelector('[data-rt-club]');
    expect(atom?.getAttribute('data-rt-club')).toBe('tm_1');
    expect(atom?.getAttribute('contenteditable')).toBe('false');
    expect(onChange).toHaveBeenLastCalledWith({ v: 1, blocks: [{ k: 'p', s: [{ t: '由 ' }, { club: 'tm_1', name: '藍鯨足球俱樂部' }] }] }, 2, null);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('游標在圖片段落按 Enter：在圖片後開新段落並把游標放進去', () => {
    render(<RichTextEditor initial={{ v: 1, blocks: [{ k: 'p', s: [{ img: 'https://i.imgur.com/a.png' }] }, { k: 'p', s: [{ t: '下一段' }] }] }} labels={LABELS} />);
    const el = area();
    const imgP = el.querySelector('p') as HTMLElement;
    expect(imgP.querySelector('.rt-img__t')?.textContent).toBe('圖片');
    placeCaretAtEnd(imgP);
    fireEvent.keyDown(el, { key: 'Enter' });
    const ps = el.querySelectorAll('p');
    expect(ps).toHaveLength(3);
    expect(ps[1]?.textContent).toBe('');
    expect(document.getSelection()?.anchorNode).toBe(ps[1]);
  });

  it('沒給 mentionSource 就沒有 @ 鈕', () => {
    render(<RichTextEditor initial={null} labels={LABELS} />);
    expect(screen.queryByRole('button', { name: '引用俱樂部' })).toBeNull();
  });

  it('插入連結：非 https 顯示錯誤不插入；https 插入連結', async () => {
    const onChange = vi.fn();
    render(<RichTextEditor initial={null} labels={LABELS} onChange={onChange} />);
    const el = area();
    placeCaretAtEnd(el.querySelector('p') as Node);
    fireEvent.click(screen.getByRole('button', { name: '連結' }));
    fireEvent.input(screen.getByLabelText('網址'), { target: { value: 'http://a.com' } });
    fireEvent.input(screen.getByLabelText('顯示文字'), { target: { value: '地圖' } });
    fireEvent.click(screen.getByRole('button', { name: '插入' }));
    expect(await screen.findByText('只能用 https 網址')).toBeTruthy();
    expect(el.querySelector('a')).toBeNull();
    fireEvent.input(screen.getByLabelText('網址'), { target: { value: 'https://maps.google.com/x' } });
    fireEvent.click(screen.getByRole('button', { name: '插入' }));
    await waitFor(() => expect(el.querySelector('a')?.getAttribute('href')).toBe('https://maps.google.com/x'));
    expect(onChange).toHaveBeenLastCalledWith({ v: 1, blocks: [{ k: 'p', s: [{ t: '地圖', href: 'https://maps.google.com/x' }] }] }, 2, null);
  });

  it('字色：呼叫 foreColor 哨兵值，結果換成色盤標記', () => {
    const onChange = vi.fn();
    render(<RichTextEditor initial={INITIAL} labels={LABELS} onChange={onChange} />);
    const el = area();
    const p = el.querySelector('p') as HTMLElement;
    const r = document.createRange();
    r.selectNodeContents(p.firstChild as Node);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(r);
    fireEvent.blur(el);
    fireEvent.click(screen.getByRole('button', { name: '字色與底色' }));
    // 模擬瀏覽器 foreColor 的產物
    const font = document.createElement('font');
    font.setAttribute('color', '#fe0101');
    font.textContent = '原有';
    p.firstChild?.replaceWith(font);
    fireEvent.click(screen.getByRole('button', { name: '字色：紅' }));
    expect(calls).toContainEqual(['foreColor', '#fe0101']);
    expect(el.querySelector('font')).toBeNull();
    expect(onChange).toHaveBeenLastCalledWith({ v: 1, blocks: [{ k: 'p', s: [{ t: '原有', c: 'red' }, { t: '粗', b: 1 }] }] }, 3, null);
  });
});

describe('mentionQueryAt', () => {
  it.each([
    ['由 @藍', '藍'],
    ['@', ''],
    ['email@x', null],
    ['由 @藍 鯨', null],
    [`@${'a'.repeat(21)}`, null],
  ])('%s → %s', (text, q) => {
    expect(mentionQueryAt(text)).toBe(q);
  });
});

describe('審查修正：編輯器', () => {
  async function openMention(source: (q: string) => Promise<Array<{ id: string; name: string }>>) {
    render(<RichTextEditor initial={null} labels={LABELS} mentionSource={source} />);
    const el = area();
    const p = el.querySelector('p') as HTMLElement;
    p.replaceChildren(document.createTextNode('由 @藍'));
    placeCaretAtEnd(p.firstChild as Node);
    await act(async () => { fireEvent.input(el); });
    await screen.findAllByRole('option');
    return el;
  }
  const CLUBS = [{ id: 'tm_1', name: '藍鯨' }, { id: 'tm_2', name: '藍天' }];

  it('@ 選單：方向鍵選第二項（放開鍵不重設）、Enter 選到第二項；同一個查詢不重查', async () => {
    const source = vi.fn(async () => CLUBS);
    const el = await openMention(source);
    fireEvent.keyDown(el, { key: 'ArrowDown' });
    await act(async () => { fireEvent.keyUp(el, { key: 'ArrowDown' }); });
    expect(screen.getAllByRole('option')[1]?.getAttribute('aria-selected')).toBe('true');
    expect(el.getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[1]?.id);
    await act(async () => { fireEvent.keyUp(el, { key: 'x' }); });
    expect(source).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(el, { key: 'Enter' });
    expect(el.querySelector('[data-rt-club]')?.getAttribute('data-rt-club')).toBe('tm_2');
  });

  it('@ 選單：Esc 關掉後放開鍵或再按其他鍵都不會自己打開', async () => {
    const el = await openMention(vi.fn(async () => CLUBS));
    fireEvent.keyDown(el, { key: 'Escape' });
    await act(async () => { fireEvent.keyUp(el, { key: 'Escape' }); });
    await act(async () => { fireEvent.keyUp(el, { key: 'ArrowRight' }); });
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('輸入法選字的 Enter（keyCode 229）不選走俱樂部', async () => {
    const el = await openMention(vi.fn(async () => CLUBS));
    fireEvent.keyDown(el, { key: 'Enter', keyCode: 229 });
    expect(el.querySelector('[data-rt-club]')).toBeNull();
    expect(screen.getByRole('listbox')).toBeTruthy();
  });

  it('初始內容不可信：javascript: 連結不放進編輯區', () => {
    render(<RichTextEditor initial={{ v: 1, blocks: [{ k: 'p', s: [{ t: '點我', href: 'javascript:alert(1)' }, { t: '好' }] }] }} labels={LABELS} disabled />);
    expect(area().querySelector('a')).toBeNull();
  });

  it('不合格時回報 issue（超過 5,000 字）', () => {
    const onChange = vi.fn();
    render(<RichTextEditor initial={null} labels={LABELS} onChange={onChange} />);
    const el = area();
    el.replaceChildren(...[0, 1, 2].map(() => { const p = document.createElement('p'); p.textContent = 'a'.repeat(1800); return p; }));
    fireEvent.input(el);
    const [, chars, issue] = onChange.mock.lastCall ?? [];
    expect(chars).toBe(5400);
    expect(issue).toEqual({ field: 'blocks', reason: 'FIELD_LENGTH' });
    expect(screen.getByText('5400 / 5000').className).toContain('is-over');
  });
});

describe('小修', () => {
  const CLUBS = [{ id: 'tm_1', name: '藍鯨' }, { id: 'tm_2', name: '藍天' }];

  it('游標離開 @ 後，下次在同一位置重打 @ 會再開選單', async () => {
    const source = vi.fn(async () => CLUBS);
    render(<RichTextEditor initial={null} labels={LABELS} mentionSource={source} />);
    const el = area();
    const p = el.querySelector('p') as HTMLElement;
    p.replaceChildren(document.createTextNode('由 @藍'));
    const t = p.firstChild as Text;
    placeCaretAtEnd(t);
    await act(async () => { fireEvent.input(el); });
    await screen.findAllByRole('option');
    fireEvent.keyDown(el, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    t.nodeValue = '由 ';
    placeCaretAtEnd(t);
    await act(async () => { fireEvent.input(el); });
    t.nodeValue = '由 @藍';
    placeCaretAtEnd(t);
    await act(async () => { fireEvent.input(el); });
    expect(await screen.findByRole('listbox')).toBeTruthy();
  });

  it('選過俱樂部後再打同樣查詢，會重新查詢並開選單', async () => {
    const source = vi.fn(async () => CLUBS);
    render(<RichTextEditor initial={null} labels={LABELS} mentionSource={source} />);
    const el = area();
    const p = el.querySelector('p') as HTMLElement;
    p.replaceChildren(document.createTextNode('由 @藍'));
    placeCaretAtEnd(p.firstChild as Node);
    await act(async () => { fireEvent.input(el); });
    const opts = await screen.findAllByRole('option');
    fireEvent.click(opts[0] as HTMLElement);
    p.replaceChildren(document.createTextNode('由 @藍'));
    placeCaretAtEnd(p.firstChild as Node);
    await act(async () => { fireEvent.input(el); });
    expect(await screen.findByRole('listbox')).toBeTruthy();
    expect(source).toHaveBeenCalledTimes(2);
  });

  it('新查詢結果回來前不顯示舊選項', async () => {
    let n = 0;
    const source = vi.fn(() => {
      n += 1;
      if (n === 1) return Promise.resolve(CLUBS);
      return new Promise<Array<{ id: string; name: string }>>(() => {});
    });
    render(<RichTextEditor initial={null} labels={LABELS} mentionSource={source} />);
    const el = area();
    const p = el.querySelector('p') as HTMLElement;
    p.replaceChildren(document.createTextNode('由 @藍'));
    const t = p.firstChild as Text;
    placeCaretAtEnd(t);
    await act(async () => { fireEvent.input(el); });
    await screen.findAllByRole('option');
    t.nodeValue = '由 @藍鯨';
    placeCaretAtEnd(t);
    await act(async () => { fireEvent.input(el); });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByText('找不到俱樂部')).toBeTruthy();
  });
});
