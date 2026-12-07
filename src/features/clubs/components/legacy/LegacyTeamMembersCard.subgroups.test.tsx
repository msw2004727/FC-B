// 成員卡的俱樂部小組：標頭「小組」鈕只給主席經理以上、教練在編輯模式貼標、成員看得到標籤、非成員不讀、舊課程分組標籤隱藏。
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClubViewer, TeamDoc, TeamRosterRow } from '../../data/types';
import { LegacyTeamMembersCard } from './LegacyTeamMembersCard';

vi.mock('@/ui/Toast', () => ({ toast: { show: vi.fn(), clear: vi.fn() } }));
vi.mock('@/data/user-roles', () => ({ getCachedUserLevel: () => 5 }));
vi.mock('../../data/subgroups', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/subgroups')>();
  return {
    ...actual,
    loadTeamSubgroups: vi.fn(),
    createTeamSubgroup: vi.fn(),
    renameTeamSubgroup: vi.fn(),
    deleteTeamSubgroup: vi.fn(),
    saveMemberSubgroups: vi.fn(),
  };
});

const { loadTeamSubgroups, saveMemberSubgroups } = await import('../../data/subgroups');

const team: TeamDoc = {
  id: 'team-1',
  _docId: 'team-1',
  name: '雷霆 FC',
  type: 'education',
  captainUid: 'mgr',
  leaderUids: ['lead'],
  coachUids: ['coach'],
};

function row(uid: string, name: string, extra: Record<string, unknown> = {}): TeamRosterRow {
  return {
    uid,
    name,
    isMember: true,
    roles: [],
    user: { uid, name, teamIds: ['team-1'], ...extra } as never,
    labelKey: 'clubs.roster.member',
    isMissingName: false,
  };
}

const roster = [row('mgr', '林主席'), row('coach', '陳教練'), row('u1', '王小明', { groupName: '初級班' }), row('u2', '李大華')];
const groups = [
  { id: 'sg01', gen: 1, name: 'A 隊', memberUids: ['coach', 'u1', 'gone'] },
  { id: 'sg02', gen: 2, name: 'B 隊', memberUids: ['u2'] },
];

function viewer(uid: string, teamIds = ['team-1']): ClubViewer {
  return { uid, teamIds: new Set(teamIds), hasPermission: () => false };
}

function renderCard(v: ClubViewer) {
  return render(
    <LegacyTeamMembersCard team={team} roster={roster} viewer={v} onTeamChanged={vi.fn()} onOpenProfile={vi.fn()} />,
  );
}

