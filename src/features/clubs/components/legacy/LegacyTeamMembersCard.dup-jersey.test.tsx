import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@/i18n/i18n';
import type { ClubViewer, TeamDoc, TeamRosterRow } from '../../data/types';
import { LegacyTeamMembersCard } from './LegacyTeamMembersCard';

vi.mock('@/ui/Toast', () => ({
  toast: { show: vi.fn(), clear: vi.fn() },
}));

vi.mock('@/data/user-roles', () => ({ getCachedUserLevel: () => 5 }));

// 幹部視角會讀小組：換成空結果，不連 Firestore。
vi.mock('../../data/subgroups', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/subgroups')>();
  return { ...actual, loadTeamSubgroups: vi.fn(async () => ({ groups: [], takenIds: [] })) };
});

vi.mock('./member-management-actions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./member-management-actions')>();
  return {
    ...actual,
    saveMemberMatchData: vi.fn(),
    saveMyTeamMatchData: vi.fn(),
  };
});

function viewerOf(uid: string): ClubViewer {
  // 不帶 teamIds：不觸發小組讀取（與本測試無關）。
  return { uid, teamIds: new Set(), hasPermission: () => false };
}

function row(uid: string, name: string): TeamRosterRow {
  return {
    uid,
    name,
    isMember: true,
    roles: [],
    user: { teamIds: ['team-1'], uid },
    labelKey: 'clubs.roster.member',
    isMissingName: false,
  };
}

const TEAM: TeamDoc = {
  id: 'team-1',
  name: 'FC 測試',
  captainUid: 'manager',
  allowDupJersey: false,
  memberMatchData: {
    a: { jerseyNumber: '7', position: '中場' },
    b: { jerseyNumber: '07', position: '前鋒' },
  },
};

const ROSTER = [
  row('manager', '王主席'),
  row('a', '甲隊友'),
  row('b', '乙隊友'),
];

function rowEl(container: Element, uid: string): HTMLElement {
  const el = container.querySelector<HTMLElement>(`[data-member-key="uid:${uid}"]`);
  if (!el) throw new Error(`missing row ${uid}`);
  return el;
}

function renderCard(team: TeamDoc = TEAM) {
  const result = render(
    <LegacyTeamMembersCard
      team={team}
      roster={ROSTER}
      viewer={viewerOf('manager')}
      onTeamChanged={vi.fn()}
      onOpenProfile={vi.fn()}
    />,
  );
  return result;
}

function enterEditMode(container: Element): void {
  const btn = container.querySelector<HTMLButtonElement>('.td-member-edit-btn');
  if (!btn) throw new Error('missing edit mode button');
  fireEvent.click(btn);
}

describe('俱樂部重複背號紅字（站長 12-07）', () => {
  beforeAll(async () => {
    await setLocale('zh-TW');
  });

  afterEach(() => {
    cleanup();
  });

  it('allowDupJersey:false＋兩位同號：進管理模式後兩張卡都有「背號重複」', async () => {
    const { container } = renderCard();
    expect(container.textContent).not.toContain('背號重複');

    enterEditMode(container);
    await waitFor(() => {
      expect(rowEl(container, 'a').textContent).toContain('背號重複');
    });
    expect(rowEl(container, 'b').textContent).toContain('背號重複');
    expect(rowEl(container, 'manager').textContent).not.toContain('背號重複');
    expect(rowEl(container, 'a').querySelector('.td-mc-dup')).not.toBeNull();
    expect(rowEl(container, 'b').querySelector('.td-mc-dup')).not.toBeNull();
  });

  it('非管理模式不顯示重複背號紅字', () => {
    const { container } = renderCard();
    expect(container.textContent).not.toContain('背號重複');
  });

  it('allowDupJersey 缺值：管理模式也不顯示重複背號紅字', () => {
    const { container } = renderCard({ ...TEAM, allowDupJersey: undefined });
    enterEditMode(container);
    expect(container.textContent).not.toContain('背號重複');
  });
});
