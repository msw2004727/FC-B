// 成員頁搜尋、背號排序、「未分組」篩選與清除條件（站長 12-08）。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClubViewer, TeamDoc, TeamRosterRow } from '../../data/types';
import { LegacyTeamMembersCard } from './LegacyTeamMembersCard';

vi.mock('@/ui/Toast', () => ({ toast: { show: vi.fn(), clear: vi.fn() } }));
vi.mock('@/data/user-roles', () => ({ getCachedUserLevel: () => 5 }));
vi.mock('../../data/subgroups', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/subgroups')>();
  return { ...actual, loadTeamSubgroups: vi.fn() };
});
const { loadTeamSubgroups } = await import('../../data/subgroups');

const team: TeamDoc = {
  id: 'team-1',
  _docId: 'team-1',
  name: '雷霆 FC',
  captainUid: 'mgr',
  memberMatchData: {
    mgr: { jerseyNumber: '9', position: '前鋒' },
    me: { jerseyNumber: '20', position: '中場' },
    u1: { jerseyNumber: '3', position: '前鋒' },
    u2: { jerseyNumber: '', position: '後衛' },
    u3: { jerseyNumber: '11', position: '' },
  },
} as TeamDoc;

function row(uid: string, name: string, roles: string[] = []): TeamRosterRow {
  return { uid, name, isMember: true, roles, user: { uid, name, teamIds: ['team-1'] } as never, labelKey: 'clubs.roster.member', isMissingName: false };
}
const roster = [row('mgr', '林主席', ['clubs.role.captain']), row('me', '我自己'), row('u1', '王小明'), row('u2', '李大華'), row('u3', '張阿偉')];

function viewer(uid: string, teamIds = ['team-1']): ClubViewer {
  return { uid, teamIds: new Set(teamIds), hasPermission: () => false };
}
const renderCard = (v: ClubViewer) =>
  render(<LegacyTeamMembersCard team={team} roster={roster} viewer={v} onTeamChanged={vi.fn()} onOpenProfile={vi.fn()} />);
const memberOrder = (c: Element, sec = 'member') =>
  Array.from(c.querySelectorAll(`.td-mc-sec.is-${sec} [data-member-key]`)).map((el) => el.getAttribute('data-member-key'));
const total = (c: Element) => c.querySelector('.td-member-total')?.textContent;
const pick = (triggerIndex: number, name: string) => {
  fireEvent.click(document.querySelectorAll<HTMLElement>('.td-mc-filter .td-gf-trigger')[triggerIndex]!);
  fireEvent.click(screen.getByRole('menuitemradio', { name: new RegExp(`^${name}`) }));
};

