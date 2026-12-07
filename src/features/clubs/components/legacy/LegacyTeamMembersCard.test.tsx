import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';
import type { ClubViewer, TeamDoc, TeamRosterRow } from '../../data/types';
import { LegacyTeamMembersCard } from './LegacyTeamMembersCard';
import {
  changeMemberRole,
  saveMemberActivityNote,
  type RoleChangeResult,
} from './member-management-actions';

vi.mock('@/ui/Toast', () => ({
  toast: { show: vi.fn(), clear: vi.fn() },
}));

vi.mock('./member-management-actions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./member-management-actions')>();
  return {
    ...actual,
    changeMemberRole: vi.fn(),
    saveMemberActivityNote: vi.fn(),
  };
});

function makeViewer(uid: string): ClubViewer {
  return {
    uid,
    teamIds: new Set(['team-1']),
    hasPermission: () => false,
  };
}

const memberViewer = makeViewer('u1');
const managerViewer = makeViewer('manager');

function requiredElement<T extends Element>(element: T | null): T {
  if (!element) throw new Error('Expected element');
  return element;
}

function rowElement(container: Element, uid: string): HTMLElement {
  return requiredElement(
    container.querySelector<HTMLElement>(`[data-member-key="uid:${uid}"]`),
  );
}

function enterEditMode(): void {
  fireEvent.click(screen.getByRole('button', { name: '成員管理' }));
}

function dialogButton(pattern: RegExp): HTMLButtonElement {
  // ASSUMPTION: 未附對話框完整 DOM；操作真元件中可見的確認／儲存／取消按鈕。
  const button = Array.from(
    document.body.querySelectorAll<HTMLButtonElement>('button'),
  ).find((candidate) => pattern.test(candidate.textContent?.trim() ?? ''));
  if (!button) throw new Error(`Missing dialog button: ${pattern.source}`);
  return button;
}

