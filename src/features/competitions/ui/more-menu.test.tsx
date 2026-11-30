// 賽事詳情頁右上「⋮」選單（站長賽事回饋第 4 項）：讀屏屬性與鍵盤操作。
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MoreMenu, type MoreMenuItem } from './more-menu';

afterEach(() => {
  cleanup();
});

function setup(initialOpen = false) {
  const picked: string[] = [];
  const items: MoreMenuItem[] = [
    { key: 'report', label: '檢舉', onSelect: () => picked.push('report') },
    { key: 'reports', label: '檢舉紀錄', onSelect: () => picked.push('reports') },
    { key: 'hide', label: '下架', danger: true, onSelect: () => picked.push('hide') },
    { key: 'delete', label: '刪除賽事', danger: true, onSelect: () => picked.push('delete') },
  ];
  render(
    <div>
      <header class="cps-top"><MoreMenu label="更多" items={items} initialOpen={initialOpen} /></header>
      <button type="button">外面</button>
    </div>,
  );
  const trigger = screen.getByRole('button', { name: '更多' });
  return { picked, trigger };
}

function menuItems(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')];
}

describe('右上「⋮」選單', () => {
  it('讀屏：觸發鈕 aria-haspopup="menu"、aria-expanded；打開後 aria-controls 指到 role="menu"（名稱「更多」），列是 menuitem、不在 Tab 順序裡', () => {
    const { trigger } = setup();
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.hasAttribute('aria-controls')).toBe(false);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const menu = document.querySelector('[role="menu"]') as HTMLElement;
    expect(menu.getAttribute('aria-label')).toBe('更多');
    expect(trigger.getAttribute('aria-controls')).toBe(menu.id);
    expect(menu.id).not.toBe('');
    expect(menuItems().map((node) => node.textContent)).toEqual(['檢舉', '檢舉紀錄', '下架', '刪除賽事']);
    expect(menuItems().map((node) => node.tabIndex)).toEqual([-1, -1, -1, -1]);
    expect(menuItems().map((node) => node.classList.contains('cps-menu__danger'))).toEqual([false, false, true, true]);
  });

  it('點按打開焦點到第一列；再點一次收起', () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    expect(document.activeElement).toBe(menuItems()[0]);
    fireEvent.click(trigger);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('觸發鈕上 ↓ 打開到第一列、↑ 打開到最後一列', () => {
    const { trigger } = setup();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toBe('檢舉');
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
    fireEvent.keyDown(trigger, { key: 'ArrowUp' });
    expect(document.activeElement?.textContent).toBe('刪除賽事');
  });

  it('列上 ↓↑ 繞回、Home／End 跳頭尾', () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    const at = (): string => document.activeElement?.textContent ?? '';
    const key = (k: string): void => { fireEvent.keyDown(document.activeElement as HTMLElement, { key: k }); };
    key('ArrowDown');
    expect(at()).toBe('檢舉紀錄');
    key('ArrowDown');
    key('ArrowDown');
    expect(at()).toBe('刪除賽事');
    key('ArrowDown');
    expect(at()).toBe('檢舉');
    key('ArrowUp');
    expect(at()).toBe('刪除賽事');
    key('Home');
    expect(at()).toBe('檢舉');
    key('End');
    expect(at()).toBe('刪除賽事');
  });

  it('Esc 收起、焦點回觸發鈕；觸發鈕上按 Esc 也收起', () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    fireEvent.keyDown(menuItems()[2] as HTMLElement, { key: 'Escape' });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    fireEvent.click(trigger);
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Escape' });
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it('選一列：只執行一次、收起、焦點先回觸發鈕', () => {
    const { trigger, picked } = setup();
    fireEvent.click(trigger);
    fireEvent.click(menuItems()[3] as HTMLElement);
    expect(picked).toEqual(['delete']);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('Tab 移出就收起；點外面收起、不執行任何一列', () => {
    const { trigger, picked } = setup();
    fireEvent.click(trigger);
    fireEvent.keyDown(menuItems()[0] as HTMLElement, { key: 'Tab' });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    fireEvent.click(trigger);
    fireEvent.pointerDown(screen.getByRole('button', { name: '外面' }));
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(picked).toEqual([]);
  });

  it('點選單裡面不會被當成點外面', () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    fireEvent.pointerDown(menuItems()[1] as HTMLElement);
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
  });

  it('harness 首屏展開：不搬焦點', () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    setup(true);
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    expect(focus).not.toHaveBeenCalled();
    focus.mockRestore();
  });
});