beforeEach(() => {
  vi.mocked(loadTeamSubgroups).mockResolvedValue({
    groups: groups.map((g) => ({ ...g, memberUids: [...g.memberUids] })),
    takenIds: groups.map((g) => g.id),
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('LegacyTeamMembersCard 俱樂部小組', () => {
  it('主席看到「小組」鈕與成員標籤；小組管理只算還在俱樂部的人，未滿 15 組不顯示組數', async () => {
    const { container } = renderCard(viewer('mgr'));
    const head = await screen.findByRole('button', { name: '編輯小組' });
    expect(loadTeamSubgroups).toHaveBeenCalledWith('team-1');
    // 站長 12-02：「編輯小組」與「成員管理」並排在右側（同一個 .sg-head-actions），不置中。
    const actions = head.closest('.sg-head-actions');
    expect(actions).toBeTruthy();
    expect(actions?.contains(screen.getByRole('button', { name: '成員管理' }))).toBe(true);
    const u1 = container.querySelector('[data-member-key="uid:u1"]')!;
    expect(Array.from(u1.querySelectorAll('.td-mc-grp-item')).map((el) => el.textContent)).toEqual(['A 隊']);
    fireEvent.click(head);
    const first = document.body.querySelector<HTMLElement>('[data-subgroup-id="sg01"]')!;
    expect(within(first).getByText('A 隊')).toBeTruthy();
    expect(within(first).getByText('2 人')).toBeTruthy();
    expect(document.body.textContent).not.toContain('／20 個小組');
  });

  it('舊課程「分組」標籤（含「未分組」）不再顯示', async () => {
    const { container } = renderCard(viewer('mgr'));
    await screen.findByRole('button', { name: '編輯小組' });
    expect(container.textContent).not.toContain('初級班');
    expect(container.textContent).not.toContain('未分組');
  });

  it('教練編輯模式每列有貼標鈕，可替自己勾選小組', async () => {
    vi.mocked(saveMemberSubgroups).mockImplementation(async (_doc, uid, list, ids) =>
      list.map((g) => ({ ...g, memberUids: ids.has(g.id) ? [...new Set([...g.memberUids, uid])] : g.memberUids.filter((m) => m !== uid) })));
    const { container } = renderCard(viewer('coach'));
    await waitFor(() => expect(container.querySelector('.td-mc-grp-item')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '成員管理' }));
    const coachRow = container.querySelector<HTMLElement>('[data-member-key="uid:coach"]')!;
    fireEvent.click(within(coachRow).getByRole('button', { name: '設定小組' }));
    expect(screen.getByText('設定小組：陳教練（你）')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'B 隊' }));
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    await waitFor(() => expect(saveMemberSubgroups).toHaveBeenCalledTimes(1));
    const [docId, uid, , ids] = vi.mocked(saveMemberSubgroups).mock.calls[0]!;
    expect(docId).toBe('team-1');
    expect(uid).toBe('coach');
    expect([...ids].sort()).toEqual(['sg01', 'sg02']);
    await waitFor(() =>
      expect(Array.from(coachRow.querySelectorAll('.td-mc-grp-item')).map((el) => el.textContent)).toEqual(['A 隊', 'B 隊']));
  });

  it('教練有「編輯小組」入口，但只看到邀請連結鈕：沒有新增、改名、刪除', async () => {
    renderCard(viewer('coach'));
    fireEvent.click(await screen.findByRole('button', { name: '編輯小組' }));
    const first = document.body.querySelector<HTMLElement>('[data-subgroup-id="sg01"]')!;
    expect(within(first).getByRole('button', { name: '邀請連結' })).toBeTruthy();
    expect(within(first).queryByRole('button', { name: '改名' })).toBeNull();
    expect(within(first).queryByRole('button', { name: '刪除' })).toBeNull();
    expect(document.body.querySelector('.sg-add')).toBeNull();
    fireEvent.click(within(first).getByRole('button', { name: '邀請連結' }));
    expect(await screen.findByText('「A 隊」邀請連結')).toBeTruthy();
  });

  it('主席的小組管理仍有新增、改名、刪除', async () => {
    renderCard(viewer('mgr'));
    fireEvent.click(await screen.findByRole('button', { name: '編輯小組' }));
    const first = document.body.querySelector<HTMLElement>('[data-subgroup-id="sg01"]')!;
    expect(within(first).getByRole('button', { name: '改名' })).toBeTruthy();
    expect(within(first).getByRole('button', { name: '刪除' })).toBeTruthy();
    expect(document.body.querySelector('.sg-add')).toBeTruthy();
  });

  it('教練在沒有任何小組時沒有「編輯小組」入口', async () => {
    vi.mocked(loadTeamSubgroups).mockResolvedValue({ groups: [], takenIds: [] });
    renderCard(viewer('coach'));
    await waitFor(() => expect(loadTeamSubgroups).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByRole('button', { name: '編輯小組' })).toBeNull();
  });

  it('一般成員看得到標籤但沒有入口；非成員不發查詢', async () => {
    const { container, unmount } = renderCard(viewer('u2'));
    await waitFor(() => expect(container.querySelector('.td-mc-grp-item')).toBeTruthy());
    expect(screen.queryByRole('button', { name: '編輯小組' })).toBeNull();
    unmount();
    renderCard(viewer('outsider', ['other']));
    await Promise.resolve();
    expect(loadTeamSubgroups).toHaveBeenCalledTimes(1);
  });

  // 站長 2026-12-02：管理員、總管都有編輯模式；教練以上都能貼小組。admin／super_admin 在前端都以 team.manage_all 判斷（super_admin 具全部權限碼）。
  it.each([
    ['admin（team.manage_all）', { uid: 'adm', teamIds: new Set<string>(), hasPermission: (c: string) => c === 'team.manage_all' }],
    ['super_admin（全部權限碼）', { uid: 'sup', teamIds: new Set<string>(), hasPermission: () => true }],
    ['擁有者（ownerUid）', viewer('own', [])],
    ['建立者（creatorUid）', viewer('crt', [])],
    ['舊 leaderUid 經理', viewer('oldlead', [])],
    ['教練', viewer('coach')],
  ] as [string, ClubViewer][])('%s 看得到成員管理與貼標鈕', async (_label, v) => {
    const t: TeamDoc = { ...team, ownerUid: 'own', creatorUid: 'crt', leaderUid: 'oldlead' };
    const { container } = render(
      <LegacyTeamMembersCard team={t} roster={roster} viewer={v} onTeamChanged={vi.fn()} onOpenProfile={vi.fn()} />,
    );
    await waitFor(() => expect(container.querySelector('.td-mc-grp-item')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '成員管理' }));
    await waitFor(() => expect(container.querySelectorAll('.sg-tag-btn').length).toBe(roster.length));
  });

  it('一般成員看不到成員管理與貼標鈕', async () => {
    const { container } = renderCard(viewer('u2'));
    await waitFor(() => expect(container.querySelector('.td-mc-grp-item')).toBeTruthy());
    expect(screen.queryByRole('button', { name: '成員管理' })).toBeNull();
    expect(container.querySelector('.sg-tag-btn')).toBeNull();
  });

  it('全站管理（非擁有者）進編輯模式：有貼標、備註、背號、升降；沒有剔除鈕（後端 removeTeamMember 不放行）', async () => {
    const admin: ClubViewer = { uid: 'adm', teamIds: new Set(), hasPermission: (c) => c === 'team.manage_all' };
    const { container } = renderCard(admin);
    await waitFor(() => expect(container.querySelector('.td-mc-grp-item')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '成員管理' }));
    const u1 = container.querySelector<HTMLElement>('[data-member-key="uid:u1"]')!;
    await waitFor(() => expect(u1.querySelector('.sg-tag-btn')).toBeTruthy());
    expect(u1.querySelector('.td-member-note-edit-btn')).toBeTruthy();
    expect(u1.querySelector('.td-member-match-edit-btn')).toBeTruthy();
    expect(u1.querySelector('.td-member-remove-btn')).toBeNull();
  });

  it('舊 leaderUid 經理進編輯模式：沒有剔除與升降鈕（後端不放行）', async () => {
    const t: TeamDoc = { ...team, leaderUid: 'oldlead' };
    const { container } = render(
      <LegacyTeamMembersCard team={t} roster={roster} viewer={viewer('oldlead', [])} onTeamChanged={vi.fn()} onOpenProfile={vi.fn()} />,
    );
    await waitFor(() => expect(container.querySelector('.td-mc-grp-item')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '成員管理' }));
    const u1 = container.querySelector<HTMLElement>('[data-member-key="uid:u1"]')!;
    await waitFor(() => expect(u1.querySelector('.sg-tag-btn')).toBeTruthy());
    expect(u1.querySelector('.td-member-remove-btn')).toBeNull();
    expect(u1.querySelector('.td-member-role-action-btn')).toBeNull();
  });

  it('沒有小組時教練看不到貼標鈕', async () => {
    vi.mocked(loadTeamSubgroups).mockResolvedValue({ groups: [], takenIds: [] });
    const { container } = renderCard(viewer('coach'));
    await waitFor(() => expect(loadTeamSubgroups).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: '成員管理' }));
    await Promise.resolve();
    expect(container.querySelector('.sg-tag-btn')).toBeNull();
  });
});
