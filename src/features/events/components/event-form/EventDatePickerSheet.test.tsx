import { h } from 'preact';
import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventDatePickerSheet, localTodayIso, type EventDatePickerSheetProps } from './EventDatePickerSheet';

const { showToast, releaseBack, backStack } = vi.hoisted(() => ({
  showToast: vi.fn(),
  releaseBack: vi.fn(),
  backStack: [] as (() => boolean)[],
}));
vi.mock('@/ui/Toast', () => ({ toast: { show: showToast } }));
vi.mock('@/core/overlay-back', () => ({
  pushOverlay: vi.fn((cb: () => boolean) => {
    backStack.push(cb);
    return () => {
      const i = backStack.indexOf(cb);
      if (i !== -1) backStack.splice(i, 1);
      releaseBack();
    };
  }),
}));

const ft = (key: string, params?: Record<string, string | number>): string =>
  params ? `${key}:${JSON.stringify(params)}` : key;

function renderSheet(over: Partial<EventDatePickerSheetProps> = {}) {
  const onApply = vi.fn();
  const onCancel = vi.fn();
  const props: EventDatePickerSheetProps = {
    open: true,
    multiple: true,
    initial: [],
    today: '2030-05-10',
    ft,
    onApply,
    onCancel,
    ...over,
  };
  const view = render(h(EventDatePickerSheet, props));
  return { ...view, props, onApply, onCancel };
}

function day(iso: string): HTMLButtonElement {
  const el = document.querySelector<HTMLButtonElement>(`#ce-date-sheet [data-date="${iso}"]`);
  if (!el) throw new Error(`missing day ${iso}`);
  return el;
}

function click(el: Element): void {
  act(() => { fireEvent.click(el); });
}

beforeEach(() => {
  showToast.mockReset();
  releaseBack.mockReset();
  backStack.length = 0;
});

afterEach(() => {
  cleanup();
});

