// K4 剔除一般隊員、K6 背號／位置編輯：成員卡互動。
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appConfirm } from '@/ui/AppConfirm';
import { toast } from '@/ui/Toast';
import type { ClubViewer, TeamDoc, TeamRosterRow } from '../../data/types';
import { LegacyTeamMembersCard } from './LegacyTeamMembersCard';
import { kickTeamMember, saveMemberMatchData } from './member-management-actions';

vi.mock('@/ui/Toast', () => ({ toast: { show: vi.fn(), clear: vi.fn() } }));
vi.mock('@/ui/AppConfirm', () => ({ appConfirm: vi.fn() }));
vi.mock('@/data/user-roles', () => ({ getCachedUserLevel: () => 5 }));
vi.mock('./member-management-actions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./member-management-actions')>();
  return { ...actual, kickTeamMember: vi.fn(), saveMemberMatchData: vi.fn() };
});

const team: TeamDoc = {
  id: 'team-1',
  name: 'FC 測試',
  captainUid: 'manager',
  leaderUids: ['leader'],
  coachUids: ['coach'],
  memberMatchData: { member: { jerseyNumber: '7', position: 'MF', notes: '左腳' } },
};

function row(uid: string, name: string): TeamRosterRow {
  return {
    uid,
    name,
    isMember: true,
    roles: [],
    user: { uid, teamIds: ['team-1'] },
    labelKey: 'clubs.roster.member',
    isMissingName: false,
  };
}

const roster = [row('manager', '主席甲'), row('leader', '經理乙'), row('coach', '教練丙'), row('member', '隊員丁')];

function viewer(uid: string): ClubViewer {
  return { uid, teamIds: new Set(['team-1']), hasPermission: () => false };
}

function renderCard(v: ClubViewer = viewer('manager')) {
  const onTeamChanged = vi.fn(async () => {});
  const onMemberRemoved = vi.fn();
  const utils = render(
    <LegacyTeamMembersCard
      team={team}
      roster={roster}
      viewer={v}
      onTeamChanged={onTeamChanged}
      onOpenProfile={vi.fn()}
      onMemberRemoved={onMemberRemoved}
    />,
  );
  fireEvent.click(within(utils.container as HTMLElement).getByRole('button', { name: '成員管理' }));
  return { ...utils, onTeamChanged, onMemberRemoved };
}

function rowEl(container: Element, uid: string): HTMLElement {
  const el = container.querySelector<HTMLElement>(`[data-member-key="uid:${uid}"]`);
  if (!el) throw new Error(`missing row ${uid}`);
  return el;
}

