// 編輯器的網址小浮窗與返回鍵（真的 history）：返回只收浮窗，草稿不動。
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { _resetOverlayBackForTest } from '@/core/overlay-back';
import { enterPage, pressBack, step } from '@/core/overlay-back.history-test-utils';
import type { RichDoc } from '../model';
import RichTextEditor, { type RichEditorLabels } from './RichTextEditor';

const LABELS: RichEditorLabels = {
  area: '內容', toolbar: '格式', size: '字級', heading: '小標', sizeLarge: '大字', sizeNormal: '一般', sizeSmall: '小字',
  bold: '粗體', italic: '斜體', color: '顏色', textColor: '字色', bgColor: '底色',
  colors: { none: '預設', red: '紅', orange: '橘', green: '綠', blue: '藍', muted: '灰' }, noBg: '無',
  link: '連結', linkUrl: '網址', linkText: '顯示文字', image: '圖片', imageWord: '圖片', imageUrl: '圖片網址', mention: '引用',
  mentionEmpty: '沒有', list: '清單', insert: '插入', cancel: '取消', urlInvalid: '只能用 https',
};

const INITIAL: RichDoc = { v: 1, blocks: [{ k: 'p', s: [{ t: '寫到一半' }] }] };

beforeEach(() => {
  Object.defineProperty(document, 'execCommand', { configurable: true, value: () => true });
  Object.defineProperty(document, 'queryCommandState', { configurable: true, value: () => false });
  Object.defineProperty(document, 'queryCommandValue', { configurable: true, value: () => '' });
});

afterEach(() => {
  cleanup();
  _resetOverlayBackForTest();
});

const area = (): HTMLElement => screen.getByRole('textbox', { name: '內容' });
const pop = (name: string): HTMLElement | null => screen.queryByRole('dialog', { name });
const tool = (name: string): HTMLButtonElement => screen.getByRole('button', { name }) as HTMLButtonElement;
const press = (name: string) => step(() => { fireEvent.click(tool(name)); });

describe('RichTextEditor 網址浮窗返回鍵', () => {
  it.each(['連結', '圖片'])('%s：返回只收浮窗、留在原頁、草稿還在', async (name) => {
    const { prev, page } = enterPage();
    render(<RichTextEditor initial={INITIAL} labels={LABELS} />);
    area().querySelector('p')?.append('又多打的字');
    await press(name);
    expect(pop(name)).not.toBeNull();
    await pressBack();
    expect(pop(name)).toBeNull();
    expect(location.pathname).toBe(page);
    expect(area().textContent).toBe('寫到一半又多打的字');
    await pressBack();
    expect(location.pathname).toBe(prev);
  });

  it('取消、再按工具鈕、兩種浮窗互切都不留紀錄', async () => {
    const { prev, page } = enterPage();
    render(<RichTextEditor initial={INITIAL} labels={LABELS} />);
    await press('連結');
    await press('取消');
    expect(location.pathname).toBe(page);
    await press('連結');
    await press('圖片');
    await press('圖片');
    expect(location.pathname).toBe(page);
    await press('連結');
    await press('圖片');
    await pressBack();
    expect(pop('圖片')).toBeNull();
    expect(pop('連結')).toBeNull();
    expect(location.pathname).toBe(page);
    await pressBack();
    expect(location.pathname).toBe(prev);
  });

  it('插入連結後不留紀錄；浮窗開著時卸載會收乾淨', async () => {
    const { prev, page } = enterPage();
    const view = render(<RichTextEditor initial={INITIAL} labels={LABELS} />);
    const range = document.createRange();
    range.selectNodeContents(area().querySelector('p') as Node);
    range.collapse(false);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
    await press('連結');
    await step(() => { fireEvent.input(screen.getByPlaceholderText('https://'), { target: { value: 'https://example.com/a' } }); });
    await press('插入');
    expect(area().querySelector('a')?.getAttribute('href')).toBe('https://example.com/a');
    expect(location.pathname).toBe(page);
    await press('圖片');
    await step(() => { view.unmount(); });
    expect(location.pathname).toBe(page);
    await pressBack();
    expect(location.pathname).toBe(prev);
  });

  it('字級、顏色選單不另推紀錄', async () => {
    const { page } = enterPage();
    render(<RichTextEditor initial={INITIAL} labels={LABELS} />);
    const before = history.length;
    await press('字級');
    await press('顏色');
    expect(history.length).toBe(before);
    expect(location.pathname).toBe(page);
  });
});
