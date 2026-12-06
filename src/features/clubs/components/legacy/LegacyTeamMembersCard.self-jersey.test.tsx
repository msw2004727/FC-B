import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CallableError } from '@/data/callables';
import { setLocale } from '@/i18n/i18n';
import type { ClubViewer, TeamDoc, TeamRosterRow } from '../../data/types';
import { LegacyTeamMembersCard } from './LegacyTeamMembersCard';
import { saveMemberMatchData, saveMyTeamMatchData } from './member-management-actions';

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

function row(uid: string, name: string, user: Record<string, unknown> = { uid }): TeamRosterRow {
  return {
    uid,
    name,
    isMember: true,
    roles: [],
    user: { teamIds: ['team-1'], ...user },
    labelKey: 'clubs.roster.member',
    isMissingName: false,
  };
}

const TEAM: TeamDoc = {
  id: 'team-1',
  name: 'FC 測試',
  captainUid: 'manager',
  memberMatchData: {
    me: { jerseyNumber: '7', position: '中場' },
    // 本人另一種鍵（users 文件代號）留著舊背號，不得算成別人
    'me-doc': { jerseyNumber: '23' },
    other: { jerseyNumber: '10', position: '前鋒' },
    third: { jerseyNumber: 'A1' },
    // 已離隊成員留下的舊背號：不算已被使用
    left: { jerseyNumber: '99' },
  },
};

const ROSTER = [
  row('manager', '王經理'),
  row('me', '林本人', { uid: 'me', _docId: 'me-doc' }),
  row('other', '陳隊友'),
  row('third', '張隊友'),
];

function rowEl(container: Element, uid: string): HTMLElement {
  const el = container.querySelector<HTMLElement>(`[data-member-key="uid:${uid}"]`);
  if (!el) throw new Error(`missing row ${uid}`);
  return el;
}

function renderCard(viewer: ClubViewer = viewerOf('me')) {
  const onTeamChanged = vi.fn();
  const result = render(
    <LegacyTeamMembersCard team={TEAM} roster={ROSTER} viewer={viewer} onTeamChanged={onTeamChanged} onOpenProfile={vi.fn()} />,
  );
  return { ...result, onTeamChanged };
}

function jerseyInput(): HTMLInputElement {
  const el = document.body.querySelector<HTMLInputElement>('#td-member-match-jersey');
  if (!el) throw new Error('missing jersey input');
  return el;
}

function saveButton(): HTMLButtonElement {
  const el = document.body.querySelector<HTMLButtonElement>('#team-member-match-modal .app-confirm-ok');
  if (!el) throw new Error('missing save');
  return el;
}

function errorText(): string | null {
  return document.body.querySelector('.td-member-match-error')?.textContent ?? null;
}

function openSelf(container: Element): void {
  fireEvent.click(within(rowEl(container, 'me')).getByRole('button', { name: '設定背號' }));
}

