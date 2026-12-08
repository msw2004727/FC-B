// 手動勾選彈窗（背號第三階段方案 A）：身分、排序兩個下拉；第一列「全選（N 人）」可半勾；inRoster 停用並標「已在名單」；空清單文字。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BulkMember } from '../data/bulk-roster';
import type { CompetitionsT } from '../i18n';
import { BulkPickSheet, PickMembersRow } from './bulk-pick-sheet';

const ct = ((key: string, params?: Record<string, unknown>) => {
  let text = key;
  for (const value of Object.values(params ?? {})) text += `:${String(value)}`;
  return text;
}) as unknown as CompetitionsT;

function member(uid: string, nm: string, role: BulkMember['role'], joinedAtMs: number | null = 1000): BulkMember {
  return { uid, name: nm, role, joinedAtMs };
}

const FIXTURES: BulkMember[] = [
  member('u1', '小明', 'member', 3000),
  member('u2', '阿明', 'coach', 1000),
  member('u3', '幹部', 'staff', 2000),
];

afterEach(() => { cleanup(); });

function selects(): HTMLSelectElement[] {
  return [...document.querySelectorAll('select')] as HTMLSelectElement[];
}

/** 下拉改值：發原生 change（載了 preact/compat 時 fireEvent.change 會改發 input，Select 收不到）。 */
function pick(select: HTMLSelectElement, value: string): void {
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function names(): string[] {
  return [...document.querySelectorAll('ul.cps-list li:not(.cps-picklist__all) label')].map((el) => el.textContent ?? '');
}

function allBox(): HTMLInputElement {
  return document.querySelector('.cps-picklist__all input') as HTMLInputElement;
}

describe('BulkPickSheet', () => {
  it('兩個下拉：身分五個選項、排序三個；不再有 Chip 與全選／取消全選鈕；切到「幹部」只留 staff', async () => {
    render(<BulkPickSheet ct={ct} members={FIXTURES} inRoster={new Set()} initialPicked={[]} onSubmit={() => undefined} onClose={() => undefined} />);
    const [filter, sort] = selects();
    expect(selects()).toHaveLength(2);
    expect([...filter!.options].map((o) => o.label)).toEqual(['bulkFilterAll', 'bulkFilterStaff', 'bulkFilterCoach', 'bulkFilterMember', 'bulkFilterInRoster']);
    expect([...sort!.options].map((o) => o.label)).toEqual(['bulkSortNickname', 'bulkSortJoinedAt', 'bulkSortRole']);
    expect(document.querySelector('.cps-chips')).toBeNull();
    expect(screen.queryByRole('button', { name: 'bulkSelectAll' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'bulkDeselectAll' })).toBeNull();
    pick(filter!, 'staff');
    await waitFor(() => expect(names()).toEqual(['幹部']));
  });

  it('排序改變列表順序（暱稱 vs 加入時間）', async () => {
    render(<BulkPickSheet ct={ct} members={FIXTURES} inRoster={new Set()} initialPicked={[]} onSubmit={() => undefined} onClose={() => undefined} />);
    expect(names()).toEqual(['小明', '阿明', '幹部']);
    pick(selects()[1]!, 'joinedAt');
    await waitFor(() => expect(names()).toEqual(['阿明', '幹部', '小明']));
  });

  it('全選列：N＝可勾選人數（已在名單不算）；部分勾＝半勾；點一下全勾、再點全不勾；已勾 N 人在同一列', () => {
    render(<BulkPickSheet ct={ct} members={FIXTURES} inRoster={new Set(['u3'])} initialPicked={['u1']} onSubmit={() => undefined} onClose={() => undefined} />);
    const row = document.querySelector('.cps-picklist__all') as HTMLElement;
    expect(row.textContent).toContain('bulkSelectAllN:2');
    expect(row.textContent).toContain('bulkPickedCount:1');
    expect(allBox().getAttribute('aria-checked')).toBe('mixed');
    fireEvent.click(allBox());
    expect(allBox().getAttribute('aria-checked')).toBe('true');
    expect(row.textContent).toContain('bulkPickedCount:2');
    fireEvent.click(allBox());
    expect(allBox().getAttribute('aria-checked')).toBe('false');
    expect(row.textContent).toContain('bulkPickedCount:0');
  });

  it('全選只作用在目前篩選結果：篩「教練」全選只勾阿明', async () => {
    const onSubmit = vi.fn();
    render(<BulkPickSheet ct={ct} members={FIXTURES} inRoster={new Set()} initialPicked={[]} onSubmit={onSubmit} onClose={() => undefined} />);
    pick(selects()[0]!, 'coach');
    await waitFor(() => expect(document.querySelector('.cps-picklist__all')?.textContent).toContain('bulkSelectAllN:1'));
    fireEvent.click(allBox());
    fireEvent.click(screen.getByRole('button', { name: 'submit' }));
    expect(onSubmit).toHaveBeenCalledWith(['u2']);
  });

  it('全部都已在名單：全選列停用（N 為 0）', () => {
    render(<BulkPickSheet ct={ct} members={FIXTURES} inRoster={new Set(['u1', 'u2', 'u3'])} initialPicked={[]} onSubmit={() => undefined} onClose={() => undefined} />);
    expect(allBox().disabled).toBe(true);
    expect(document.querySelector('.cps-picklist__all')?.textContent).toContain('bulkSelectAllN:0');
  });

  it('inRoster 的列勾起、停用，並標「已在名單」', () => {
    render(<BulkPickSheet ct={ct} members={FIXTURES} inRoster={new Set(['u1'])} initialPicked={[]} onSubmit={() => undefined} onClose={() => undefined} />);
    const xiaoming = screen.getByRole('checkbox', { name: '小明' }) as HTMLInputElement;
    expect(xiaoming.checked).toBe(true);
    expect(xiaoming.disabled).toBe(true);
    expect(xiaoming.closest('li')?.textContent).toContain('bulkFilterInRoster');
    expect(screen.getByRole('checkbox', { name: '阿明' }).closest('li')?.textContent).not.toContain('bulkFilterInRoster');
  });

  it('篩選後沒有列顯示空字串', async () => {
    render(<BulkPickSheet ct={ct} members={FIXTURES} inRoster={new Set()} initialPicked={[]} onSubmit={() => undefined} onClose={() => undefined} />);
    pick(selects()[0]!, 'inRoster');
    expect(await screen.findByText('bulkPickEmpty')).toBeTruthy();
  });
});

describe('PickMembersRow（手動勾選整列入口）', () => {
  it('沒勾：未勾選；有勾：已勾 N 人；點整列開勾選頁', () => {
    const onOpen = vi.fn();
    const { rerender } = render(<PickMembersRow ct={ct} count={0} onOpen={onOpen} />);
    const row = screen.getByRole('button');
    expect(row.textContent).toContain('bulkPickRow');
    expect(row.textContent).toContain('bulkPickNone');
    rerender(<PickMembersRow ct={ct} count={3} onOpen={onOpen} />);
    expect(screen.getByRole('button').textContent).toContain('bulkPickedCount:3');
    fireEvent.click(screen.getByRole('button'));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
