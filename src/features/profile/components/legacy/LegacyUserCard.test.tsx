import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render as preactRender } from 'preact';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/ui/Toast', () => ({ toast: { show: vi.fn() } }));
vi.mock('@/data/profile-private', () => ({ loadPrivateProfile: vi.fn() }));
vi.mock('../../data/profile-model', () => ({ loadUserProfile: vi.fn() }));
vi.mock('../../data/activity-records', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/activity-records')>();
  return {
    formatUserAttendanceSummaryTime: actual.formatUserAttendanceSummaryTime,
    loadUserStats: vi.fn(),
    getFilteredRecords: vi.fn(() => []),
    RECORDS_PAGE_SIZE: 10,
  };
});
// 測試同步更新（站長 11-06 放鴿子／出席率 v2）：元件改用 deriveAttendanceDisplay，部分 mock 要保留真實匯出。
vi.mock('../../data/attendance-summary', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../data/attendance-summary')>()),
  loadUserAttendanceSummary: vi.fn(),
}));
vi.mock('../../data/viewer', () => ({ useViewer: vi.fn() }));
vi.mock('@/data/identity-settings', () => ({ useIdentitySettings: vi.fn(() => null) }));
const routeMock = vi.hoisted(() => vi.fn());
vi.mock('preact-iso', async (importOriginal) => ({
  ...(await importOriginal<typeof import('preact-iso')>()),
  useLocation: () => ({ route: routeMock }),
}));
vi.mock('@/features/inbox/components/pm-dialog-store', () => ({ openPmDialog: vi.fn() }));
vi.mock('../../data/profile-popularity', () => ({
  loadProfilePopularityViews: vi.fn(async () => null),
}));
vi.mock('../../data/record-profile-view', () => ({
  scheduleProfileViewRecord: vi.fn(() => () => undefined),
}));
vi.mock('@/core/events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/core/events')>()),
  emit: vi.fn(),
}));
vi.mock('@/data/firebase', () => ({ getFirebase: vi.fn(async () => ({ db: {} })) }));
const friendsMock = vi.hoisted(() => ({ run: vi.fn(async () => ({})) }));
vi.mock('../../friends/friends-cache', () => {
  class SocialBusyError extends Error {}
  const view = { owner: '', entries: {}, pendingOut: {}, pendingIn: {}, counts: { following: 0, friends: 0 }, prefs: {}, loadedAt: 0 };
  return {
    loadGraph: vi.fn(async () => view),
    peekGraph: () => view,
    relationOf: () => ({ f: false, fr: false, m: false, pendingOut: false, pendingIn: false, busy: false }),
    runSocialAction: friendsMock.run,
    SocialBusyError,
    subscribeFriends: () => () => undefined,
  };
});
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => ({})),
  getDocs: vi.fn(),
}));

import { getDocs } from 'firebase/firestore';

import { emit } from '@/core/events';
import { loadPrivateProfile } from '@/data/profile-private';
import { openPmDialog } from '@/features/inbox/components/pm-dialog-store';
import { toast } from '@/ui/Toast';

import { loadUserStats, getFilteredRecords } from '../../data/activity-records';
import { loadUserAttendanceSummary } from '../../data/attendance-summary';
import { loadUserProfile, type UserProfile } from '../../data/profile-model';
import { loadProfilePopularityViews } from '../../data/profile-popularity';
import { scheduleProfileViewRecord } from '../../data/record-profile-view';
import { _resetPublicProfileCacheForTest } from '../../data/public-profile-cache';
import { useViewer, type ViewerView } from '../../data/viewer';

import { LegacyUserCard } from './LegacyUserCard';

const TARGET = `U${'a'.repeat(32)}`;
const VIEWER = `U${'b'.repeat(32)}`;

function makeViewer(overrides: Partial<ViewerView> = {}): ViewerView {
  return {
    uid: VIEWER,
    role: 'user',
    displayName: 'viewer',
    pictureUrl: null,
    capabilities: [],
    hasPermission: () => false,
    ...overrides,
  } as unknown as ViewerView;
}

function makeProfile(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    uid: TARGET,
    name: 'Bob',
    _docId: TARGET,
    lastActive: null,
    displayName: 'Bob',
    phone: '0912345678',
    gender: '男',
    birthday: '1990-01-01',
    region: '台北市',
    sports: '籃球',
    createdAt: null,
    role: 'user',
    pictureUrl: 'https://example.com/bob.jpg',
    ...overrides,
  };
}

function summaryOf(uid: string, overrides: Record<string, unknown> = {}) {
  return {
    uid,
    exists: true,
    sourceVersion: 1,
    expectedCount: 5,
    attendedCount: 4,
    completedCount: 4,
    attendRate: 80,
    updatedAt: null,
    ...overrides,
  };
}

const toggleOf = (c: Element): HTMLButtonElement =>
  c.querySelector('#uc-records-toggle') as HTMLButtonElement;

