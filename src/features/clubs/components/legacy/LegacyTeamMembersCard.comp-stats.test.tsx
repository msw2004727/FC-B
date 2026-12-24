// 第三期：成員卡「登錄 N 場」＋放大卡賽事數據（計畫書 v2.1 §5.3）。
// 重點：users.uid 欄位 ≠ 文件 id 的成員也查得到（R-ID-002）；放大卡不另讀（整頁只讀一次）。
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@/i18n/i18n';
import type { ClubViewer, TeamDoc, TeamRosterRow } from '../../data/types';
import { LegacyTeamMembersCard } from './LegacyTeamMembersCard';

vi.mock('@/ui/Toast', () => ({ toast: { show: vi.fn(), clear: vi.fn() } }));
vi.mock('@/data/user-roles', () => ({ getCachedUserLevel: () => 5 }));
vi.mock('../../data/subgroups', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/subgroups')>();
  return { ...actual, loadTeamSubgroups: vi.fn() };
});
vi.mock('../../data/club-comp-members', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/club-comp-members')>();
  return { ...actual, loadClubCompMembers: vi.fn() };
});

const { loadTeamSubgroups } = await import('../../data/subgroups');
const { loadClubCompMembers } = await import('../../data/club-comp-members');

const baseTeam: TeamDoc = {
  id: 'team-1',
  _docId: 'team-doc-1',
  name: '測試 FC',
  sportTag: 'football',
  captainUid: 'cap',
  leaderUids: [],
  coachUids: [],
  memberMatchData: {},
};

// u2 的 users 文件 id（doc-u2）和 uid 欄位（u2）不同。
function row(uid: string, name: string, docId: string, roles: string[] = []): TeamRosterRow {
  return {
    uid,
    name,
    isMember: true,
    roles,
    user: { uid, _docId: docId, name, teamIds: ['team-1'] } as never,
    labelKey: 'clubs.roster.member',
    isMissingName: false,
  };
}

const roster = [row('cap', '甲主席', 'cap', ['clubs.role.captain']), row('u1', '乙成員', 'u1'), row('u2', '丙成員', 'doc-u2')];

const MEMBERS = {
  cap: { reg: 4, w: 2, g: 0, y: 0, r: 0, cs: 1, champ: 0, comps: 1 },
  'doc-u2': { reg: 6, w: 4, g: 3, y: 1, r: 0, cs: 2, champ: 1, comps: 2 },
  u2: { reg: 99 }, // 誤用 uid 欄位查表才會拿到這筆
};

const viewer: ClubViewer = { uid: 'cap', teamIds: new Set(['team-1']), hasPermission: () => false };

function renderCard(team: TeamDoc = baseTeam) {
  return render(<LegacyTeamMembersCard team={team} roster={roster} viewer={viewer} onTeamChanged={vi.fn()} onOpenProfile={vi.fn()} />);
}

function card(container: Element, uid: string): HTMLElement {
  const el = container.querySelector<HTMLElement>(`[data-member-key="uid:${uid}"]`);
  if (!el) throw new Error(`missing card ${uid}`);
  return el;
}

async function openZoom(container: Element, uid: string, name: string): Promise<HTMLElement> {
  fireEvent.click(within(card(container, uid)).getByRole('button', { name: `查看 ${name} 的成員卡` }));
  return waitFor(() => {
    const el = document.body.querySelector<HTMLElement>('.mz-comp');
    if (!el) throw new Error('no comp section');
    return el;
  });
}

const axisNames = (comp: Element): string[] =>
  Array.from(comp.querySelectorAll('.mz-hex-name')).map((el) => (el.firstChild?.textContent ?? '').trim());

beforeAll(async () => {
  await setLocale('zh-TW');
});

