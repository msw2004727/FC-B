// 手動勾選彈窗：篩選五個、排序、全選、inRoster 停用、空清單文字。
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BulkMember } from '../data/bulk-roster';
import type { CompetitionsT } from '../i18n';
import { BulkPickSheet } from './bulk-pick-sheet';

const ct = ((key: string, params?: Record<string, unknown>) => {
  let text = key;
  for (const [name, value] of Object.entries(params ?? {})) text = text.replace(`{${name}}`, String(value));
  return text;
}) as unknown as CompetitionsT;

function member(uid: string, name: string, role: BulkMember['role'], joinedAtMs: number | null = 1000): BulkMember {
  return { uid, name, role, joinedAtMs };
}

const FIXTURES: BulkMember[] = [
  member('u1', '小明', 'member', 3000),
  member('u2', '阿明', 'coach', 1000),
  member('u3', '隊長', 'staff', 2000),
];

afterEach(() => { cleanup(); });

describe('BulkPickSheet', () => {
  it('五個篩選都在、沒有資格不符；切到「幹部」只留 staff', () => {
    render(<BulkPickSheet ct={ct} members={FIXTURES} inRoster={new Set()} initialPicked={[]} onSubmit={() => undefined} onClose={() => undefined} />);
    for (const key of ['bulkFilterAll', 'bulkFilterStaff', 'bulkFilterCoach', 'bulkFilterMember', 'bulkFilterInRoster']) {
      expect(screen.getByText(key)).toBeTruthy();
    }
    expect(screen.queryByText(/資格不符/)).toBeNull();
    fireEvent.click(screen.getByText('bulkFilterStaff'));
    expect(screen.queryByText('小明')).toBeNull();
    expect(screen.queryByText('阿明')).toBeNull();
    expect(screen.getByText('隊長')).toBeTruthy();
  });

  it('排序改變列表順序（暱稱 vs 加入時間）', () => {
    render(
      <BulkPickSheet ct={ct} members={FIXTURES} inRoster={new Set()} initialPicked={[]} onSubmit={() => undefined} onClose={() => undefined} />,
    );
    const namesInOrder = (): string[] =>
      [...document.querySelectorAll('ul.cps-list li label')].map((el) => el.textContent ?? '');
    // 預設暱稱排序：小明、阿明、隊長（zh-Hant locale）
    expect(namesInOrder()).toEqual(['小明', '阿明', '隊長']);
    fireEvent.click(screen.getByText('bulkSortJoinedAt'));
    // 加入時間：阿明(1000)、隊長(2000)、小明(3000)
    expect(namesInOrder()).toEqual(['阿明', '隊長', '小明']);
  });

  it('全選只作用在目前篩選後、不在 inRoster 的列', () => {
    render(
      <BulkPickSheet
        ct={ct}
        members={FIXTURES}
        inRoster={new Set(['u3'])}
        initialPicked={[]}
        onSubmit={() => undefined}
        onClose={() => undefined}
      />,
    );
    fireEvent.click(screen.getByText('bulkSelectAll'));
    // 已勾數：u1 + u2（u3 在 inRoster 不計）
    expect(screen.getByText('bulkPickedCount'.replace('{count}', '2'))).toBeTruthy();
  });

  it('inRoster 的列勾起且停用', () => {
    render(
      <BulkPickSheet
        ct={ct}
        members={FIXTURES}
        inRoster={new Set(['u1'])}
        initialPicked={[]}
        onSubmit={() => undefined}
        onClose={() => undefined}
      />,
    );
    const checkboxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    const xiaoming = checkboxes.find((cb) => cb.closest('label')?.textContent?.includes('小明'));
    expect(xiaoming?.checked).toBe(true);
    expect(xiaoming?.disabled).toBe(true);
  });

  it('篩選後沒有列顯示空字串', () => {
    render(
      <BulkPickSheet
        ct={ct}
        members={FIXTURES}
        inRoster={new Set()}
        initialPicked={[]}
        onSubmit={() => undefined}
        onClose={() => undefined}
      />,
    );
    fireEvent.click(screen.getByText('bulkFilterInRoster'));
    expect(screen.getByText('bulkPickEmpty')).toBeTruthy();
  });
});