function noteEditor(): HTMLTextAreaElement {
  return requiredElement(document.body.querySelector<HTMLTextAreaElement>('textarea'));
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

vi.mock('@/data/user-roles', () => ({
  getCachedUserLevel: () => 5,
}));

function makeRow(overrides: Partial<TeamRosterRow> & { uid: string }): TeamRosterRow {
  return {
    uid: overrides.uid,
    name: overrides.name ?? '王小明',
    isMember: overrides.isMember ?? true,
    roles: overrides.roles ?? [],
    // 測試同步更新
    // ASSUMPTION: 既有有 user 的列原本代表在隊使用者；補齊測試文件的成員資格。
    // 明確傳入的 teamIds／teamId 優先保留，讓離隊與 legacy 案例使用真實輸入。
    user: overrides.user
      ? {
          ...(
            overrides.user.teamIds === undefined && overrides.user.teamId === undefined
              ? { teamIds: ['team-1'] }
              : {}
          ),
          ...overrides.user,
        }
      : null,
    labelKey: overrides.labelKey ?? 'clubs.roster.member',
    isMissingName: overrides.isMissingName ?? false,
  };
}

describe('LegacyTeamMembersCard', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(saveMemberActivityNote).mockResolvedValue({ ok: true });
    vi.mocked(changeMemberRole).mockResolvedValue({
      ok: true,
      target: { key: 'coach', level: 1, direction: 'promote' },
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const baseTeam: TeamDoc = {
    id: 'team-1',
    name: 'FC 測試',
    type: 'competitive',
    captainUid: 'manager',
  };

  it('輸出 A 的主要 DOM 結構、id、class 與成員總數', () => {
    const roster: TeamRosterRow[] = [
      makeRow({ uid: 'u1', name: '主席甲', roles: ['clubs.role.captain'] }),
      makeRow({ uid: 'u2', name: '隊員乙' }),
    ];

    const { container } = render(
      <LegacyTeamMembersCard
        team={baseTeam}
        roster={roster}
        viewer={memberViewer}
        onTeamChanged={vi.fn()}
        onOpenProfile={vi.fn()}
      />,
    );

    const section = container.querySelector('section#team-members-section.td-member-management-panel');
    expect(section).not.toBeNull();
    expect(container.querySelector('.td-member-panel-pad')).not.toBeNull();
    expect(container.querySelector('#team-members-toggle.td-member-top')).not.toBeNull();
    expect(container.querySelector('.td-member-total')?.textContent).toBe('2 位成員');
    // 站長 12-06 第五輪：清單列改成依角色分段的卡片。
    expect(section?.classList.contains('td-member-cards')).toBe(true);
    expect(container.querySelector('.td-member-total b')?.textContent).toBe('2');
    expect(container.querySelectorAll('.td-mc-card')).toHaveLength(2);
    expect(container.querySelector('.td-mc-grid')).not.toBeNull();
    expect(container.querySelector('.td-member-filter-chip')).toBeNull();
  });

  // 站長 12-06 第五輪：拿掉篩選列，改成主席／經理／教練／成員四段；沒有人的段不出現，段內照名單順序。
  it('依角色分段：順序固定、沒人的段不出、段內維持名單順序、多重身分取最高', async () => {
    await setLocale('zh-TW');
    const roster: TeamRosterRow[] = [
      makeRow({ uid: 'u-mem1', name: '一般C', roles: [] }),
      makeRow({ uid: 'u-coach', name: '教練B', roles: ['clubs.role.coach'] }),
      makeRow({ uid: 'u-cap', name: '主席A', roles: ['clubs.role.captain', 'clubs.role.coach'] }),
      makeRow({ uid: 'u-mem2', name: '一般D', roles: [] }),
    ];

    const { container } = render(
      <LegacyTeamMembersCard
        team={baseTeam}
        roster={roster}
        viewer={memberViewer}
        onTeamChanged={vi.fn()}
        onOpenProfile={vi.fn()}
      />,
    );

    const sections = Array.from(container.querySelectorAll<HTMLElement>('.td-mc-sec'));
    expect(sections.map((sec) => sec.className)).toEqual([
      'td-mc-sec is-manager',
      'td-mc-sec is-coach',
      'td-mc-sec is-member',
    ]);
    await waitFor(() =>
      expect(sections.map((sec) => sec.querySelector('.td-mc-h')?.textContent)).toEqual(['主席1', '教練1', '成員2']));
    expect(Array.from(sections[2]!.querySelectorAll('.td-mc-card')).map((el) => el.getAttribute('data-member-key')))
      .toEqual(['uid:u-mem1', 'uid:u-mem2']);
    expect(sections[0]!.querySelector('.td-mc-card')?.getAttribute('data-member-section')).toBe('manager');
    expect(sections[0]!.querySelector('.td-mc-card')?.classList.contains('tone-captain')).toBe(true);
    expect(container.querySelector('.td-mc-dot.is-manager')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('名字使用 UserTag 膠囊，角色對應正確且點擊觸發 onOpenProfile(uid)', () => {
    const onOpenProfile = vi.fn();
    const roster: TeamRosterRow[] = [
      makeRow({ uid: 'u-leader', name: '經理甲', roles: ['clubs.role.leader'] }),
    ];

    const { container } = render(
      <LegacyTeamMembersCard
        team={baseTeam}
        roster={roster}
        viewer={memberViewer}
        onTeamChanged={vi.fn()}
        onOpenProfile={onOpenProfile}
      />,
    );

    const wrap = container.querySelector('.td-mc-card .td-mc-main .td-mc-name');
    expect(wrap).not.toBeNull();

    const capsule = wrap?.querySelector('.user-capsule.uc-team-leader');
    expect(capsule).not.toBeNull();
    expect(capsule?.textContent).toContain('經理甲');

    fireEvent.click(capsule!);
    expect(onOpenProfile).toHaveBeenCalledTimes(1);
    expect(onOpenProfile).toHaveBeenCalledWith('u-leader');
  });

  it('缺名時顯示「未設定暱稱」並加上 missing-name class', () => {
    const roster: TeamRosterRow[] = [
      makeRow({ uid: 'u-missing', name: '', isMissingName: true }),
    ];

    const { container } = render(
      <LegacyTeamMembersCard
        team={baseTeam}
        roster={roster}
        viewer={memberViewer}
        onTeamChanged={vi.fn()}
        onOpenProfile={vi.fn()}
      />,
    );

    const wrap = container.querySelector('.td-mc-name.missing-name');
    expect(wrap).not.toBeNull();
    expect(wrap?.textContent).toContain('未設定暱稱');
  });

  it('讀取背號、位置、加入時間與備註；一般成員不可看，UID 主席可看備註與提示', () => {
    const roster: TeamRosterRow[] = [
      makeRow({
        uid: 'u1',
        name: '球員一號',
        user: {
          uid: 'u1',
          jerseyNumber: '10',
          position: 'FW',
          joinedAt: '2025/03/15',
          activityNotes: '常駐先發',
          matchNotes: '主力前鋒',
        },
      }),
    ];

    const { container, rerender } = render(
      <LegacyTeamMembersCard
        team={baseTeam}
        roster={roster}
        viewer={memberViewer}
        onTeamChanged={vi.fn()}
        onOpenProfile={vi.fn()}
      />,
    );

    // 站長 12-06 第五輪：背號是浮水印（不加 #，給螢幕報讀另有「背號 10」），位置與加入時間同一行。
    expect(container.querySelector('.td-mc-wm')?.textContent).toBe('10');
    expect(container.querySelector('.td-mc-wm')?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('.td-mc-pos .td-mm-sr-only')?.textContent).toBe('背號 10');
    expect(container.querySelector('.td-mc-pos-name')?.textContent).toBe('FW');
    expect(container.querySelector('.td-member-joined')?.textContent).toBe('加入 2025/03/15');
    expect(container.querySelector('.td-mc-note-item')).toBeNull();

    rerender(
      <LegacyTeamMembersCard
        team={baseTeam}
        roster={roster}
        viewer={managerViewer}
        onTeamChanged={vi.fn()}
        onOpenProfile={vi.fn()}
      />,
    );

    // 測試同步更新（C1，R-UI-026）：「備註僅職員可見」提示拿掉，備註本身照舊只給職員看。
    const notes = Array.from(container.querySelectorAll('.td-mc-note .td-mc-note-item'));
    expect(notes).toHaveLength(2);
    expect(notes[0]?.textContent).toBe('活動常駐先發');
    expect(notes[1]?.textContent).toBe('賽事主力前鋒');
  });

  // 測試同步更新
  it('成員管理按鈕只對 UID 職員顯示，點擊進入編輯模式、再次點擊離開', () => {
    const roster: TeamRosterRow[] = [makeRow({ uid: 'u1', name: '成員' })];
    const { container, rerender } = render(
      <LegacyTeamMembersCard
        team={baseTeam}
        roster={roster}
        viewer={memberViewer}
        onTeamChanged={vi.fn()}
        onOpenProfile={vi.fn()}
      />,
    );

    expect(container.querySelector('.td-member-edit-btn')).toBeNull();

    rerender(
      <LegacyTeamMembersCard
        team={baseTeam}
        roster={roster}
        viewer={managerViewer}
        onTeamChanged={vi.fn()}
        onOpenProfile={vi.fn()}
      />,
    );

    const editBtn = requiredElement(
      container.querySelector<HTMLButtonElement>('button.td-member-edit-btn'),
    );
    expect(editBtn.getAttribute('aria-pressed')).toBe('false');
    expect(editBtn.querySelector('.td-member-edit-text')?.textContent).toBe('成員管理');

    fireEvent.click(editBtn);
    expect(editBtn.getAttribute('aria-pressed')).toBe('true');
    expect(editBtn.classList.contains('is-active')).toBe(true);
    expect(editBtn.querySelector('.td-member-edit-text')?.textContent).toBe('完成');
    expect(editBtn.querySelector('path')?.getAttribute('d')).toBe('M20 6 9 17l-5-5');
    expect(container.querySelector('.td-member-cards.is-editing')).not.toBeNull();

    fireEvent.click(editBtn);
    expect(editBtn.getAttribute('aria-pressed')).toBe('false');
    expect(editBtn.classList.contains('is-active')).toBe(false);
    expect(editBtn.querySelector('.td-member-edit-text')?.textContent).toBe('成員管理');
    expect(container.querySelector('.td-member-cards.is-editing')).toBeNull();
    expect(container.querySelector('.td-member-action-cell')).toBeNull();
    expect(toast.show).not.toHaveBeenCalled();
  });

  it('空名單時輸出 td-member-empty「無」', () => {
    const { container } = render(
      <LegacyTeamMembersCard
        team={baseTeam}
        roster={[]}
        viewer={memberViewer}
        onTeamChanged={vi.fn()}
        onOpenProfile={vi.fn()}
      />,
    );

    expect(container.querySelector('.td-member-total')?.textContent).toBe('0 位成員');
    const empty = container.querySelector('.td-member-empty');
    expect(empty).not.toBeNull();
    expect(empty?.textContent).toBe('無');
    expect(screen.getByText('無')).toBeTruthy();
  });

  const existingRecord = { notes: '目前活動備註', count: 8, custom: '保留' };
  const managementTeam: TeamDoc = {
    ...baseTeam,
    captain: '同名職員',
    leader: '同名職員',
    leaders: ['同名職員'],
    leaderUids: ['leader'],
    coachUids: ['coach'],
    creatorUid: 'creator',
    ownerUid: 'owner',
    memberActivityData: { member: existingRecord },
  };
  const managementRoster: TeamRosterRow[] = [
    makeRow({
      uid: 'manager',
      name: '主席甲',
      roles: ['clubs.role.captain'],
      user: { uid: 'manager' },
    }),
    makeRow({
      uid: 'leader',
      name: '經理乙',
      roles: ['clubs.role.leader'],
      user: { uid: 'leader' },
    }),
    makeRow({
      uid: 'coach',
      name: '教練丙',
      roles: ['clubs.role.coach'],
      user: { uid: 'coach' },
    }),
    makeRow({ uid: 'member', name: '隊員丁', user: { uid: 'member' } }),
  ];

  function renderManagement(
    viewer: ClubViewer = managerViewer,
    team: TeamDoc = managementTeam,
    roster: readonly TeamRosterRow[] = managementRoster,
  ) {
    const onTeamChanged = vi.fn<() => void | Promise<void>>();
    const onOpenProfile = vi.fn();
    const result = render(
      <LegacyTeamMembersCard
        team={team}
        roster={roster}
        viewer={viewer}
        onTeamChanged={onTeamChanged}
        onOpenProfile={onOpenProfile}
      />,
    );
    return { ...result, onTeamChanged, onOpenProfile };
  }

  function openMemberNote(container: Element): void {
    enterEditMode();
    fireEvent.click(
      within(rowElement(container, 'member')).getByRole('button', { name: '編輯活動備註' }),
    );
  }

  function openMemberPromotion(container: Element): void {
    enterEditMode();
    fireEvent.click(
      within(rowElement(container, 'member')).getByRole('button', { name: '晉升為教練' }),
    );
  }

  // 測試同步更新：幹部掛名與 row.isMember 不可取代使用者文件的在隊資格。
  it('已離隊的掛名教練沒有升降鈕，但仍依備註權限顯示鉛筆', () => {
    const team: TeamDoc = { ...managementTeam, coachUids: ['coach'] };
    const roster = [
      makeRow({
        uid: 'coach',
        name: '教練丙',
        roles: ['clubs.role.coach'],
        isMember: true,
        user: { uid: 'coach', teamIds: [] },
      }),
    ];
    const { container } = renderManagement(managerViewer, team, roster);
    enterEditMode();

    const coach = rowElement(container, 'coach');
    expect(coach.querySelector('.td-member-role-action-cell')).toBeNull();
    expect(within(coach).queryByRole('button', { name: '晉升為經理' })).toBeNull();
    expect(within(coach).queryByRole('button', { name: '降級為成員' })).toBeNull();
    expect(within(coach).getByRole('button', { name: '編輯活動備註' })).toBeTruthy();
    expect(changeMemberRole).not.toHaveBeenCalled();
  });

  // 測試同步更新：確認時必須重讀最新 roster 的 user，不能沿用開框時的文件。
  it.each([
    { buttonName: '晉升為經理', message: '此成員目前無法晉升' },
    { buttonName: '降級為成員', message: '此成員目前無法降級' },
  ])('開啟 $buttonName 後目標離隊，確認時拒絕寫入', async ({ buttonName, message }) => {
    const team: TeamDoc = { ...managementTeam, coachUids: ['coach'] };
    const roster = [
      makeRow({
        uid: 'coach',
        name: '教練丙',
        roles: ['clubs.role.coach'],
        user: { uid: 'coach', teamIds: ['team-1'] },
      }),
    ];
    const { container, rerender, onTeamChanged, onOpenProfile } =
      renderManagement(managerViewer, team, roster);
    enterEditMode();
    fireEvent.click(
      within(rowElement(container, 'coach')).getByRole('button', { name: buttonName }),
    );
    expect(dialogButton(/確認/)).toBeTruthy();

    rerender(
      <LegacyTeamMembersCard
        team={team}
        roster={[
          makeRow({
            uid: 'coach',
            name: '教練丙',
            roles: ['clubs.role.coach'],
            isMember: true,
            user: { uid: 'coach', teamIds: ['other-team'] },
          }),
        ]}
        viewer={managerViewer}
        onTeamChanged={onTeamChanged}
        onOpenProfile={onOpenProfile}
      />,
    );
    fireEvent.click(dialogButton(/確認/));

    await waitFor(() => {
      expect(toast.show).toHaveBeenCalledWith({ message, tone: 'error' });
    });
    expect(changeMemberRole).not.toHaveBeenCalled();
    expect(onTeamChanged).not.toHaveBeenCalled();
    expect(rowElement(container, 'coach').querySelector('.td-member-role-action-cell'))
      .toBeNull();
  });

  // 測試同步更新：在隊成員維持成功路徑，且 action 接收最新列的原 user 物件。
  it('在隊成員確認晉升時將最新 roster 的 targetUser 傳給 action', async () => {
    const originalRow = makeRow({
      uid: 'member',
      name: '隊員丁',
      user: { uid: 'member', teamIds: ['team-1'] },
    });
    const { container, rerender, onTeamChanged, onOpenProfile } =
      renderManagement(managerViewer, managementTeam, [originalRow]);
    openMemberPromotion(container);

    const latestRow = makeRow({
      uid: 'member',
      name: '隊員丁',
      user: { uid: 'member', teamIds: ['team-1', 'other-team'] },
    });
    rerender(
      <LegacyTeamMembersCard
        team={managementTeam}
        roster={[latestRow]}
        viewer={managerViewer}
        onTeamChanged={onTeamChanged}
        onOpenProfile={onOpenProfile}
      />,
    );
    fireEvent.click(dialogButton(/確認/));

    await waitFor(() => expect(onTeamChanged).toHaveBeenCalledTimes(1));
    expect(changeMemberRole).toHaveBeenCalledExactlyOnceWith({
      team: managementTeam,
      viewer: managerViewer,
      targetUid: 'member',
      targetUser: latestRow.user,
      displayName: '隊員丁',
      direction: 'promote',
    });
    expect(vi.mocked(changeMemberRole).mock.calls[0]?.[0].targetUser)
      .toBe(latestRow.user);
    expect(toast.show).toHaveBeenCalledWith({
      message: '已晉升為教練',
      tone: 'success',
    });
  });

  // 測試同步更新：K4／K6 起補上 A 的賽事資料鈕與剔除鈕；剔除鈕只給一般隊員（站長 11-02：幹部先降職）。
  it('主席編輯模式依隊員、教練、經理、主席產出 A action DOM，剔除鈕只在一般隊員', () => {
    const { container } = renderManagement();
    enterEditMode();

    const member = rowElement(container, 'member');
    expect(within(member).getByRole('button', { name: '編輯活動備註' })).toBeTruthy();
    expect(within(member).getByRole('button', { name: '晉升為教練' }).title).toBe('晉升為教練');
    expect(member.querySelector('.demote')).toBeNull();

    const coach = rowElement(container, 'coach');
    expect(within(coach).getByRole('button', { name: '晉升為經理' }).title).toBe('晉升為經理');
    expect(within(coach).getByRole('button', { name: '降級為成員' }).title).toBe('降級為成員');

    const leader = rowElement(container, 'leader');
    expect(within(leader).getByRole('button', { name: '降級為教練' }).title).toBe('降級為教練');
    expect(leader.querySelector('.promote')).toBeNull();

    const manager = rowElement(container, 'manager');
    expect(manager.querySelector('.td-member-role-action-cell')).toBeNull();
    expect(within(manager).getByRole('button', { name: '編輯活動備註' })).toBeTruthy();

    const actions = requiredElement(member.querySelector<HTMLElement>('.td-member-action-cell'));
    expect(actions.className).toBe('td-member-action-cell td-mm-actions td-member-manage-actions');
    expect(actions.previousElementSibling?.className).toBe('td-mc-main');
    expect(actions.children[0]?.className).toBe(
      'td-member-row-edit-btn td-mm-icon-btn td-member-note-edit-btn',
    );
    expect(actions.children[1]?.className).toBe(
      'td-member-row-edit-btn td-mm-icon-btn td-member-match-edit-btn',
    );
    expect(actions.children[2]?.className).toBe('td-member-remove-cell');
    expect(actions.children[3]?.className).toBe('td-member-role-action-cell td-member-promote-cell');
    expect(member.querySelector('.promote')?.className).toBe(
      'td-member-role-action-btn promote td-mm-icon-btn',
    );
    expect(member.querySelector('.promote .td-mm-sr-only')).toBeNull();
    expect(
      Array.from(member.querySelectorAll('.promote path')).map((path) => path.getAttribute('d')),
    ).toEqual(['M12 19V5', 'M5 12l7-7 7 7']);
    expect(
      Array.from(leader.querySelectorAll('.demote path')).map((path) => path.getAttribute('d')),
    ).toEqual(['M12 5v14', 'M19 12l-7 7-7-7']);
    expect(container.querySelector('.td-member-role-empty')).toBeNull();
    expect(within(member).getByRole('button', { name: '剔除成員' })).toBeTruthy();
    for (const staff of [coach, leader, manager]) {
      expect(staff.querySelector('.td-member-remove-btn')).toBeNull();
      expect(within(staff).getByRole('button', { name: '編輯賽事資料' })).toBeTruthy();
    }
    expect(container.querySelectorAll('.td-member-remove-btn')).toHaveLength(1);
    expect(container.querySelector('.td-member-course-edit-btn')).toBeNull();
  });

  it.each(['leader', 'coach'])('%s 可管理備註但沒有升降鈕', (uid) => {
    const { container } = renderManagement(makeViewer(uid));
    enterEditMode();
    expect(container.querySelectorAll('.td-member-note-edit-btn')).toHaveLength(4);
    expect(container.querySelector('.td-member-role-action-cell')).toBeNull();
  });

  it('非編輯模式沒有管理 action cell；只有本人那一列有自改賽事資料鈕（站長 12-06）', () => {
    const { container } = renderManagement();
    expect(container.querySelector('.td-member-manage-actions')).toBeNull();
    const cells = container.querySelectorAll('.td-member-action-cell');
    expect(cells).toHaveLength(1);
    expect(rowElement(container, 'manager').querySelector('.td-member-self-actions')).not.toBeNull();
    // 站長 12-06 第五輪：自己那張卡有外框（is-self），別人的沒有。
    expect(container.querySelectorAll('.td-mc-card.is-self')).toHaveLength(1);
    expect(rowElement(container, 'manager').classList.contains('is-self')).toBe(true);
    expect(container.querySelector('.td-member-cards.is-editing')).toBeNull();
  });

  it('沒有 user 文件的列不輸出空 action cell；非成員列只可編輯備註', () => {
    const roster = [
      makeRow({ uid: 'missing', user: null }),
      makeRow({ uid: 'staff-only', isMember: false, user: { uid: 'staff-only' } }),
    ];
    const { container } = renderManagement(managerViewer, managementTeam, roster);
    enterEditMode();
    expect(rowElement(container, 'missing').querySelector('.td-member-action-cell')).toBeNull();
    const staff = rowElement(container, 'staff-only');
    expect(staff.querySelector('.td-member-note-edit-btn')).not.toBeNull();
    expect(staff.querySelector('.td-member-role-action-cell')).toBeNull();
  });

  it('備註初始值來自 team，儲存傳原物件、成功關閉並刷新', async () => {
    const { container, onTeamChanged } = renderManagement();
    openMemberNote(container);
    expect(noteEditor().value).toBe('目前活動備註');
    fireEvent.input(noteEditor(), { target: { value: '新的活動備註' } });
    fireEvent.click(dialogButton(/儲存/));

    await waitFor(() => expect(onTeamChanged).toHaveBeenCalledTimes(1));
    expect(saveMemberActivityNote).toHaveBeenCalledExactlyOnceWith({
      team: managementTeam,
      viewer: managerViewer,
      memberKey: 'member',
      notes: '新的活動備註',
      existingRecord,
    });
    expect(vi.mocked(saveMemberActivityNote).mock.calls[0]?.[0].existingRecord).toBe(existingRecord);
    expect(toast.show).toHaveBeenCalledWith({ message: '活動備註已更新', tone: 'success' });
    expect(document.body.querySelector('textarea')).toBeNull();
  });

  it('沒有 team 活動備註時初始值為空，非物件 existingRecord 傳 null', async () => {
    const team: TeamDoc = { ...managementTeam, memberActivityData: { member: 'legacy' } };
    const roster = [
      makeRow({ uid: 'member', user: { uid: 'member', activityNotes: '不作為編輯初始值' } }),
    ];
    const { container } = renderManagement(managerViewer, team, roster);
    openMemberNote(container);
    expect(noteEditor().value).toBe('');
    fireEvent.click(dialogButton(/儲存/));
    await waitFor(() => expect(saveMemberActivityNote).toHaveBeenCalledTimes(1));
    expect(saveMemberActivityNote).toHaveBeenCalledWith({
      team,
      viewer: managerViewer,
      memberKey: 'member',
      notes: '',
      existingRecord: null,
    });
  });

  it.each([
    ['forbidden', '您沒有編輯成員的權限'],
    ['invalid', '更新失敗，請稍後再試'],
  ] as const)('備註回傳 %s 保持對話框，解鎖後可重試', async (reason, message) => {
    vi.mocked(saveMemberActivityNote).mockResolvedValueOnce({ ok: false, reason });
    const { container, onTeamChanged } = renderManagement();
    openMemberNote(container);
    fireEvent.click(dialogButton(/儲存/));
    await waitFor(() => expect(toast.show).toHaveBeenCalledWith({ message, tone: 'error' }));
    expect(noteEditor().value).toBe('目前活動備註');
    expect(dialogButton(/儲存/).disabled).toBe(false);
    expect(onTeamChanged).not.toHaveBeenCalled();
    fireEvent.click(dialogButton(/儲存/));
    await waitFor(() => expect(onTeamChanged).toHaveBeenCalledTimes(1));
  });

  it('備註拋錯顯示失敗、保持對話框並解除鎖', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(saveMemberActivityNote).mockRejectedValueOnce(new Error('write failed'));
    const { container, onTeamChanged } = renderManagement();
    openMemberNote(container);
    fireEvent.click(dialogButton(/儲存/));
    await waitFor(() => expect(toast.show).toHaveBeenCalledWith({
      message: '更新失敗，請稍後再試',
      tone: 'error',
    }));
    expect(errorLog).toHaveBeenCalled();
    expect(noteEditor()).toBeTruthy();
    expect(dialogButton(/儲存/).disabled).toBe(false);
    expect(onTeamChanged).not.toHaveBeenCalled();
    fireEvent.click(dialogButton(/儲存/));
    await waitFor(() => expect(onTeamChanged).toHaveBeenCalledTimes(1));
  });

  // 測試同步更新：使用附件既有的 ./member-management-actions mock。
  it.each(['移除', '非成員', '無 user'] as const)(
    '開框後最新 roster 為%s時拒絕升級並關閉',
    async (state) => {
      const { container, rerender, onTeamChanged, onOpenProfile } = renderManagement();
      openMemberPromotion(container);

      const roster = state === '移除'
        ? managementRoster.filter((row) => row.uid !== 'member')
        : managementRoster.map((row) => row.uid !== 'member'
          ? row
          : {
              ...row,
              ...(state === '非成員' ? { isMember: false } : { user: null }),
            });

      rerender(
        <LegacyTeamMembersCard
          team={managementTeam}
          roster={roster}
          viewer={managerViewer}
          onTeamChanged={onTeamChanged}
          onOpenProfile={onOpenProfile}
        />,
      );
      expect(screen.getByText('晉升確認')).toBeTruthy();
      fireEvent.click(dialogButton(/確認/));

      await waitFor(() => {
        expect(toast.show).toHaveBeenCalledExactlyOnceWith({
          message: '找不到成員資料',
          tone: 'error',
        });
        expect(screen.queryByText('俱樂部成員層級調整')).toBeNull();
      });
      expect(changeMemberRole).not.toHaveBeenCalled();
      expect(onTeamChanged).not.toHaveBeenCalled();
    },
  );

  // 測試同步更新
  it('開框後成員已成為教練，不得把原確認改成晉升經理', async () => {
    const { container, rerender, onTeamChanged, onOpenProfile } = renderManagement();
    openMemberPromotion(container);

    rerender(
      <LegacyTeamMembersCard
        team={{
          ...managementTeam,
          coachUids: ['coach', 'member'],
        }}
        roster={managementRoster}
        viewer={managerViewer}
        onTeamChanged={onTeamChanged}
        onOpenProfile={onOpenProfile}
      />,
    );
    fireEvent.click(dialogButton(/確認/));

    await waitFor(() => {
      expect(toast.show).toHaveBeenCalledExactlyOnceWith({
        message: '此成員層級已是最新狀態',
        tone: 'error',
      });
      expect(screen.queryByText('俱樂部成員層級調整')).toBeNull();
    });
    expect(changeMemberRole).not.toHaveBeenCalled();
    expect(onTeamChanged).not.toHaveBeenCalled();
  });

  // 測試同步更新
  it('開框後同 UID 主席變成經理，確認時拒絕晉升', async () => {
    const { container, rerender, onTeamChanged, onOpenProfile } = renderManagement();
    openMemberPromotion(container);

    // ASSUMPTION: 失去主席權指同一帳號變為經理；切換 UID 仍依既有契約立即關框。
    const managerUid = managerViewer.uid;
    expect(managerUid).not.toBeNull();
    if (managerUid === null) throw new Error('主席測試資料缺少 UID');
    const leaderViewer = makeViewer(managerUid);
    rerender(
      <LegacyTeamMembersCard
        team={{
          ...managementTeam,
          captainUid: 'replacement',
          leaderUids: ['leader', managerViewer.uid],
        }}
        roster={managementRoster}
        viewer={leaderViewer}
        onTeamChanged={onTeamChanged}
        onOpenProfile={onOpenProfile}
      />,
    );
    expect(screen.getByText('晉升確認')).toBeTruthy();
    fireEvent.click(dialogButton(/確認/));

    await waitFor(() => {
      expect(toast.show).toHaveBeenCalledExactlyOnceWith({
        message: '此成員目前無法晉升',
        tone: 'error',
      });
      expect(screen.queryByText('俱樂部成員層級調整')).toBeNull();
    });
    expect(changeMemberRole).not.toHaveBeenCalled();
    expect(onTeamChanged).not.toHaveBeenCalled();
  });

  // 測試同步更新
  it('開框後角色不變，寫入使用最新 roster 的顯示名稱', async () => {
    const { container, rerender, onTeamChanged, onOpenProfile } = renderManagement();
    openMemberPromotion(container);
    const roster = managementRoster.map((row) => row.uid === 'member'
      ? { ...row, name: '最新隊員名稱' }
      : row);

    rerender(
      <LegacyTeamMembersCard
        team={managementTeam}
        roster={roster}
        viewer={managerViewer}
        onTeamChanged={onTeamChanged}
        onOpenProfile={onOpenProfile}
      />,
    );
    fireEvent.click(dialogButton(/確認/));

    await waitFor(() => expect(onTeamChanged).toHaveBeenCalledTimes(1));
    expect(changeMemberRole).toHaveBeenCalledExactlyOnceWith({
      team: managementTeam,
      viewer: managerViewer,
      targetUid: 'member',
      // 測試同步更新
      targetUser: expect.objectContaining({ uid: 'member' }),
      displayName: '最新隊員名稱',
      direction: 'promote',
    });
    expect(screen.queryByText('俱樂部成員層級調整')).toBeNull();
  });

  // 測試同步更新：保留狀態不變時的成功回歸。
  it('升級確認使用真對話框，成功寫入、通知並刷新', async () => {
    const { container, onTeamChanged } = renderManagement();
    openMemberPromotion(container);
    expect(screen.getByText('俱樂部成員層級調整')).toBeTruthy();
    expect(screen.getByText('晉升確認')).toBeTruthy();
    fireEvent.click(dialogButton(/確認/));
    await waitFor(() => expect(onTeamChanged).toHaveBeenCalledTimes(1));
    expect(changeMemberRole).toHaveBeenCalledExactlyOnceWith({
      team: managementTeam,
      viewer: managerViewer,
      targetUid: 'member',
      // 測試同步更新
      targetUser: expect.objectContaining({ uid: 'member' }),
      displayName: '隊員丁',
      direction: 'promote',
    });
    expect(toast.show).toHaveBeenCalledWith({ message: '已晉升為教練', tone: 'success' });
    expect(screen.queryByText('俱樂部成員層級調整')).toBeNull();
  });

  it('取消升級不寫入、不刷新', () => {
    const { container, onTeamChanged } = renderManagement();
    openMemberPromotion(container);
    fireEvent.click(dialogButton(/取消/));
    expect(changeMemberRole).not.toHaveBeenCalled();
    expect(onTeamChanged).not.toHaveBeenCalled();
    expect(screen.queryByText('俱樂部成員層級調整')).toBeNull();
  });

  it.each([
    ['no-target', '此成員目前無法晉升'],
    ['forbidden', '只有俱樂部主席可調整成員層級'],
  ] as const)('升級回傳 %s 顯示指定文案並關閉', async (reason, message) => {
    vi.mocked(changeMemberRole).mockResolvedValueOnce({ ok: false, reason });
    const { container, onTeamChanged } = renderManagement();
    openMemberPromotion(container);
    fireEvent.click(dialogButton(/確認/));
    await waitFor(() => expect(toast.show).toHaveBeenCalledWith({ message, tone: 'error' }));
    expect(onTeamChanged).not.toHaveBeenCalled();
    expect(screen.queryByText('俱樂部成員層級調整')).toBeNull();
  });

  it('升級拋錯顯示指定文案並關閉、解除鎖', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(changeMemberRole).mockRejectedValueOnce(new Error('write failed'));
    const { container, onTeamChanged } = renderManagement();
    openMemberPromotion(container);
    fireEvent.click(dialogButton(/確認/));
    await waitFor(() => expect(toast.show).toHaveBeenCalledWith({
      message: '晉升失敗，請稍後再試',
      tone: 'error',
    }));
    expect(errorLog).toHaveBeenCalled();
    expect(onTeamChanged).not.toHaveBeenCalled();
    expect(screen.queryByText('俱樂部成員層級調整')).toBeNull();

    fireEvent.click(
      within(rowElement(container, 'member')).getByRole('button', { name: '晉升為教練' }),
    );
    fireEvent.click(dialogButton(/確認/));
    await waitFor(() => expect(onTeamChanged).toHaveBeenCalledTimes(1));
  });

  it('busy 期間確認按鈕 disabled，重複點擊不會重複寫入', async () => {
    const pending = deferred<RoleChangeResult>();
    vi.mocked(changeMemberRole).mockReturnValueOnce(pending.promise);
    const { container, onTeamChanged } = renderManagement();
    openMemberPromotion(container);
    const confirm = dialogButton(/確認/);
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(confirm.disabled).toBe(true);
    expect(changeMemberRole).toHaveBeenCalledTimes(1);
    fireEvent.click(confirm);
    expect(changeMemberRole).toHaveBeenCalledTimes(1);
    pending.resolve({
      ok: true,
      target: { key: 'coach', level: 1, direction: 'promote' },
    });
    await waitFor(() => expect(onTeamChanged).toHaveBeenCalledTimes(1));
  });

  it('降級傳 direction，成功訊息使用回傳 target', async () => {
    vi.mocked(changeMemberRole).mockResolvedValueOnce({
      ok: true,
      target: { key: 'member', level: 0, direction: 'demote' },
    });
    const { container, onTeamChanged } = renderManagement();
    enterEditMode();
    fireEvent.click(
      within(rowElement(container, 'coach')).getByRole('button', { name: '降級為成員' }),
    );
    fireEvent.click(dialogButton(/確認/));
    await waitFor(() => expect(onTeamChanged).toHaveBeenCalledTimes(1));
    expect(changeMemberRole).toHaveBeenCalledWith({
      team: managementTeam,
      viewer: managerViewer,
      targetUid: 'coach',
      // 測試同步更新
      targetUser: expect.objectContaining({ uid: 'coach' }),
      displayName: '教練丙',
      direction: 'demote',
    });
    expect(toast.show).toHaveBeenCalledWith({ message: '已降級為成員', tone: 'success' });
  });

  it.each(['manager', 'leader', 'coach', 'creator', 'owner'])(
    'UID 身分 %s 可看備註與提示',
    (uid) => {
      const { container } = renderManagement(makeViewer(uid));
      // 測試同步更新（C1）：提示句拿掉，只驗備註可見。
      expect(rowElement(container, 'member').querySelector('.td-mc-note')?.textContent).toBe(
        '活動目前活動備註',
      );
    },
  );

  it.each(['member', 'different-uid'])('一般成員或同名但不同 UID 的 %s 不可看備註', (uid) => {
    const viewer: ClubViewer & { displayName: string } = {
      ...makeViewer(uid),
      displayName: '同名職員',
    };
    const { container } = renderManagement(viewer);
    expect(container.querySelector('.td-mc-note-item')).toBeNull();
    expect(container.querySelector('.td-member-edit-btn')).toBeNull();
  });

  it('同 UID 失去管理權後立即移除有效編輯狀態與對話框', () => {
    const { container, rerender, onTeamChanged, onOpenProfile } = renderManagement();
    openMemberNote(container);
    rerender(
      <LegacyTeamMembersCard
        team={{ ...managementTeam, captainUid: 'replacement' }}
        roster={managementRoster}
        viewer={managerViewer}
        onTeamChanged={onTeamChanged}
        onOpenProfile={onOpenProfile}
      />,
    );
    expect(container.querySelector('.td-member-cards.is-editing')).toBeNull();
    expect(container.querySelector('.td-member-manage-actions')).toBeNull();
    expect(document.body.querySelector('textarea')).toBeNull();
  });

  it('viewer.uid 改變即關閉對話框；前一身分的非同步結果不通知或刷新', async () => {
    const pending = deferred<RoleChangeResult>();
    vi.mocked(changeMemberRole).mockReturnValueOnce(pending.promise);
    const { container, rerender, onTeamChanged, onOpenProfile } = renderManagement();
    openMemberPromotion(container);
    fireEvent.click(dialogButton(/確認/));
    rerender(
      <LegacyTeamMembersCard
        team={managementTeam}
        roster={managementRoster}
        viewer={makeViewer('coach')}
        onTeamChanged={onTeamChanged}
        onOpenProfile={onOpenProfile}
      />,
    );
    expect(screen.queryByText('俱樂部成員層級調整')).toBeNull();
    pending.resolve({
      ok: true,
      target: { key: 'coach', level: 1, direction: 'promote' },
    });
    await pending.promise;
    expect(onTeamChanged).not.toHaveBeenCalled();
    expect(toast.show).not.toHaveBeenCalled();
  });

  it('卸載後忽略尚未完成的寫入結果', async () => {
    const pending = deferred<RoleChangeResult>();
    vi.mocked(changeMemberRole).mockReturnValueOnce(pending.promise);
    const { container, unmount, onTeamChanged } = renderManagement();
    openMemberPromotion(container);
    fireEvent.click(dialogButton(/確認/));
    unmount();
    pending.resolve({
      ok: true,
      target: { key: 'coach', level: 1, direction: 'promote' },
    });
    await pending.promise;
    expect(onTeamChanged).not.toHaveBeenCalled();
    expect(toast.show).not.toHaveBeenCalled();
  });

  it('刷新拋錯不把已成功的備註寫入改判為失敗', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { container, onTeamChanged } = renderManagement();
    onTeamChanged.mockRejectedValueOnce(new Error('refresh failed'));
    openMemberNote(container);
    fireEvent.click(dialogButton(/儲存/));
    await waitFor(() => expect(errorLog).toHaveBeenCalled());
    expect(toast.show).toHaveBeenCalledExactlyOnceWith({
      message: '活動備註已更新',
      tone: 'success',
    });
    expect(document.body.querySelector('textarea')).toBeNull();
  });

  it('刷新拋錯不把已成功的升級改判為失敗', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { container, onTeamChanged } = renderManagement();
    onTeamChanged.mockRejectedValueOnce(new Error('refresh failed'));
    openMemberPromotion(container);
    fireEvent.click(dialogButton(/確認/));
    await waitFor(() => expect(errorLog).toHaveBeenCalled());
    expect(toast.show).toHaveBeenCalledExactlyOnceWith({
      message: '已晉升為教練',
      tone: 'success',
    });
    expect(screen.queryByText('俱樂部成員層級調整')).toBeNull();
  });
});