describe('一般成員自改背號（站長 12-06）', () => {
  // 「設定背號」鈕文字讀俱樂部字典。
  beforeAll(async () => {
    await setLocale('zh-TW');
  });

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(saveMyTeamMatchData).mockResolvedValue({ ok: true });
    vi.mocked(saveMemberMatchData).mockResolvedValue({ ok: true });
  });

  afterEach(() => {
    cleanup();
  });

  it('非編輯模式只有本人那一列有「設定背號」鈕（圖示＋文字，在卡片左下）', async () => {
    const { container } = renderCard();
    const btn = await waitFor(() => within(rowEl(container, 'me')).getByRole('button', { name: '設定背號' }));
    // 站長 12-06：鈕上有可見文字（不是只有圖示），名稱就是可見文字。
    expect(btn.querySelector('.td-mc-self-btn-text')?.textContent).toBe('設定背號');
    expect(btn.querySelector('svg')).not.toBeNull();
    expect(btn.classList.contains('td-mc-self-btn')).toBe(true);
    expect(btn.classList.contains('td-member-match-edit-btn')).toBe(true);
    // PM 審圖：鈕在卡片左下（備註那一列開頭），名字那一列只有名字膠囊（整列寬，超長才省略）。
    const foot = rowEl(container, 'me').querySelector('.td-mc-note.has-self-action');
    expect(foot).not.toBeNull();
    expect(foot?.firstElementChild?.classList.contains('td-member-self-actions')).toBe(true);
    expect(rowEl(container, 'me').querySelector('.td-mc-top .td-mc-self-btn')).toBeNull();
    expect(rowEl(container, 'me').classList.contains('has-self-action')).toBe(true);
    expect(rowEl(container, 'other').querySelector('.td-mc-note.has-self-action')).toBeNull();
    for (const uid of ['manager', 'other', 'third']) {
      expect(rowEl(container, uid).querySelector('.td-member-action-cell')).toBeNull();
    }
    expect(container.querySelector('.td-member-edit-btn')).toBeNull();
  });

  it('本人表單只有背號、位置（沒有備註），背號用數字鍵盤', () => {
    const { container } = renderCard();
    openSelf(container);
    expect(document.body.querySelector('#team-member-match-title')?.textContent).toBe('編輯賽事數據');
    expect(jerseyInput().value).toBe('7');
    expect(jerseyInput().getAttribute('inputmode')).toBe('numeric');
    expect(document.body.querySelector<HTMLInputElement>('#td-member-match-position')?.value).toBe('中場');
    expect(document.body.querySelector('#td-member-match-notes')).toBeNull();
    expect(document.body.querySelector('textarea')).toBeNull();
    expect(saveButton().disabled).toBe(false);
  });

  it.each(['abc', '1000', '-1'])('背號「%s」格式紅字並停用儲存', (raw) => {
    const { container } = renderCard();
    openSelf(container);
    fireEvent.input(jerseyInput(), { target: { value: raw } });
    expect(errorText()).toBe('背號請填 0～999');
    expect(saveButton().disabled).toBe(true);
  });

  it('重號紅字並停用儲存；"07" 與 "7" 視為同號（本人原值不算重號）', () => {
    const { container } = renderCard();
    openSelf(container);
    fireEvent.input(jerseyInput(), { target: { value: '10' } });
    expect(errorText()).toBe('背號 10 已有成員使用');
    expect(saveButton().disabled).toBe(true);
    fireEvent.input(jerseyInput(), { target: { value: '07' } });
    expect(errorText()).toBeNull();
    // 本人另一種鍵（users 文件代號）上的 23 不算別人
    fireEvent.input(jerseyInput(), { target: { value: '23' } });
    expect(errorText()).toBeNull();
    expect(saveButton().disabled).toBe(false);
  });

  it('離隊成員的舊背號不擋；現任成員同號仍擋', () => {
    const { container } = renderCard();
    openSelf(container);
    fireEvent.input(jerseyInput(), { target: { value: '99' } });
    expect(errorText()).toBeNull();
    expect(saveButton().disabled).toBe(false);
    fireEvent.input(jerseyInput(), { target: { value: '10' } });
    expect(errorText()).toBe('背號 10 已有成員使用');
  });

  it('幹部路徑同樣只比對現任成員', () => {
    const { container } = renderCard(viewerOf('manager'));
    fireEvent.click(container.querySelector<HTMLButtonElement>('.td-member-edit-btn')!);
    fireEvent.click(within(rowEl(container, 'other')).getByRole('button', { name: '編輯賽事資料' }));
    fireEvent.input(jerseyInput(), { target: { value: '99' } });
    expect(errorText()).toBeNull();
    fireEvent.input(jerseyInput(), { target: { value: '7' } });
    expect(errorText()).toBe('背號 7 已有成員使用');
  });

  it('背號沒改、只改位置不檢查重號；送出走 saveMyTeamMatchData（不含備註）', async () => {
    const { container, onTeamChanged } = renderCard();
    openSelf(container);
    fireEvent.input(document.body.querySelector<HTMLInputElement>('#td-member-match-position')!, { target: { value: '後衛' } });
    expect(errorText()).toBeNull();
    fireEvent.click(saveButton());
    await waitFor(() => expect(saveMyTeamMatchData).toHaveBeenCalledTimes(1));
    expect(vi.mocked(saveMyTeamMatchData).mock.calls[0]![0]).toMatchObject({ jerseyNumber: '7', position: '後衛' });
    expect(saveMemberMatchData).not.toHaveBeenCalled();
    await waitFor(() => expect(document.body.querySelector('#team-member-match-modal')).toBeNull());
    expect(onTeamChanged).toHaveBeenCalled();
  });

  it('伺服器回 JERSEY_TAKEN：表單不關、背號欄顯示重號紅字、儲存停用；改值後紅字消失', async () => {
    vi.mocked(saveMyTeamMatchData).mockRejectedValue(new CallableError('already-exists', 'JERSEY_TAKEN'));
    const { container } = renderCard();
    openSelf(container);
    fireEvent.input(jerseyInput(), { target: { value: '08' } });
    expect(errorText()).toBeNull();
    fireEvent.click(saveButton());
    await waitFor(() => expect(errorText()).toBe('背號 8 已有成員使用'));
    expect(document.body.querySelector('#team-member-match-modal')).not.toBeNull();
    expect(saveButton().disabled).toBe(true);
    fireEvent.input(jerseyInput(), { target: { value: '9' } });
    expect(errorText()).toBeNull();
  });

  it('JERSEY_TAKEN 放在 details 也認得', async () => {
    vi.mocked(saveMyTeamMatchData).mockRejectedValue(
      new CallableError('functions/already-exists', 'taken', { reason: 'JERSEY_TAKEN' }),
    );
    const { container } = renderCard();
    openSelf(container);
    fireEvent.input(jerseyInput(), { target: { value: '12' } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(errorText()).toBe('背號 12 已有成員使用'));
  });

  it('幹部編輯他人：背號有改才查重號，撞號紅字並停用儲存；格式不限', () => {
    const { container } = renderCard(viewerOf('manager'));
    fireEvent.click(container.querySelector<HTMLButtonElement>('.td-member-edit-btn')!);
    fireEvent.click(within(rowEl(container, 'other')).getByRole('button', { name: '編輯賽事資料' }));
    expect(document.body.querySelector('#td-member-match-notes')).not.toBeNull();
    expect(errorText()).toBeNull();
    fireEvent.input(jerseyInput(), { target: { value: '007' } });
    expect(errorText()).toBe('背號 7 已有成員使用');
    expect(saveButton().disabled).toBe(true);
    fireEvent.input(jerseyInput(), { target: { value: 'A1' } });
    expect(errorText()).toBe('背號 A1 已有成員使用');
    fireEvent.input(jerseyInput(), { target: { value: 'B2' } });
    expect(errorText()).toBeNull();
    expect(saveButton().disabled).toBe(false);
  });
});