beforeEach(() => {
  vi.mocked(loadTeamSubgroups).mockResolvedValue({ groups: [], takenIds: [] });
  vi.mocked(loadClubCompMembers).mockResolvedValue(MEMBERS);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('成員卡登錄場次', () => {
  it('有紀錄顯示「登錄 N 場」、沒紀錄不顯示；鍵用 users 文件 id', async () => {
    const { container } = renderCard();
    await waitFor(() => expect(card(container, 'cap').textContent).toContain('登錄 4 場'));
    expect(card(container, 'u2').textContent).toContain('登錄 6 場');
    expect(card(container, 'u2').textContent).not.toContain('99');
    expect(card(container, 'u1').querySelector('.td-member-match-count')).toBeNull();
    expect(container.textContent).not.toContain('出賽');
    expect(loadClubCompMembers).toHaveBeenCalledTimes(1);
    expect(loadClubCompMembers).toHaveBeenCalledWith('team-doc-1');
  });
});

describe('放大卡賽事數據', () => {
  it('uid ≠ 文件 id 的成員：六軸照競技類清單、數字正確、不另讀', async () => {
    const { container } = renderCard();
    await waitFor(() => expect(card(container, 'u2').textContent).toContain('登錄 6 場'));
    const comp = await openZoom(container, 'u2', '丙成員');
    const names = axisNames(comp);
    expect(names).toEqual(['登錄場次', '進球', '場均進球', '紀律分', '勝率', '零封率']);
    const values = Array.from(comp.querySelectorAll('.mz-hex-value')).map((el) => el.textContent);
    expect(values).toEqual(['6', '3', '0.50', '92', '67%', '33%']);
    expect(comp.querySelector('.mz-hex-area')).not.toBeNull();
    expect(comp.querySelectorAll('.mz-hex-label .mz-help')).toHaveLength(6);
    expect(comp.querySelectorAll('.mz-figs .mz-help')).toHaveLength(0);
    expect(loadClubCompMembers).toHaveBeenCalledTimes(1);
  });

  it('沒有紀錄：照畫底網與軸名、不畫落點、顯示空狀態', async () => {
    const { container } = renderCard();
    await waitFor(() => expect(card(container, 'cap').textContent).toContain('登錄 4 場'));
    const comp = await openZoom(container, 'u1', '乙成員');
    expect(comp.querySelectorAll('.mz-hex-ring')).toHaveLength(3);
    expect(comp.querySelector('.mz-hex-area')).toBeNull();
    expect(comp.querySelector('.mz-hex-empty')).not.toBeNull();
    expect(Array.from(comp.querySelectorAll('.mz-hex-value')).every((el) => el.textContent === '—')).toBe(true);
  });

  it('非競技類以參賽賽事取代勝率', async () => {
    const { container } = renderCard({ ...baseTeam, type: 'leisure' });
    await waitFor(() => expect(card(container, 'u2').textContent).toContain('登錄 6 場'));
    const comp = await openZoom(container, 'u2', '丙成員');
    const names = axisNames(comp);
    expect(names).toContain('參賽賽事');
    expect(names).not.toContain('勝率');
  });

  it('點「?」開說明，按知道了關閉', async () => {
    const { container } = renderCard();
    await waitFor(() => expect(card(container, 'u2').textContent).toContain('登錄 6 場'));
    const comp = await openZoom(container, 'u2', '丙成員');
    fireEvent.click(within(comp).getByRole('button', { name: '紀律分' }));
    const dialog = await waitFor(() => {
      const el = document.body.querySelector<HTMLElement>('.mz-help-layer [role="dialog"]');
      if (!el) throw new Error('no help');
      return el;
    });
    expect(dialog.querySelector('.mz-help-formula')).not.toBeNull();
    fireEvent.click(dialog.querySelector('.mz-help-ok') as HTMLElement);
    await waitFor(() => expect(document.body.querySelector('.mz-help-layer')).toBeNull());
    expect(document.body.querySelector('.mz-comp')).not.toBeNull();
  });

  it('說明彈窗掛在放大卡面板內；Esc 只關說明、不關放大卡；焦點回到「?」', async () => {
    const { container } = renderCard();
    await waitFor(() => expect(card(container, 'u2').textContent).toContain('登錄 6 場'));
    const comp = await openZoom(container, 'u2', '丙成員');
    const helpBtn = within(comp).getByRole('button', { name: '紀律分' });
    helpBtn.focus();
    fireEvent.click(helpBtn);
    const dialog = await waitFor(() => {
      const el = document.body.querySelector<HTMLElement>('.mz-help-layer [role="dialog"]');
      if (!el) throw new Error('no help');
      return el;
    });
    expect(dialog.closest('.ui-modal__panel')).not.toBeNull();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(document.body.querySelector('.mz-help-layer')).toBeNull());
    expect(document.body.querySelector('.mz-card')).not.toBeNull();
    expect(document.activeElement).toBe(helpBtn);
  });

  it.each([['籃球', 'basketball'], ['沒填', undefined]])('俱樂部運動是%s：放大卡不出賽事數據（六邊形與進球是足球數據），登錄場次照舊', async (_label, sportTag) => {
    const { container } = renderCard({ ...baseTeam, sportTag });
    await waitFor(() => expect(card(container, 'u2').textContent).toContain('登錄 6 場'));
    fireEvent.click(within(card(container, 'u2')).getByRole('button', { name: '查看 丙成員 的成員卡' }));
    await waitFor(() => expect(document.body.querySelector('.ui-modal__panel')).toBeTruthy());
    expect(document.body.querySelector('.mz-comp')).toBeNull();
  });

  it('管理模式同號提示與登錄場次並存', async () => {
    const team: TeamDoc = {
      ...baseTeam,
      allowDupJersey: false,
      memberMatchData: { u1: { jerseyNumber: '7' }, u2: { jerseyNumber: '07', position: '前鋒' } },
    };
    const { container } = renderCard(team);
    await waitFor(() => expect(card(container, 'u2').textContent).toContain('登錄 6 場'));
    const btn = container.querySelector<HTMLButtonElement>('.td-member-edit-btn');
    if (!btn) throw new Error('missing edit mode button');
    fireEvent.click(btn);
    await waitFor(() => expect(card(container, 'u2').textContent).toContain('背號重複'));
    expect(card(container, 'u2').textContent).toContain('登錄 6 場');
    expect(card(container, 'u2').textContent).not.toContain('出賽');
  });

  it('切換俱樂部：新資料到之前不拿上一隊的資料查表', async () => {
    const { container, rerender } = renderCard();
    await waitFor(() => expect(card(container, 'u2').textContent).toContain('登錄 6 場'));
    let resolve: (v: Record<string, Record<string, number>>) => void = () => {};
    vi.mocked(loadClubCompMembers).mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
    rerender(<LegacyTeamMembersCard team={{ ...baseTeam, id: 'team-2', _docId: 'team-doc-2' }} roster={roster} viewer={viewer} onTeamChanged={vi.fn()} onOpenProfile={vi.fn()} />);
    expect(card(container, 'u2').textContent).not.toContain('登錄 6 場');
    resolve({ 'doc-u2': { reg: 2 } });
    await waitFor(() => expect(card(container, 'u2').textContent).toContain('登錄 2 場'));
    expect(loadClubCompMembers).toHaveBeenLastCalledWith('team-doc-2');
  });

  it('未登入不讀；同一俱樂部重新 render（新物件）不重讀', async () => {
    const guest: ClubViewer = { uid: '', teamIds: new Set(), hasPermission: () => false };
    const { container, rerender } = render(<LegacyTeamMembersCard team={baseTeam} roster={roster} viewer={guest} onTeamChanged={vi.fn()} onOpenProfile={vi.fn()} />);
    await new Promise((r) => setTimeout(r, 0));
    expect(loadClubCompMembers).not.toHaveBeenCalled();
    expect(container.querySelector('.td-member-match-count')).toBeNull();
    rerender(<LegacyTeamMembersCard team={baseTeam} roster={roster} viewer={viewer} onTeamChanged={vi.fn()} onOpenProfile={vi.fn()} />);
    await waitFor(() => expect(card(container, 'u2').textContent).toContain('登錄 6 場'));
    rerender(<LegacyTeamMembersCard team={{ ...baseTeam, name: '改名 FC' }} roster={[...roster]} viewer={{ ...viewer }} onTeamChanged={vi.fn()} onOpenProfile={vi.fn()} />);
    await new Promise((r) => setTimeout(r, 0));
    expect(loadClubCompMembers).toHaveBeenCalledTimes(1);
  });

  it('讀取失敗：不顯示登錄與賽事區', async () => {
    vi.mocked(loadClubCompMembers).mockRejectedValue(new Error('denied'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { container } = renderCard();
      await waitFor(() => expect(warn).toHaveBeenCalled());
      expect(container.querySelector('.td-member-match-count')).toBeNull();
      fireEvent.click(within(card(container, 'u2')).getByRole('button', { name: '查看 丙成員 的成員卡' }));
      await waitFor(() => expect(document.body.querySelector('.mz-card')).not.toBeNull());
      expect(document.body.querySelector('.mz-comp')).toBeNull();
    } finally {
      warn.mockRestore();
    }
  });
});
