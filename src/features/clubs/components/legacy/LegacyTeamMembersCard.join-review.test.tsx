// 成員卡的入隊審核入口（club-unify plan §10.5／§10.11，站長 12-07 預覽 Q1、Q3）：
// 審核鈕＋紅點、三顆按鈕時人數獨立一行（01c）、非職員從站內信進來的頂端提示 2 秒後淡出。
// 修正前應失敗的理由：修正前成員卡沒有審核入口與非職員提示。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClubViewer, TeamDoc, TeamRosterRow } from '../../data/types';
import { LegacyTeamMembersCard, type LegacyTeamMembersCardProps } from './LegacyTeamMembersCard';

vi.mock('@/ui/Toast', () => ({ toast: { show: vi.fn(), clear: vi.fn() } }));
vi.mock('@/data/user-roles', () => ({ getCachedUserLevel: () => 5 }));
vi.mock('../../data/subgroups', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../data/subgroups')>()),
  loadTeamSubgroups: vi.fn(),
}));

const { loadTeamSubgroups } = await import('../../data/subgroups');

const team: TeamDoc = { id: 'team-1', _docId: 'team-1', name: '雷霆 FC', captainUid: 'mgr', leaderUids: ['lead'], coachUids: ['coach'] };

function row(uid: string, name: string): TeamRosterRow {
  return { uid, name, isMember: true, roles: [], user: { uid, name, teamIds: ['team-1'] } as never, labelKey: 'clubs.roster.member', isMissingName: false };
}
const roster = [row('mgr', '林主席'), row('coach', '陳教練'), row('u1', '王小明')];
const viewer = (uid: string): ClubViewer => ({ uid, teamIds: new Set(['team-1']), hasPermission: () => false });

function renderCard(uid: string, extra: Partial<LegacyTeamMembersCardProps> = {}) {
  return render(
    <LegacyTeamMembersCard team={team} roster={roster} viewer={viewer(uid)} onTeamChanged={vi.fn()} onOpenProfile={vi.fn()} {...extra} />,
  );
}

beforeEach(() => {
  vi.mocked(loadTeamSubgroups).mockResolvedValue({ groups: [{ id: 'sg01', gen: 1, name: 'A 隊', memberUids: [] }], takenIds: ['sg01'] });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('成員卡入隊審核', () => {
  it('審核鈕帶紅點數字，按下打開清單；超過 99 顯示 99+', async () => {
    const onOpen = vi.fn();
    const view = renderCard('coach', { joinReview: { count: 3, onOpen } });
    const btn = await waitFor(() => {
      const el = view.container.querySelector<HTMLElement>('.td-member-review-btn');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(btn.textContent).toContain('審核');
    expect(btn.querySelector('.td-review-badge')?.textContent).toBe('3');
    expect(btn.querySelector('.td-review-badge')?.getAttribute('aria-label')).toBe('3 筆待審');
    fireEvent.click(btn);
    expect(onOpen).toHaveBeenCalledTimes(1);

    view.rerender(<LegacyTeamMembersCard team={team} roster={roster} viewer={viewer('coach')} onTeamChanged={vi.fn()} onOpenProfile={vi.fn()} joinReview={{ count: 120, onOpen }} />);
    expect(view.container.querySelector('.td-member-review-btn .td-review-badge')?.textContent).toBe('99+');
    view.rerender(<LegacyTeamMembersCard team={team} roster={roster} viewer={viewer('coach')} onTeamChanged={vi.fn()} onOpenProfile={vi.fn()} joinReview={{ count: 0, onOpen }} />);
    expect(view.container.querySelector('.td-member-review-btn .td-review-badge')).toBeNull();
  });

  it('沒傳 joinReview（不能審）就沒有審核鈕', async () => {
    const view = renderCard('u1');
    await screen.findByText('王小明');
    expect(view.container.querySelector('.td-member-review-btn')).toBeNull();
  });

  it('三顆按鈕（審核、小組、成員管理）：人數獨立一行；沒有小組只兩顆時照原排法', async () => {
    const view = renderCard('mgr', { joinReview: { count: 1, onOpen: vi.fn() } });
    await waitFor(() => expect(view.container.querySelectorAll('.sg-head-actions > button')).toHaveLength(3));
    expect(view.container.querySelector('.td-member-top')?.classList.contains('is-stacked')).toBe(true);
    cleanup();
    vi.mocked(loadTeamSubgroups).mockResolvedValue({ groups: [], takenIds: [] });
    const coachView = renderCard('coach', { joinReview: { count: 1, onOpen: vi.fn() } });
    await waitFor(() => expect(coachView.container.querySelector('.td-member-review-btn')).toBeTruthy());
    await waitFor(() => expect(loadTeamSubgroups).toHaveBeenCalled());
    expect(coachView.container.querySelectorAll('.sg-head-actions > button')).toHaveLength(2);
    expect(coachView.container.querySelector('.td-member-top')?.classList.contains('is-stacked')).toBe(false);
  });

  it('站長裁定 r1／退修 r2：標頭按鈕外框規則權重高於 team.css，含 hover／active（選取中無框）', () => {
    const css = readFileSync(resolve(__dirname, 'team-subgroups.css'), 'utf8');
    const ring = 'box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--td-mm-accent-ink) 32%, transparent)';
    expect(css).toContain(`.td-member-management-panel .sg-head-actions .td-member-edit-btn { min-height: 36px; ${ring}; }`);
    const sel = '.td-member-management-panel .sg-head-actions .td-member-edit-btn';
    expect(css).toContain(`${sel}:hover,
${sel}:active { ${ring}; }`);
    expect(css).toContain(`${sel}.is-active:hover,
${sel}.is-active:active { box-shadow: none; }`);
  });

  it('非職員提示：頂端一行，2 秒後淡出再通知頁面清掉', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onDone = vi.fn();
    const view = renderCard('u1', { reviewDenied: { onDone } });
    const notice = await waitFor(() => {
      const el = view.container.querySelector<HTMLElement>('.td-review-denied');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(notice.textContent).toBe('你目前不是這個俱樂部的職員，無法審核');
    expect(notice.classList.contains('is-leaving')).toBe(false);
    act(() => { vi.advanceTimersByTime(2000); });
    expect(view.container.querySelector('.td-review-denied')?.classList.contains('is-leaving')).toBe(true);
    expect(onDone).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(300); });
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