describe('LegacyUserCard（11-06 名片型）', () => {
  beforeEach(() => {
    document.documentElement.lang = 'zh-TW';
    vi.clearAllMocks();
    _resetPublicProfileCacheForTest();
    vi.mocked(loadUserProfile).mockResolvedValue(makeProfile());
    vi.mocked(loadUserStats).mockImplementation(async (uid: string) => ({
      uid,
      activityRecords: [],
      attendanceRecords: [],
    }));
    vi.mocked(loadUserAttendanceSummary).mockImplementation(async (uid: string) => summaryOf(uid));
    vi.mocked(getFilteredRecords).mockReturnValue([]);
    vi.mocked(useViewer).mockReturnValue(makeViewer());
    vi.mocked(loadProfilePopularityViews).mockResolvedValue(null);
    vi.mocked(scheduleProfileViewRecord).mockReturnValue(() => undefined);
    vi.mocked(loadPrivateProfile).mockResolvedValue(null);
  });

  afterEach(() => {
    cleanup();
  });

  async function renderCard(uid = TARGET) {
    const r = render(<LegacyUserCard uid={uid} />);
    await waitFor(() => expect(r.container.querySelector('.pp-hd')).toBeTruthy());
    return r;
  }

  it('讀取失敗（例如權限不足）顯示載入失敗，不顯示找不到用戶資料', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.mocked(loadUserProfile).mockRejectedValue(Object.assign(new Error('denied'), { code: 'permission-denied' }));
    const { container } = render(<LegacyUserCard uid={TARGET} />);
    await waitFor(() => expect(container.textContent).toContain('載入失敗，請稍後再試'));
    expect(container.textContent).not.toContain('找不到用戶資料');
    expect(container.textContent).not.toContain('profile.userNotFound');
    expect(loadUserProfile).toHaveBeenCalledWith(TARGET, { strict: true });
  });

  it('真的不存在（回 null）走找不到用戶資料那一格，不顯示載入失敗', async () => {
    vi.mocked(loadUserProfile).mockResolvedValue(null);
    const { container } = render(<LegacyUserCard uid={TARGET} />);
    await waitFor(() => expect(container.querySelector('.info-card')).toBeTruthy());
    await waitFor(() => expect(container.textContent).not.toContain('載入中'));
    expect(container.textContent).not.toContain('載入失敗，請稍後再試');
  });

  it('版面順序：頭部 → 動作鈕 → 分隔線 → 三格統計 → 資料 → 活動明細 → 分享名片；徽章格已移除', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ role: 'admin' }));
    vi.mocked(loadUserProfile).mockResolvedValue(
      makeProfile({ socialLinks: { fb: 'bob.fb' } }),
    );
    const { container } = await renderCard();
    const order = [
      '.pp-hd',
      '.pp-acts',
      '.pp-social',
      '.pp-sep',
      '.pp-stats',
      '.pp-h',
      '.pp-rows',
      '#uc-records-toggle',
      '#uc-records-panel',
      '.pp-share',
    ].map((sel) => container.querySelector(sel));
    order.forEach((el) => expect(el).toBeTruthy());
    for (let i = 1; i < order.length; i++) {
      const prev = order[i - 1] as Element;
      const cur = order[i] as Element;
      // eslint-disable-next-line no-bitwise
      expect(prev.compareDocumentPosition(cur) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    const labels = Array.from(container.querySelectorAll('.pp-row > span:first-child')).map(
      (el) => el.textContent,
    );
    expect(labels).toEqual(['性別', '生日', '地區', '運動類別', '所屬俱樂部', '聯繫方式', '加入時間']);
    expect(container.textContent).not.toContain('徽章');
    expect(container.querySelector('.uc-blur-overlay')).toBeNull();
    expect(container.textContent).toContain('分享名片');
  });

  // 測試同步更新（站長 11-06 放鴿子／出席率 v2）：「應到」改「參與」；沒有 v2 退回舊算法、不顯示「計 N 場」。
  it('三格統計開頁自動讀 1 次（參與／完成／出席率），明細不讀', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ role: 'admin' }));
    vi.mocked(loadUserAttendanceSummary).mockResolvedValue(
      summaryOf(TARGET, { expectedCount: 26, attendedCount: 22, completedCount: 14, attendRate: 85 }),
    );
    const { container } = await renderCard();
    await waitFor(() => expect(container.querySelector('#uc-stat-total')?.textContent).toBe('26'));
    expect(container.querySelector('#uc-stat-done')?.textContent).toBe('14');
    expect(container.querySelector('#uc-stat-rate')?.textContent).toBe('85%');
    expect(loadUserAttendanceSummary).toHaveBeenCalledTimes(1);
    expect(loadUserAttendanceSummary).toHaveBeenCalledWith(TARGET, {});
    expect(loadUserStats).not.toHaveBeenCalled();
    expect(container.querySelector('.pp-counted')).toBeNull();
    // 明細收合時先顯示參與場次
    expect(container.querySelector('.pp-cnt')?.textContent).toBe('26');
    expect(toggleOf(container).getAttribute('aria-expanded')).toBe('false');
    expect((container.querySelector('#uc-records-panel') as HTMLElement).hidden).toBe(true);
  });

  it.each([
    { counted: 12, completed: 9, rate: '75%' },
    { counted: 2, completed: 1, rate: '1/2' },
    { counted: 0, completed: 0, rate: '--' },
  ])('v2 摘要：參與／完成／出席率 $rate，出席率下方「計 $counted 場」', async ({ counted, completed, rate }) => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ role: 'admin' }));
    vi.mocked(loadUserAttendanceSummary).mockResolvedValue(summaryOf(TARGET, {
      expectedCount: 99, completedCount: 99, attendRate: 99,
      v2: { since: '2026-11-06', participatedCount: 20, countedCount: counted, countedCompletedCount: completed },
    }));
    const { container } = await renderCard();
    await waitFor(() => expect(container.querySelector('#uc-stat-total')?.textContent).toBe('20'));
    expect(container.querySelector('#uc-stat-done')?.textContent).toBe(String(completed));
    expect(container.querySelector('#uc-stat-rate')?.textContent).toBe(rate);
    // 此檔沒載語系字典，文字會顯示 key；「計 N 場」文案由 PlayerCard.test 以真字典驗證。
    expect(container.querySelector('#uc-stat-rate')?.parentElement?.querySelector('.pp-counted')?.textContent)
      .toBe('profile.playerCard.countedGames');
    // 「活動明細 N」跟著參與場次
    expect(container.querySelector('.pp-cnt')?.textContent).toBe('20');
  });

  it('活動明細點開才讀 loadUserStats；收合再展開不重讀；清單以公開模式過濾', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ role: 'admin' }));
    const { container } = await renderCard();
    expect(loadUserStats).not.toHaveBeenCalled();
    fireEvent.click(toggleOf(container));
    await waitFor(() => expect(loadUserStats).toHaveBeenCalledWith(TARGET));
    expect(toggleOf(container).getAttribute('aria-expanded')).toBe('true');
    await waitFor(() => expect(getFilteredRecords).toHaveBeenCalled());
    for (const call of vi.mocked(getFilteredRecords).mock.calls) expect(call[2]).toBe(true);

    fireEvent.click(toggleOf(container));
    fireEvent.click(toggleOf(container));
    expect(loadUserStats).toHaveBeenCalledTimes(1);

    // 頁籤：預設「全部」，切換到「取消」
    const allTab = container.querySelector('#uc-record-tabs [data-filter="all"]');
    expect(allTab?.getAttribute('aria-selected')).toBe('true');
    fireEvent.click(container.querySelector('#uc-record-tabs [data-filter="cancelled"]') as Element);
    await waitFor(() =>
      expect(vi.mocked(getFilteredRecords)).toHaveBeenCalledWith(expect.anything(), 'cancelled', true),
    );
  });

  it('快取：同一工作階段同一 uid 重開名片不重讀三格統計與明細；重新整理鈕強制重讀', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ role: 'admin' }));
    const first = await renderCard();
    await waitFor(() => expect(first.container.querySelector('#uc-stat-total')?.textContent).toBe('5'));
    fireEvent.click(toggleOf(first.container));
    await waitFor(() => expect(loadUserStats).toHaveBeenCalledTimes(1));
    first.unmount();

    const second = await renderCard();
    await waitFor(() => expect(second.container.querySelector('#uc-stat-total')?.textContent).toBe('5'));
    fireEvent.click(toggleOf(second.container));
    await waitFor(() =>
      expect(second.container.querySelector('#uc-activity-records .pp-loading')).toBeNull(),
    );
    expect(loadUserAttendanceSummary).toHaveBeenCalledTimes(1);
    expect(loadUserStats).toHaveBeenCalledTimes(1);

    vi.mocked(loadUserAttendanceSummary).mockResolvedValue(summaryOf(TARGET, { expectedCount: 9 }));
    fireEvent.click(second.container.querySelector('#uc-records-refresh') as Element);
    await waitFor(() => expect(loadUserStats).toHaveBeenCalledTimes(2));
    expect(loadUserAttendanceSummary).toHaveBeenLastCalledWith(TARGET, { fresh: true });
    await waitFor(() => expect(second.container.querySelector('#uc-stat-total')?.textContent).toBe('9'));
  });

  it('私訊：他人且為合法 LINE UID 時顯示（主色），點了呼叫 openPmDialog({uid,name,pictureUrl})', async () => {
    const { container } = await renderCard();
    const pm = container.querySelector('[data-action="pm"]') as HTMLButtonElement;
    expect(pm).toBeTruthy();
    expect(pm.classList.contains('pp-pri')).toBe(true);
    fireEvent.click(pm);
    expect(openPmDialog).toHaveBeenCalledWith({
      uid: TARGET,
      name: 'Bob',
      pictureUrl: 'https://example.com/bob.jpg',
    });
  });

  it('私訊：對方不是合法 LINE UID 時不顯示（加好友、關注仍在）', async () => {
    vi.mocked(loadUserProfile).mockResolvedValue(makeProfile({ uid: 'doc-uid', _docId: 'doc-uid' }));
    const { container } = await renderCard('doc-uid');
    expect(container.querySelector('[data-action="pm"]')).toBeNull();
    expect(container.querySelector('[data-action="friend"]')).toBeTruthy();
    expect(container.querySelector('[data-action="follow"]')).toBeTruthy();
  });

  it('iPhone App 內：不顯示分享名片；非 LINE 帳號整排動作不顯示，LINE 帳號三顆都在', async () => {
    const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) Mobile/15E148 ToosterXiOS/1.0');
    try {
      const line = await renderCard();
      expect(line.container.querySelector('.pp-share')).toBeNull();
      expect(Array.from(line.container.querySelectorAll('.pp-ab'))).toHaveLength(3);
      line.unmount();
      vi.mocked(loadUserProfile).mockResolvedValue(makeProfile({ uid: 'doc-uid', _docId: 'doc-uid' }));
      const other = await renderCard('doc-uid');
      expect(other.container.querySelector('.pp-acts')).toBeNull();
      expect(other.container.querySelector('.pp-share')).toBeNull();
    } finally {
      ua.mockRestore();
    }
  });

  it('私訊：未登入時按私訊改導登入，不開私訊', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ uid: null as unknown as string }));
    const { container } = await renderCard();
    vi.mocked(emit).mockClear();
    fireEvent.click(container.querySelector('[data-action="pm"]') as Element);
    expect(emit).toHaveBeenCalledWith('auth:login-request', {});
    expect(openPmDialog).not.toHaveBeenCalled();
  });

  it('加好友、關注：2026-12-08 起開放，送出 request／follow（取代原「功能尚未開放」）', async () => {
    friendsMock.run.mockClear();
    const { container } = await renderCard();
    await waitFor(() => expect(container.querySelector('[data-action="follow"]')?.className).not.toContain('ff-wait'));
    fireEvent.click(container.querySelector('[data-action="friend"]') as Element);
    fireEvent.click(container.querySelector('[data-action="follow"]') as Element);
    await waitFor(() => expect(friendsMock.run).toHaveBeenCalledTimes(2));
    expect(friendsMock.run.mock.calls).toEqual([
      [VIEWER, TARGET, 'request'],
      [VIEWER, TARGET, 'follow'],
    ]);
    expect(vi.mocked(toast.show)).not.toHaveBeenCalled();
  });

  it('本人看自己：沒有動作列（無私訊），有聯繫方式', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ uid: TARGET }));
    const { container } = await renderCard();
    expect(container.querySelector('.pp-acts')).toBeNull();
    expect(container.querySelector('[data-action="pm"]')).toBeNull();
    expect(container.textContent).toContain('聯繫方式');
    expect(container.textContent).toContain('0912345678');
  });

  it('一般登入者看他人 → 沒有聯繫方式；全域管理員看他人 → 有', async () => {
    const r1 = await renderCard();
    expect(r1.container.textContent).not.toContain('聯繫方式');
    expect(r1.container.textContent).not.toContain('0912345678');
    r1.unmount();

    vi.mocked(useViewer).mockReturnValue(makeViewer({ uid: 'admin-uid', role: 'admin' }));
    const r2 = await renderCard();
    expect(r2.container.textContent).toContain('聯繫方式');
    expect(r2.container.textContent).toContain('0912345678');
  });

  it('站長 12-04：一般登入者看他人沒有生日；本人與全域管理員看得到', async () => {
    const r1 = await renderCard();
    expect(r1.container.textContent).not.toContain('生日');
    expect(r1.container.textContent).not.toContain('1990-01-01');
    r1.unmount();

    vi.mocked(useViewer).mockReturnValue(makeViewer({ uid: TARGET }));
    const r2 = await renderCard();
    expect(r2.container.textContent).toContain('1990-01-01');
    r2.unmount();

    vi.mocked(useViewer).mockReturnValue(makeViewer({ uid: 'admin-uid', role: 'admin' }));
    const r3 = await renderCard();
    expect(r3.container.textContent).toContain('1990-01-01');
  });

  it.each([
    ['user', '一般用戶', '#6b7280'],
    ['coach', '教練', '#d97706'],
    ['captain', '主席', '#7c3aed'],
    ['team_leader', '經理', '#4f46e5'],
    ['venue_owner', '場主', '#ea580c'],
    ['admin', '管理員', '#2563eb'],
    ['super_admin', '總管', '#dc2626'],
  ])('身分標籤與全站 UserTag 統一（12-13 站長選乙）：%s → %s', async (role, label, color) => {
    vi.mocked(loadUserProfile).mockResolvedValue(makeProfile({ role }));
    const { container } = await renderCard();
    const tag = container.querySelector('.pp-role') as HTMLElement;
    expect(tag.textContent).toBe(label);
    expect(tag.style.getPropertyValue('--rt-c')).toBe(color);
  });

  it('身分標籤直接看讀到的文件：網址 uid 與 _docId 不同時仍顯示 profile 的實際角色；隱身管理員顯示一般用戶', async () => {
    vi.mocked(loadUserProfile).mockResolvedValue(
      makeProfile({ uid: 'doc-uid', _docId: 'doc-uid', role: 'coach' }),
    );
    const r1 = await renderCard('line-user-id');
    expect(r1.container.querySelector('.pp-role')?.textContent).toBe('教練');
    r1.unmount();

    vi.mocked(loadUserProfile).mockResolvedValue(makeProfile({ role: 'admin', stealth: true }));
    const r2 = await renderCard();
    expect(r2.container.querySelector('.pp-role')?.textContent).toBe('一般用戶');
  });

  it.each([
    ['admin', '#2563eb', '#93c5fd'],
    ['captain', '#7c3aed', '#c4b5fd'],
    ['team_leader', '#4f46e5', '#a5b4fc'],
    ['coach', '#d97706', '#d97706'],
  ])('深色模式文字色（12-13 站長「深色一併調亮」）：%s 淺 %s／深 %s', async (role, light, dark) => {
    vi.mocked(loadUserProfile).mockResolvedValue(makeProfile({ role }));
    const { container } = await renderCard();
    const tag = container.querySelector('.pp-role.rt-dual') as HTMLElement;
    expect(tag.style.getPropertyValue('--rt-c')).toBe(light);
    expect(tag.style.getPropertyValue('--rt-cd')).toBe(dark);
  });

  it.each([
    [{ role: 'user', clubRoleTop: 'leader' }, '經理'],
    [{ role: 'user', clubRoleTop: 'captain' }, '主席'],
    [{ role: 'coach', clubRoleTop: 'leader' }, '經理'],
    [{ role: 'admin', clubRoleTop: 'captain' }, '管理員'],
    [{ role: 'admin', stealth: true, clubRoleTop: 'captain' }, '主席'],
    [{ role: 'admin', stealth: true }, '一般用戶'],
  ])('以最高身分顯示（含俱樂部職位 clubRoleTop）：%o → %s', async (p, label) => {
    vi.mocked(loadUserProfile).mockResolvedValue(makeProfile(p));
    const { container } = await renderCard();
    expect(container.querySelector('.pp-role')?.textContent).toBe(label);
  });

  it('自訂角色：照 A 顯示自訂名稱與顏色（讀 customRoles 一次）；查不到退回一般用戶', async () => {
    vi.mocked(getDocs).mockResolvedValue({
      docs: [{ id: 'r1', data: () => ({ key: 'vip', label: '貴賓', color: '#123456' }) }],
    } as never);
    vi.mocked(loadUserProfile).mockResolvedValue(makeProfile({ role: 'vip' }));
    const r1 = await renderCard();
    await waitFor(() => expect(r1.container.querySelector('.pp-role')?.textContent).toBe('貴賓'));
    expect((r1.container.querySelector('.pp-role') as HTMLElement).style.getPropertyValue('--rt-c')).toBe('#123456');
    r1.unmount();

    vi.mocked(loadUserProfile).mockResolvedValue(makeProfile({ role: 'ghost' }));
    const r2 = await renderCard();
    await waitFor(() => expect(r2.container.querySelector('.pp-role')?.textContent).toBe('一般用戶'));
    expect(getDocs).toHaveBeenCalledTimes(1);
  });

  it('自訂角色色碼不是 #hex 時退回 #6366f1', async () => {
    vi.mocked(getDocs).mockResolvedValue({
      docs: [{ id: 'r1', data: () => ({ key: 'vip', label: '貴賓', color: 'red;background:url(x)' }) }],
    } as never);
    vi.mocked(loadUserProfile).mockResolvedValue(makeProfile({ role: 'vip' }));
    const { container } = await renderCard();
    await waitFor(() => expect(container.querySelector('.pp-role')?.textContent).toBe('貴賓'));
    const tag = container.querySelector('.pp-role') as HTMLElement;
    expect(tag.style.getPropertyValue('--rt-c')).toBe('#6366f1');
    expect(tag.getAttribute('style')).not.toContain('url');
  });

  it('未登入：對方是自訂角色也不讀 customRoles', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ uid: null as unknown as string }));
    vi.mocked(loadUserProfile).mockResolvedValue(makeProfile({ role: 'vip' }));
    const { container } = await renderCard();
    await new Promise((r) => setTimeout(r, 30));
    expect(getDocs).not.toHaveBeenCalled();
    expect(container.querySelector('.pp-role')?.textContent).toBe('一般用戶');
  });

  it('活動明細載入失敗：toast＋明細區顯示錯誤與重試（不卡載入中），按重試可讀到', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ role: 'admin' }));
    vi.mocked(loadUserStats).mockRejectedValueOnce(new Error('network'));
    const { container } = await renderCard();
    fireEvent.click(toggleOf(container));
    await waitFor(() =>
      expect(vi.mocked(toast.show)).toHaveBeenCalledWith({ message: '活動紀錄刷新失敗' }),
    );
    await waitFor(() => expect(container.querySelector('#uc-activity-records .pp-retry')).toBeTruthy());
    expect(container.querySelector('#uc-activity-records')?.textContent).not.toContain('載入中');
    expect(container.querySelector('#uc-activity-records .reg-loading')).toBeNull();
    fireEvent.click(container.querySelector('#uc-activity-records .pp-retry') as Element);
    await waitFor(() => expect(loadUserStats).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(container.querySelector('#uc-activity-records .pp-loading')).toBeNull());
  });

  it('活動明細載入中有圈與「載入中...」，讀完換成清單', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ role: 'admin' }));
    let resolveStats: (value: { uid: string; activityRecords: never[]; attendanceRecords: never[] }) => void = () => {};
    vi.mocked(loadUserStats).mockReturnValue(new Promise((resolve) => {
      resolveStats = resolve;
    }));
    const { container } = await renderCard();
    fireEvent.click(toggleOf(container));
    const loading = container.querySelector('#uc-activity-records .reg-loading');
    expect(loading?.getAttribute('role')).toBe('status');
    expect(loading?.classList.contains('pp-loading')).toBe(true);
    expect(loading?.textContent).toContain('載入中...');

    resolveStats({ uid: TARGET, activityRecords: [], attendanceRecords: [] });
    await waitFor(() => expect(container.querySelector('#uc-activity-records .reg-loading')).toBeNull());
    expect(container.querySelector('#uc-activity-records .pp-loading')).toBeNull();
  });

  it('網址 uid 與登入者不同、但讀到的文件就是自己：不顯示動作列（不能私訊自己）', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ uid: TARGET }));
    const { container } = await renderCard('line-user-id');
    expect(container.querySelector('.pp-acts')).toBeNull();
    expect(container.querySelector('[data-action="pm"]')).toBeNull();
  });

  it('「活動明細 N」固定用參與場次，展開後也不變', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ role: 'admin' }));
    vi.mocked(getFilteredRecords).mockReturnValue([
      { _docId: 'a', name: 'x', status: 'completed', _displayStatus: 'completed' },
    ]);
    const { container } = await renderCard();
    await waitFor(() => expect(container.querySelector('.pp-cnt')?.textContent).toBe('5'));
    fireEvent.click(toggleOf(container));
    await waitFor(() => expect(container.querySelector('#uc-activity-records .mini-activity')).toBeTruthy());
    expect(container.querySelector('.pp-cnt')?.textContent).toBe('5');
  });

  it('社群連結：只列合法的（不合法的不列）', async () => {
    vi.mocked(loadUserProfile).mockResolvedValue(
      makeProfile({ socialLinks: { fb: 'bob.fb', ig: 'javascript:alert(1)', yt: 'https://user:pw@evil.example/x' } }),
    );
    const { container } = await renderCard();
    const links = Array.from(container.querySelectorAll('.pp-social a')) as HTMLAnchorElement[];
    expect(links.map((a) => a.dataset['platform'])).toEqual(['fb']);
    expect(links[0]?.getAttribute('href')?.startsWith('https://')).toBe(true);
    expect(links[0]?.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('所屬俱樂部：點了導到 /teams/{id}', async () => {
    vi.mocked(loadUserProfile).mockResolvedValue(
      makeProfile({ teamIds: ['tm_1 2'], teamNames: ['台中隊'] }),
    );
    const { container } = await renderCard();
    const club = container.querySelector('.pp-club') as HTMLButtonElement;
    expect(club.textContent).toContain('台中隊');
    fireEvent.click(club);
    expect(routeMock).toHaveBeenCalledWith('/teams/tm_1%202');
  });

  it('同一元件換看另一個人：前一人還在飛的統計延後完成，不可寫進新的名片', async () => {
    const uidA = `U${'1'.repeat(32)}`;
    const uidB = `U${'2'.repeat(32)}`;
    vi.mocked(loadUserProfile).mockImplementation(async (uid: string) =>
      makeProfile({ uid, _docId: uid, name: uid, displayName: uid }),
    );
    let resolveA: (v: ReturnType<typeof summaryOf>) => void = () => {};
    vi.mocked(loadUserAttendanceSummary).mockImplementation((uid: string) =>
      uid === uidA
        ? new Promise((resolve) => {
          resolveA = resolve as typeof resolveA;
        })
        : Promise.resolve(summaryOf(uid, { expectedCount: 5 })),
    );

    const { container, rerender } = render(<LegacyUserCard uid={uidA} />);
    await waitFor(() => expect(loadUserAttendanceSummary).toHaveBeenCalledWith(uidA, {}));

    rerender(<LegacyUserCard uid={uidB} />);
    await waitFor(() => expect(container.querySelector('#uc-stat-total')?.textContent).toBe('5'));

    resolveA(summaryOf(uidA, { expectedCount: 99 }));
    await new Promise((r) => setTimeout(r, 30));
    expect(container.querySelector('#uc-stat-total')?.textContent).toBe('5');
  });

  it('T-048 F8：同一實例換看另一個人的第一次 render（effect 清狀態之前）就不顯示前一人的資料', async () => {
    let resolveB: (p: UserProfile | null) => void = () => {};
    vi.mocked(loadUserProfile).mockImplementation((uid: string) =>
      uid === 'uid-a'
        ? Promise.resolve(makeProfile({ uid, _docId: uid, name: 'Alice', displayName: 'Alice' }))
        : new Promise<UserProfile | null>((resolve) => {
          resolveB = resolve;
        }),
    );

    // 直接用 preact render（不包 act）：effect 在繪製後才跑，render() 回來時的 DOM 就是換 uid 的第一次 render。
    const container = document.createElement('div');
    document.body.appendChild(container);
    try {
      preactRender(<LegacyUserCard uid="uid-a" />, container);
      await waitFor(() => expect(container.textContent).toContain('Alice'));

      preactRender(<LegacyUserCard uid="uid-b" />, container);
      expect(container.textContent).not.toContain('Alice');
      const loading = container.querySelector('.info-card .reg-loading');
      expect(loading?.getAttribute('role')).toBe('status');
      expect(loading?.textContent).toContain('載入中...');

      await waitFor(() => expect(loadUserProfile).toHaveBeenCalledWith('uid-b', { strict: true }));
      resolveB(makeProfile({ uid: 'uid-b', _docId: 'uid-b', name: 'Bob2', displayName: 'Bob2' }));
      await waitFor(() => expect(container.textContent).toContain('Bob2'));
      expect(container.querySelector('.info-card .reg-loading')).toBeNull();
    } finally {
      preactRender(null, container);
      container.remove();
    }
  });

  it('profile.uid 與請求的 uid 不同（以 lineUserId／doc id 後備查詢到）仍正常顯示，統計用讀到的 uid', async () => {
    vi.mocked(loadUserProfile).mockResolvedValue(
      makeProfile({ uid: 'doc-uid', _docId: 'doc-uid', name: 'Carol', displayName: 'Carol' }),
    );
    const { container } = render(<LegacyUserCard uid="line-user-id" />);
    await waitFor(() => expect(container.textContent).toContain('Carol'));
    await waitFor(() => expect(loadUserAttendanceSummary).toHaveBeenCalledWith('doc-uid', {}));
  });

  it('對方 secondaryEnabled=true 時一般登入者仍看得到名片（不整張隱藏）', async () => {
    vi.mocked(loadUserProfile).mockResolvedValue(
      makeProfile({ secondaryEnabled: true, secondaryIdentityEnabled: true }),
    );
    const { container } = await renderCard();
    expect(container.textContent).toContain('Bob');
    expect(container.querySelector('.pp-rows')).toBeTruthy();
  });

  async function cardHtmlWhen(settle: () => void): Promise<{ before: string; after: string; hdClass: string; cardClass: string }> {
    const view = await renderCard();
    await waitFor(() => expect(view.container.querySelector('#uc-stat-total')?.textContent).toBe('5'));
    await waitFor(() => expect(view.container.querySelector('.ff-wait')).toBeNull());
    const before = (view.container.querySelector('.pp-card') as HTMLElement).outerHTML;
    await act(async () => {
      settle();
      await Promise.resolve();
    });
    const after = (view.container.querySelector('.pp-card') as HTMLElement).outerHTML;
    const hdClass = view.container.querySelector('.pp-hd')?.className ?? '';
    const cardClass = view.container.querySelector('.pp-card')?.className ?? '';
    view.unmount();
    return { before, after, hdClass, cardClass };
  }

  it('null／讀取失敗時 .pp-card outerHTML 與載入前一致，不加元素、不加 class', async () => {
    let resolveViews: (views: number | null) => void = () => {};
    vi.mocked(loadProfilePopularityViews).mockImplementation(
      () => new Promise((resolve) => {
        resolveViews = resolve;
      }),
    );
    const pending = await cardHtmlWhen(() => resolveViews(null));
    expect(pending.after).toBe(pending.before);
    expect(pending.after).not.toContain('pp-pop');
    expect(pending.after).not.toContain('pp-has-pop');
    expect(pending.after).not.toContain('popularity-stars');
    expect(pending.hdClass).toBe('uc-header pp-hd');
    expect(pending.cardClass).toBe('user-card-full pp-card');

    let rejectViews: (err: Error) => void = () => {};
    vi.mocked(loadProfilePopularityViews).mockImplementation(
      () => new Promise((_, reject) => {
        rejectViews = reject;
      }),
    );
    const failed = await cardHtmlWhen(() => rejectViews(new Error('permission-denied')));
    expect(failed.after).toBe(failed.before);
    expect(failed.after).not.toContain('pp-has-pop');
    expect(failed.after).toBe(pending.after);
  });

  it('有人氣（含 0）才出現 .pp-pop 與 .pp-has-pop，星星在頭部最後，不顯示人數', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ role: 'admin' }));
    vi.mocked(loadProfilePopularityViews).mockResolvedValue(0);
    const zero = await renderCard();
    await waitFor(() => expect(zero.container.querySelector('.pp-pop')).toBeTruthy());
    expect(zero.container.querySelector('.pp-hd')?.className).toBe('uc-header pp-hd pp-has-pop');
    expect(zero.container.querySelector('.pp-hd')?.lastElementChild?.classList.contains('pp-pop')).toBe(true);
    expect(zero.container.querySelectorAll('.pp-pop .popularity-stars svg')).toHaveLength(5);
    expect(zero.container.querySelector('.pp-pop')?.textContent?.trim()).toBe('');
    zero.unmount();

    vi.mocked(loadProfilePopularityViews).mockResolvedValue(250);
    const { container } = await renderCard();
    await waitFor(() => expect(container.querySelector('.pp-pop')).toBeTruthy());
    expect(container.querySelector('.pp-has-pop')).toBeTruthy();
    expect(container.querySelector('.pp-hd')?.lastElementChild).toBe(container.querySelector('.pp-pop'));
    expect(container.querySelector('.pp-pop')?.textContent?.replace(/\s/g, '')).toBe('');
    expect(container.querySelector('.pp-hd')?.textContent).not.toContain('250');
    expect(container.querySelector('.player-card-popularity-num')).toBeNull();
    const order = [
      '.pp-hd',
      '.pp-acts',
      '.pp-sep',
      '.pp-stats',
      '.pp-h',
      '.pp-rows',
      '#uc-records-toggle',
      '#uc-records-panel',
      '.pp-share',
    ].map((sel) => container.querySelector(sel));
    order.forEach((el) => expect(el).toBeTruthy());
    for (let i = 1; i < order.length; i++) {
      const prev = order[i - 1] as Element;
      const cur = order[i] as Element;
      // eslint-disable-next-line no-bitwise
      expect(prev.compareDocumentPosition(cur) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    const pop = container.querySelector('.pp-pop') as Element;
    const acts = container.querySelector('.pp-acts') as Element;
    // eslint-disable-next-line no-bitwise
    expect(acts.compareDocumentPosition(pop) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('看自己也只有星星、不呼叫計數', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ uid: TARGET }));
    vi.mocked(loadProfilePopularityViews).mockResolvedValue(100);
    const { container } = await renderCard();
    await waitFor(() => expect(container.querySelector('.pp-pop')).toBeTruthy());
    expect(container.querySelector('.pp-pop')?.textContent?.trim()).toBe('');
    expect(container.querySelector('.pp-hd')?.textContent).not.toContain('100');
    expect(scheduleProfileViewRecord).not.toHaveBeenCalled();
  });

  it('未登入不呼叫計數；看別人已登入才排程，參數是 viewer 與 profile.uid', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ uid: null as unknown as string }));
    vi.mocked(loadProfilePopularityViews).mockResolvedValue(80);
    const guest = await renderCard();
    await waitFor(() => expect(guest.container.querySelector('.pp-pop')).toBeTruthy());
    expect(scheduleProfileViewRecord).not.toHaveBeenCalled();
    guest.unmount();

    vi.mocked(useViewer).mockReturnValue(makeViewer());
    vi.mocked(loadUserProfile).mockResolvedValue(
      makeProfile({ uid: 'doc-uid', _docId: 'doc-uid', name: 'Carol', displayName: 'Carol' }),
    );
    render(<LegacyUserCard uid="line-user-id" />);
    await waitFor(() => expect(scheduleProfileViewRecord).toHaveBeenCalledWith(VIEWER, 'doc-uid'));
    expect(loadProfilePopularityViews).toHaveBeenCalledWith('doc-uid');
    expect(scheduleProfileViewRecord).not.toHaveBeenCalledWith(VIEWER, 'line-user-id');
  });

  it('網址 uid 不同但文件是自己：不呼叫計數', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ uid: TARGET }));
    await renderCard('line-user-id');
    expect(scheduleProfileViewRecord).not.toHaveBeenCalled();
  });

  it('卸載取消尚未送出的計數，晚到的人氣結果不 setState', async () => {
    const cancel = vi.fn();
    vi.mocked(scheduleProfileViewRecord).mockReset();
    vi.mocked(scheduleProfileViewRecord).mockReturnValue(cancel);
    let resolveViews: (views: number | null) => void = () => {};
    vi.mocked(loadProfilePopularityViews).mockImplementation(
      () => new Promise((resolve) => {
        resolveViews = resolve;
      }),
    );
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const view = await renderCard();
    await waitFor(() => expect(scheduleProfileViewRecord).toHaveBeenCalledWith(VIEWER, TARGET));
    view.unmount();
    expect(cancel).toHaveBeenCalled();
    await act(async () => {
      resolveViews(10);
      await Promise.resolve();
    });
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('C4b 一般使用者看他人：loadPrivateProfile 未呼叫、電話列不輸出', async () => {
    const { container } = await renderCard();
    await new Promise((r) => setTimeout(r, 10));
    expect(loadPrivateProfile).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain('聯繫方式');
  });

  it('C4b 本人：私密文件 phone 有值 → 顯示私密值', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ uid: TARGET }));
    vi.mocked(loadPrivateProfile).mockResolvedValue({ phone: '0999999999' });
    const { container } = await renderCard();
    await waitFor(() => expect(loadPrivateProfile).toHaveBeenCalledWith(TARGET));
    await waitFor(() => expect(container.textContent).toContain('0999999999'));
    await waitFor(() => expect(container.textContent).not.toContain('0912345678'));
  });

  it('C4b 本人：私密文件 phone 為 null → 顯示 -', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ uid: TARGET }));
    vi.mocked(loadPrivateProfile).mockResolvedValue({ phone: null });
    const { container } = await renderCard();
    await waitFor(() => expect(loadPrivateProfile).toHaveBeenCalledWith(TARGET));
    await waitFor(() => {
      const row = Array.from(container.querySelectorAll('.pp-row')).find(
        (el) => el.querySelector('span')?.textContent === '聯繫方式',
      );
      expect(row?.textContent?.replace('聯繫方式', '').trim()).toBe('-');
    });
    await waitFor(() => expect(container.textContent).not.toContain('0912345678'));
  });

  it('C4b 本人：私密讀取回 null → 退回根值', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ uid: TARGET }));
    vi.mocked(loadPrivateProfile).mockResolvedValue(null);
    const { container } = await renderCard();
    await waitFor(() => expect(loadPrivateProfile).toHaveBeenCalledWith(TARGET));
    await waitFor(() => {
      const row = Array.from(container.querySelectorAll('.pp-row')).find(
        (el) => el.querySelector('span')?.textContent === '聯繫方式',
      );
      expect(row?.textContent?.replace('聯繫方式', '').trim()).toBe('0912345678');
    });
  });

  it('C4b 管理員看他人：以 _docId 呼叫 loadPrivateProfile，顯示私密值', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ uid: 'admin-uid', role: 'admin' }));
    vi.mocked(loadUserProfile).mockResolvedValue(makeProfile({ _docId: 'real-doc-id' }));
    vi.mocked(loadPrivateProfile).mockResolvedValue({ phone: '0888888888' });
    const { container } = await renderCard();
    await waitFor(() => expect(loadPrivateProfile).toHaveBeenCalledWith('real-doc-id'));
    await waitFor(() => expect(container.textContent).toContain('0888888888'));
  });

  it('C4b 本人但 _docId !== viewer.uid：不呼叫 loadPrivateProfile、顯示根值', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ uid: TARGET }));
    vi.mocked(loadUserProfile).mockResolvedValue(
      makeProfile({ uid: TARGET, _docId: 'old-doc-id' }),
    );
    const { container } = await renderCard();
    await new Promise((r) => setTimeout(r, 10));
    expect(loadPrivateProfile).not.toHaveBeenCalled();
    expect(container.textContent).toContain('0912345678');
  });

  it('C4b 切換目標使用者：前一位私密電話不殘留', async () => {
    const uidA = `U${'1'.repeat(32)}`;
    const uidB = `U${'2'.repeat(32)}`;
    vi.mocked(useViewer).mockReturnValue(makeViewer({ uid: uidA }));
    vi.mocked(loadUserProfile).mockImplementation(async (uid: string) =>
      makeProfile({ uid, _docId: uid, name: uid, displayName: uid }),
    );
    vi.mocked(loadPrivateProfile).mockImplementation(async (uid: string) =>
      uid === uidA ? { phone: '0111111111' } : null,
    );
    const { container, rerender } = render(<LegacyUserCard uid={uidA} />);
    await waitFor(() => expect(container.textContent).toContain('0111111111'));
    rerender(<LegacyUserCard uid={uidB} />);
    await waitFor(() => expect(container.textContent).not.toContain('0111111111'));
  });

  it('他人、非管理者：沒有明細列與明細面板，也不呼叫明細查詢；三格統計照舊', async () => {
    const { container } = await renderCard();
    await waitFor(() => expect(container.querySelector('#uc-stat-total')?.textContent).toBe('5'));
    expect(container.querySelector('#uc-record-stats')).toBeTruthy();
    expect(container.querySelector('#uc-records-toggle')).toBeNull();
    expect(container.querySelector('#uc-records-panel')).toBeNull();
    expect(loadUserStats).not.toHaveBeenCalled();
    expect(loadUserAttendanceSummary).toHaveBeenCalledTimes(1);
  });

  it('本人：有明細列；三格統計照舊', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ uid: TARGET }));
    const { container } = await renderCard();
    await waitFor(() => expect(container.querySelector('#uc-stat-total')?.textContent).toBe('5'));
    expect(container.querySelector('#uc-record-stats')).toBeTruthy();
    expect(toggleOf(container)).toBeTruthy();
    expect(container.querySelector('#uc-records-panel')).toBeTruthy();
  });

  it.each(['coach', 'captain', 'venue_owner'])('%s 看他人（等級低於管理者）：沒有明細列，也不呼叫明細查詢', async (role) => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ role }));
    const { container } = await renderCard();
    await waitFor(() => expect(container.querySelector('#uc-stat-total')?.textContent).toBe('5'));
    expect(container.querySelector('#uc-records-toggle')).toBeNull();
    expect(container.querySelector('#uc-records-panel')).toBeNull();
    expect(loadUserStats).not.toHaveBeenCalled();
  });

  it('未登入看他人：沒有明細列，也不呼叫明細查詢', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ uid: null as unknown as string }));
    const { container } = await renderCard();
    await waitFor(() => expect(container.querySelector('.pp-hd')).toBeTruthy());
    expect(container.querySelector('#uc-records-toggle')).toBeNull();
    expect(loadUserStats).not.toHaveBeenCalled();
  });

  it('網址不是本人、但讀到的文件是本人：有明細列', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ uid: TARGET }));
    const { container } = await renderCard('alias-public-id');
    await waitFor(() => expect(container.querySelector('#uc-stat-total')?.textContent).toBe('5'));
    expect(toggleOf(container)).toBeTruthy();
  });

  it.each([
    ['本人', { uid: TARGET }],
    ['super_admin 看他人', { role: 'super_admin' }],
    ['admin 看他人', { role: 'admin' }],
  ] as const)('%s：有明細列，點開後呼叫明細查詢 1 次', async (_label, overrides) => {
    vi.mocked(useViewer).mockReturnValue(makeViewer(overrides as Partial<ViewerView>));
    const { container } = await renderCard();
    await waitFor(() => expect(container.querySelector('#uc-stat-total')?.textContent).toBe('5'));
    const toggle = toggleOf(container);
    expect(toggle).toBeTruthy();
    fireEvent.click(toggle as Element);
    await waitFor(() => expect(loadUserStats).toHaveBeenCalledTimes(1));
  });

  it('管理者看他人：有明細列；三格統計照舊', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ role: 'admin' }));
    const { container } = await renderCard();
    await waitFor(() => expect(container.querySelector('#uc-stat-total')?.textContent).toBe('5'));
    expect(container.querySelector('#uc-record-stats')).toBeTruthy();
    expect(toggleOf(container)).toBeTruthy();
    expect(container.querySelector('#uc-records-panel')).toBeTruthy();
  });

  it('公開頁星星 CSS 照規格，只在有資料時定位', () => {
    const css = readFileSync(
      resolve(process.cwd(), 'src/features/profile/components/legacy/public-profile.css'),
      'utf8',
    );
    expect(css).toContain('.pp-card .pp-hd.pp-has-pop { position: relative; }');
    expect(css).toContain(
      '.pp-card .pp-hd.pp-has-pop .pp-pop { position: absolute; left: 50%; top: calc(1rem + 88px - 9px); transform: translateX(-50%); z-index: 5; display: inline-flex; pointer-events: none; --pop-star-size: 17px; }',
    );
  });

  it('登入後不重整就變會員：公開個人頁按私訊直接開，不再要求登入', async () => {
    vi.mocked(useViewer).mockReturnValue(makeViewer({ uid: null as unknown as string }));
    const view = render(<LegacyUserCard uid={TARGET} />);
    await waitFor(() => expect(view.container.querySelector('.pp-hd')).toBeTruthy());
    vi.mocked(useViewer).mockReturnValue(makeViewer());
    view.rerender(<LegacyUserCard uid={TARGET} />);
    vi.mocked(emit).mockClear();
    await waitFor(() => expect(view.container.querySelector('[data-action="follow"]')?.className).not.toContain('ff-wait'));
    fireEvent.click(view.container.querySelector('[data-action="friend"]') as Element);
    await waitFor(() => expect(friendsMock.run).toHaveBeenCalled());
    expect(emit).not.toHaveBeenCalledWith('auth:login-request', expect.anything());
  });
});