beforeEach(() => {
  vi.mocked(appConfirm).mockResolvedValue(true);
  vi.mocked(kickTeamMember).mockResolvedValue({ ok: true, alreadyRemoved: false });
  vi.mocked(saveMemberMatchData).mockResolvedValue({ ok: true });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('K4 剔除一般隊員', () => {
  it.each(['manager', 'leader', 'coach'])('%s 管理時，剔除鈕只在一般隊員列', (uid) => {
    const { container } = renderCard(viewer(uid));
    expect(container.querySelectorAll('.td-member-remove-btn')).toHaveLength(1);
    expect(rowEl(container, 'member').querySelector('.td-member-remove-btn')).not.toBeNull();
  });

  it('一般隊員看不到成員管理，也沒有剔除鈕', () => {
    const { container } = render(
      <LegacyTeamMembersCard
        team={team}
        roster={roster}
        viewer={viewer('member')}
        onTeamChanged={vi.fn()}
        onOpenProfile={vi.fn()}
      />,
    );
    expect(container.querySelector('.td-member-edit-btn')).toBeNull();
    expect(container.querySelector('.td-member-remove-btn')).toBeNull();
  });

  it('確認框照 A 文案；確認後呼叫 Callable、就地移除並重讀俱樂部', async () => {
    const { container, onTeamChanged, onMemberRemoved } = renderCard();
    fireEvent.click(within(rowEl(container, 'member')).getByRole('button', { name: '剔除成員' }));
    await waitFor(() => expect(onMemberRemoved).toHaveBeenCalledWith('member'));
    expect(appConfirm).toHaveBeenCalledWith('確定要剔除「隊員丁」？');
    expect(kickTeamMember).toHaveBeenCalledWith(expect.objectContaining({ targetUid: 'member' }));
    expect(onTeamChanged).toHaveBeenCalledTimes(1);
    // 測試同步更新（C1）：顯示文字「隊員」統一為「成員」。
    expect(toast.show).toHaveBeenCalledWith({ message: '已移除成員「隊員丁」', tone: 'success' });
  });

  it('取消確認框不呼叫 Callable', async () => {
    vi.mocked(appConfirm).mockResolvedValue(false);
    const { container, onMemberRemoved } = renderCard();
    fireEvent.click(within(rowEl(container, 'member')).getByRole('button', { name: '剔除成員' }));
    await waitFor(() => expect(appConfirm).toHaveBeenCalled());
    await Promise.resolve();
    expect(kickTeamMember).not.toHaveBeenCalled();
    expect(onMemberRemoved).not.toHaveBeenCalled();
  });

  it('伺服器回 TARGET_IS_STAFF 時提示「僅可移除一般成員」，不移除列', async () => {
    vi.mocked(kickTeamMember).mockRejectedValue(Object.assign(new Error('TARGET_IS_STAFF'), { code: 'failed-precondition' }));
    const { container, onMemberRemoved } = renderCard();
    fireEvent.click(within(rowEl(container, 'member')).getByRole('button', { name: '剔除成員' }));
    await waitFor(() => expect(toast.show).toHaveBeenCalledWith({ message: '僅可移除一般成員', tone: 'error' }));
    expect(onMemberRemoved).not.toHaveBeenCalled();
  });
});

describe('剔除送出中', () => {
  it('確認後該列垃圾桶換成轉圈、aria-busy 並停用；再按不會再送', async () => {
    let release: () => void = () => undefined;
    vi.mocked(kickTeamMember).mockImplementation(() => new Promise((resolve) => {
      release = () => resolve({ ok: true, alreadyRemoved: false });
    }));
    const { container } = renderCard();
    const btn = within(rowEl(container, 'member')).getByRole('button', { name: '剔除成員' }) as HTMLButtonElement;
    fireEvent.click(btn);
    await waitFor(() => expect(btn.getAttribute('aria-busy')).toBe('true'));
    expect(btn.disabled).toBe(true);
    expect(btn.querySelector('.busy-spinner--current')).not.toBeNull();
    fireEvent.click(btn);
    expect(kickTeamMember).toHaveBeenCalledTimes(1);
    await act(async () => { release(); });
  });
});

describe('K6 背號／位置編輯', () => {
  it('編輯框帶入現值，儲存後寫入並刷新', async () => {
    const { container, onTeamChanged } = renderCard();
    fireEvent.click(within(rowEl(container, 'member')).getByRole('button', { name: '編輯賽事資料' }));
    const jersey = document.getElementById('td-member-match-jersey') as HTMLInputElement;
    const position = document.getElementById('td-member-match-position') as HTMLInputElement;
    expect(document.getElementById('team-member-match-title')?.textContent).toBe('編輯賽事數據');
    expect(jersey.value).toBe('7');
    expect(position.value).toBe('MF');
    fireEvent.input(jersey, { target: { value: '10' } });
    fireEvent.input(position, { target: { value: 'ST' } });
    const save = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent === '儲存')!;
    fireEvent.click(save);
    await waitFor(() => expect(onTeamChanged).toHaveBeenCalled());
    expect(saveMemberMatchData).toHaveBeenCalledWith(expect.objectContaining({
      memberKey: 'member',
      jerseyNumber: '10',
      position: 'ST',
      notes: '左腳',
    }));
    expect(toast.show).toHaveBeenCalledWith({ message: '賽事數據已更新', tone: 'success' });
  });
});

describe('成員卡片（站長 12-06 第五輪）', () => {
  it('沒有統計內容時位置那一行只有位置、不顯示「-」；操作鈕在卡片內容之後', () => {
    const { container } = renderCard();
    expect(container.querySelector('section.td-member-management-panel.td-member-cards')).not.toBeNull();
    const member = rowEl(container, 'member');
    expect(member.classList.contains('td-mc-card')).toBe(true);
    expect(member.querySelector('.td-mc-pos')?.textContent).toBe('背號 7MF');
    expect(member.textContent).not.toContain('--');
    const actions = member.querySelector('.td-member-action-cell');
    expect(actions?.previousElementSibling?.className).toBe('td-mc-main');
  });

  // 第三期（計畫書 v2.1 §5.3）：「出賽 N 次」改成賽事投影的「登錄 N 場」（見 LegacyTeamMembersCard.comp-stats.test.tsx），users.clubMatchParticipationCount 不再顯示。
  it('舊的出賽次數不再顯示在位置那一行', () => {
    const joined = { ...team, memberJoinedAt: undefined };
    const rows = [{ ...row('member', '隊員丁'), user: { uid: 'member', teamIds: ['team-1'], clubMatchParticipationCount: 3 } }];
    const { container } = render(
      <LegacyTeamMembersCard team={joined} roster={rows} viewer={viewer('member')} onTeamChanged={vi.fn()} onOpenProfile={vi.fn()} />,
    );
    expect(rowEl(container, 'member').querySelector('.td-mc-pos .td-member-match-count')).toBeNull();
    expect(rowEl(container, 'member').textContent).not.toContain('出賽');
  });

  it('背號是浮水印；沒有背號改放淡球衣；管理模式背號仍在、操作鈕列在卡片底部', () => {
    const { container } = render(
      <LegacyTeamMembersCard team={team} roster={roster} viewer={viewer('manager')} onTeamChanged={vi.fn()} onOpenProfile={vi.fn()} />,
    );
    const member = () => rowEl(container, 'member');
    expect(member().querySelector('.td-mc-wm')?.textContent).toBe('7');
    expect(member().querySelector('.td-mc-wm.is-shirt')).toBeNull();
    const coachWm = rowEl(container, 'coach').querySelector('.td-mc-wm');
    expect(coachWm?.classList.contains('is-shirt')).toBe(true);
    expect(coachWm?.getAttribute('aria-hidden')).toBe('true');
    expect(coachWm?.textContent).toBe('');

    fireEvent.click(within(container as HTMLElement).getByRole('button', { name: '成員管理' }));
    expect(container.querySelector('.td-member-cards.is-editing')).not.toBeNull();
    expect(member().querySelector('.td-mc-wm')?.textContent).toBe('7');
    expect(member().textContent).toContain('隊員丁');
    // 閃卡光澤三層（絕對定位、不佔版面）排在最後，略過它們再看最後一個內容元素。
    expect([...member().children].filter((el) => !['holo-foil', 'holo-glitter', 'holo-glare'].some((c) => el.classList.contains(c))).pop()?.classList.contains('td-member-manage-actions')).toBe(true);
    // 名單卡閃卡光澤（站長 12-09）：每張卡三層 aria-hidden 圖層，靜態不掛事件（卡上不會被寫入 --mx）。
    for (const card of container.querySelectorAll<HTMLElement>('.td-mc-card')) {
      expect(card.classList.contains('holo-host')).toBe(true);
      expect([...card.querySelectorAll(':scope > .holo-foil, :scope > .holo-glitter, :scope > .holo-glare')].map((el) => el.getAttribute('aria-hidden'))).toEqual(['true', 'true', 'true']);
      fireEvent.pointerMove(card, { clientX: 10, clientY: 10, pointerType: 'mouse' });
      expect(card.style.getPropertyValue('--mx')).toBe('');
    }
    expect(member().querySelector('.td-member-remove-btn')).not.toBeNull();

    fireEvent.click(within(container as HTMLElement).getByRole('button', { name: '完成' }));
    expect(container.querySelector('.td-member-cards.is-editing')).toBeNull();
    expect(container.querySelector('.td-member-manage-actions')).toBeNull();
  });
});