describe('EventDatePickerSheet（站長 12-01：日期可複選、按 ✓ 才套用）', () => {
  it('沒有已選日期時打開在今天那個月，今天以前不能選', () => {
    renderSheet();
    expect(day('2030-05-01')).toBeTruthy();
    expect(day('2030-05-31')).toBeTruthy();
    expect(document.querySelector('[data-date="2030-06-01"]')).toBeNull();
    expect(day('2030-05-09').disabled).toBe(true);
    expect(day('2030-05-10').disabled).toBe(false);
    expect(day('2030-05-10').className).toContain('is-today');
    // 第一天（2030-05-01 星期三）前面補 3 格空白
    expect(document.querySelectorAll('#ce-date-sheet .cedp-pad')).toHaveLength(3);
  });

  it('連點多天、再點一次取消，✓ 一次送出排序後的日期', () => {
    const { onApply, onCancel } = renderSheet();
    click(day('2030-05-20'));
    click(day('2030-05-12'));
    click(day('2030-05-15'));
    click(day('2030-05-12'));
    expect(day('2030-05-20').getAttribute('aria-pressed')).toBe('true');
    expect(day('2030-05-12').getAttribute('aria-pressed')).toBe('false');
    expect(document.querySelector('.cedp-foot')?.textContent).toBe('form.date.count:{"N":2}');
    expect(onApply).not.toHaveBeenCalled();
    click(document.querySelector('.cedp-done')!);
    expect(onApply).toHaveBeenCalledWith(['2030-05-15', '2030-05-20']);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('取消鈕、點遮罩、返回鍵都只呼叫 onCancel，不套用', () => {
    const { onApply, onCancel } = renderSheet();
    click(day('2030-05-20'));
    click(document.querySelector('.cedp-cancel')!);
    click(document.querySelector('#ce-date-sheet')!);
    // 點在面板內不算點遮罩
    click(document.querySelector('.cedp-panel')!);
    expect(backStack).toHaveLength(1);
    act(() => { expect(backStack[0]?.()).toBe(true); });
    expect(onCancel).toHaveBeenCalledTimes(3);
    expect(onApply).not.toHaveBeenCalled();
  });

  it('打開時帶入已選日期並顯示第一個日期的月份；關掉再開，面板內沒按 ✓ 的改動不留', () => {
    const view = renderSheet({ initial: ['2030-08-09', '2030-07-03'] });
    expect(day('2030-07-03').getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('[data-date="2030-08-09"]')).toBeNull();
    click(day('2030-07-04'));
    view.rerender(h(EventDatePickerSheet, { ...view.props, open: false }));
    expect(document.querySelector('#ce-date-sheet')).toBeNull();
    expect(releaseBack).toHaveBeenCalledTimes(1);
    view.rerender(h(EventDatePickerSheet, { ...view.props, open: true }));
    expect(day('2030-07-04').getAttribute('aria-pressed')).toBe('false');
    expect(day('2030-07-03').getAttribute('aria-pressed')).toBe('true');
    click(document.querySelector('.cedp-done')!);
    expect(view.onApply).toHaveBeenLastCalledWith(['2030-07-03', '2030-08-09']);
  });

  it('已選的過去日期（編輯舊活動）仍可點，其他過去日期停用', () => {
    renderSheet({ initial: ['2030-05-02'], multiple: false });
    expect(day('2030-05-02').disabled).toBe(false);
    expect(day('2030-05-03').disabled).toBe(true);
  });

  it('單選模式：點另一天＝換成那天；再點已選那天不會變成沒有日期；沒有張數列', () => {
    const { onApply } = renderSheet({ multiple: false, initial: ['2030-05-20'] });
    expect(document.querySelector('.cedp-foot')).toBeNull();
    click(day('2030-05-20'));
    expect(day('2030-05-20').getAttribute('aria-pressed')).toBe('true');
    click(day('2030-05-21'));
    click(day('2030-05-22'));
    expect(document.querySelectorAll('.cedp-day[aria-pressed="true"]')).toHaveLength(1);
    click(document.querySelector('.cedp-done')!);
    expect(onApply).toHaveBeenCalledWith(['2030-05-22']);
  });

  it('最多 30 天：第 31 天不加入並提示', () => {
    const initial = Array.from({ length: 30 }, (_, i) => `2030-06-${String(i + 1).padStart(2, '0')}`);
    const { onApply } = renderSheet({ initial });
    act(() => { fireEvent.click(document.querySelector('[aria-label="form.date.nextMonth"]')!); });
    click(day('2030-07-01'));
    expect(showToast).toHaveBeenCalledWith('最多選擇 30 個日期');
    expect(day('2030-07-01').getAttribute('aria-pressed')).toBe('false');
    click(document.querySelector('.cedp-done')!);
    expect(onApply.mock.calls[0]?.[0]).toHaveLength(30);
  });

  it('上／下個月鈕換月；跨年也對', () => {
    renderSheet({ today: '2030-12-15' });
    act(() => { fireEvent.click(document.querySelector('[aria-label="form.date.nextMonth"]')!); });
    expect(day('2031-01-31')).toBeTruthy();
    act(() => { fireEvent.click(document.querySelector('[aria-label="form.date.prevMonth"]')!); });
    act(() => { fireEvent.click(document.querySelector('[aria-label="form.date.prevMonth"]')!); });
    expect(day('2030-11-30')).toBeTruthy();
  });

  it('鍵盤：只有一天可 Tab、打開聚焦游標日，方向鍵換日、PageDown 換月、Shift+PageDown 換年', () => {
    renderSheet({ initial: ['2030-05-31'] });
    const tabbable = document.querySelectorAll('#ce-date-sheet .cedp-day[tabindex="0"]');
    expect(tabbable).toHaveLength(1);
    expect(document.activeElement).toBe(day('2030-05-31'));
    const grid = document.querySelector('#ce-date-sheet .cedp-grid')!;
    act(() => { fireEvent.keyDown(grid, { key: 'ArrowRight' }); });
    expect(document.activeElement).toBe(day('2030-06-01'));
    act(() => { fireEvent.keyDown(grid, { key: 'ArrowUp' }); });
    expect(document.activeElement).toBe(day('2030-05-25'));
    act(() => { fireEvent.keyDown(grid, { key: 'PageDown' }); });
    expect(document.activeElement).toBe(day('2030-06-25'));
    act(() => { fireEvent.keyDown(grid, { key: 'PageDown', shiftKey: true }); });
    expect(document.activeElement).toBe(day('2031-06-25'));
    // 連按在重畫前也以最新游標計算（不吃掉按鍵）
    act(() => {
      fireEvent.keyDown(grid, { key: 'ArrowRight' });
      fireEvent.keyDown(grid, { key: 'ArrowRight' });
    });
    expect(document.activeElement).toBe(day('2031-06-27'));
  });

  it('月底換月取該月最後一天（1/31 → 2/28）', () => {
    renderSheet({ initial: ['2031-01-31'] });
    act(() => { fireEvent.keyDown(document.querySelector('#ce-date-sheet .cedp-grid')!, { key: 'PageDown' }); });
    expect(document.activeElement).toBe(day('2031-02-28'));
  });

  it('游標停在停用日時，改由本月第一個可選日接 Tab', () => {
    renderSheet({ today: '2030-05-10' });
    act(() => { fireEvent.keyDown(document.querySelector('#ce-date-sheet .cedp-grid')!, { key: 'ArrowLeft' }); });
    expect(day('2030-05-09').tabIndex).toBe(-1);
    expect(day('2030-05-10').tabIndex).toBe(0);
  });

  it('localTodayIso 用本機日期補零', () => {
    expect(localTodayIso(new Date(2030, 0, 5, 23, 59))).toBe('2030-01-05');
  });

  it('關閉時不渲染、不登記返回鍵', () => {
    renderSheet({ open: false });
    expect(document.querySelector('#ce-date-sheet')).toBeNull();
    expect(backStack).toHaveLength(0);
  });

  it('Esc＝取消；Tab／Shift+Tab 只在面板內循環', () => {
    const { onCancel, onApply } = renderSheet({ initial: ['2030-05-20'] });
    const panel = document.querySelector<HTMLElement>('#ce-date-sheet .cedp-panel')!;
    const cancel = document.querySelector<HTMLButtonElement>('.cedp-cancel')!;
    const lastDay = day('2030-05-20');
    expect(lastDay.tabIndex).toBe(0);
    // 最後一個可 Tab 的是游標日；往後 Tab 回到第一個（取消）
    lastDay.focus();
    act(() => { fireEvent.keyDown(lastDay, { key: 'Tab' }); });
    expect(document.activeElement).toBe(cancel);
    act(() => { fireEvent.keyDown(cancel, { key: 'Tab', shiftKey: true }); });
    expect(document.activeElement).toBe(lastDay);
    act(() => { fireEvent.keyDown(panel, { key: 'Escape' }); });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onApply).not.toHaveBeenCalled();
  });

  it('關閉後焦點回到打開面板的那顆鈕', () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    const view = renderSheet();
    expect(document.activeElement).not.toBe(opener);
    view.rerender(h(EventDatePickerSheet, { ...view.props, open: false }));
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});