beforeEach(() => {
  vi.mocked(loadTeamSubgroups).mockResolvedValue({ groups: [{ id: 'sg01', gen: 1, name: 'A 隊', memberUids: ['mgr', 'u1'] }], takenIds: ['sg01'] } as never);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('LegacyTeamMembersCard 搜尋與排序', () => {
  it('搜尋暱稱或位置：人數顯示「符合／全部」，清除搜尋鈕還原', async () => {
    const { container } = renderCard(viewer('me'));
    const input = await screen.findByRole('searchbox', { name: '搜尋成員' });
    fireEvent.input(input, { target: { value: '前鋒' } });
    expect(total(container)).toBe('2／5');
    expect(container.querySelector('[data-member-key="uid:u2"]')).toBeNull();
    fireEvent.input(input, { target: { value: '小明' } });
    expect(memberOrder(container)).toEqual(['uid:u1']);
    fireEvent.click(screen.getByRole('button', { name: '清除搜尋' }));
    expect(total(container)).toBe('5 位成員');
  });

  it('背號完全相符：輸入 1 不會比中 11', async () => {
    const { container } = renderCard(viewer('me'));
    fireEvent.input(await screen.findByRole('searchbox'), { target: { value: '1' } });
    expect(container.querySelector('.td-mc-noresult')?.textContent).toContain('找不到符合的成員');
    fireEvent.input(screen.getByRole('searchbox'), { target: { value: '11' } });
    expect(memberOrder(container)).toEqual(['uid:u3']);
  });

  it('背號排序在各段內進行、自己仍置頂、沒有背號最後；清除條件回預設', async () => {
    const { container } = renderCard(viewer('me'));
    await screen.findByRole('searchbox');
    expect(memberOrder(container)).toEqual(['uid:me', 'uid:u1', 'uid:u2', 'uid:u3']);
    pick(1, '背號 小→大');
    expect(memberOrder(container)).toEqual(['uid:me', 'uid:u1', 'uid:u3', 'uid:u2']);
    expect(memberOrder(container, 'manager')).toEqual(['uid:mgr']);
    pick(1, '背號 大→小');
    expect(memberOrder(container)).toEqual(['uid:me', 'uid:u3', 'uid:u1', 'uid:u2']);
    // 只排序不縮小名單：人數仍是「5 位成員」，但出現「清除條件」。
    expect(total(container)).toBe('5 位成員');
    fireEvent.click(screen.getByRole('button', { name: '清除條件' }));
    expect(memberOrder(container)).toEqual(['uid:me', 'uid:u1', 'uid:u2', 'uid:u3']);
    expect(screen.queryByRole('button', { name: '清除條件' })).toBeNull();
  });

  it('小組選單有「未分組」：只留不屬於任何小組的人，人數正確', async () => {
    const { container } = renderCard(viewer('me'));
    await waitFor(() => expect(container.querySelectorAll('.td-mc-filter .td-gf-trigger').length).toBe(2));
    fireEvent.click(container.querySelectorAll<HTMLElement>('.td-mc-filter .td-gf-trigger')[0]!);
    const opt = screen.getByRole('menuitemradio', { name: /^未分組/ });
    expect(opt.textContent).toContain('3');
    fireEvent.click(opt);
    expect(total(container)).toBe('3／5');
    expect(memberOrder(container)).toEqual(['uid:me', 'uid:u2', 'uid:u3']);
    expect(container.querySelector('.td-mc-sec.is-manager')).toBeNull();
  });

  it('沒有結果時顯示空狀態，按「清除條件」全部還原', async () => {
    const { container } = renderCard(viewer('me'));
    fireEvent.input(await screen.findByRole('searchbox'), { target: { value: '不存在的人' } });
    expect(total(container)).toBe('0／5');
    const empty = container.querySelector<HTMLElement>('.td-mc-noresult')!;
    fireEvent.click(empty.querySelector('button')!);
    expect(total(container)).toBe('5 位成員');
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
  });

  it('切換俱樂部後搜尋與排序回預設；清除後焦點回搜尋框', async () => {
    const { container, rerender } = renderCard(viewer('me'));
    const input = await screen.findByRole('searchbox');
    fireEvent.input(input, { target: { value: '前鋒' } });
    pick(1, '背號 大→小');
    fireEvent.click(screen.getByRole('button', { name: '清除搜尋' }));
    expect(document.activeElement).toBe(screen.getByRole('searchbox'));
    fireEvent.input(screen.getByRole('searchbox'), { target: { value: '前鋒' } });
    const team2 = { ...team, id: 'team-2', _docId: 'team-2' } as TeamDoc;
    rerender(<LegacyTeamMembersCard team={team2} roster={roster} viewer={viewer('me', ['team-2'])} onTeamChanged={vi.fn()} onOpenProfile={vi.fn()} />);
    await waitFor(() => expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe(''));
    expect(total(container)).toBe('5 位成員');
    expect(screen.queryByRole('button', { name: '清除條件' })).toBeNull();
    expect(memberOrder(container)).toEqual(['uid:me', 'uid:u1', 'uid:u2', 'uid:u3']);
  });

  it('非本隊成員看不到小組篩選，但仍可搜尋與排序', async () => {
    const { container } = renderCard(viewer('outsider', []));
    await screen.findByRole('searchbox');
    expect(loadTeamSubgroups).not.toHaveBeenCalled();
    expect(container.querySelectorAll('.td-mc-filter .td-gf-trigger').length).toBe(1);
    pick(0, '背號 大→小');
    expect(memberOrder(container)).toEqual(['uid:me', 'uid:u3', 'uid:u1', 'uid:u2']);
  });
});
