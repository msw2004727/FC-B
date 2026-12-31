// C8a-2 檢舉處理頁：權限（對齊 Functions listReports／resolveReport）、列表各狀態、詳情、站內信直接打開。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  viewer: null as unknown,
  lastUid: null as string | null,
  params: {} as Record<string, string>,
  route: vi.fn(),
  callFn: vi.fn(),
}));
vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => state.lastUid }));
vi.mock('@/core/back-guard', () => ({ useGoBack: () => vi.fn() }));
vi.mock('@/ui/Toast', () => ({ toast: { show: vi.fn() } }));
vi.mock('preact-iso', () => ({
  useRoute: () => ({ params: state.params, path: '/admin/reports', query: {} }),
  useLocation: () => ({ route: state.route, path: '/admin/reports', url: '/admin/reports', query: {} }),
}));
vi.mock('@/data/callables', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/data/callables')>()),
  callFn: state.callFn,
}));
vi.mock('@/features/profile/data/viewer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/profile/data/viewer')>();
  return { createMinimalViewer: actual.createMinimalViewer, useViewer: () => state.viewer };
});

import type { ReportTargetRow } from '@/data/contract/callables';
import { CallableError } from '@/data/callables';
import { toast } from '@/ui/Toast';
import { createPermissionChecker } from '@/features/profile/data/permissions';
import type { ViewerView } from '@/features/profile/data/viewer';
import { takeMember } from '@/core/member-handoff';
import AdminReportsPage from './AdminReportsPage';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const ID_USER = '1'.repeat(40);
const ID_COMMENT = '2'.repeat(40);
const ID_EVENT = '3'.repeat(40);
const ID_DONE = '4'.repeat(40);
const CURSOR = 'f'.repeat(40);

function viewer(role: string, codes: readonly string[] = []): ViewerView {
  return {
    uid: `U-${role}`,
    displayName: role,
    pictureUrl: null,
    role,
    roleLevel: 0,
    teamIds: new Set<string>(),
    capabilities: [],
    hasPermission: createPermissionChecker({ role, rolePermissions: { [role]: codes } }),
  } as ViewerView;
}

function row(id: string, patch: Partial<ReportTargetRow> = {}, display: Partial<ReportTargetRow['display']> = {}): ReportTargetRow {
  return {
    reportTargetId: id,
    targetType: 'user',
    ids: { uid: 'u-target' },
    reportedUid: 'u-target',
    status: 'open',
    count: 3,
    cycle: 1,
    lastReason: 'harassment',
    firstReportAtMs: NOW - DAY,
    lastReportAtMs: NOW - 1000,
    outcome: null,
    resolvedAtMs: null,
    note: null,
    display: { reportedName: '被檢舉者', reportedAvatar: null, title: null, excerpt: null, contentDeleted: false, cancelled: false, ...display },
    targetGone: false,
    ...patch,
  } as ReportTargetRow;
}

const OPEN_ROWS = [
  row(ID_USER, { firstReportAtMs: NOW - 4 * DAY }),
  row(ID_COMMENT, { targetType: 'comment', ids: { eventId: 'ev-1', commentId: 'c-1' }, count: 1, lastReason: 'spam' }, { excerpt: '留言內容' }),
  row(ID_EVENT, { targetType: 'event', ids: { eventId: 'ev-2' }, reportedUid: 'u-host', count: 2, lastReason: 'fake' }, { title: '週末友誼賽', reportedName: '主辦人' }),
];
const DONE_ROWS = [row(ID_DONE, { status: 'resolved', outcome: 'warned', resolvedAtMs: NOW - 2 * DAY, note: '已提醒' })];

const ENTRIES = {
  currentCycle: 2,
  items: [
    { reason: 'harassment', detail: '說明一', source: 'pm', cycle: 2, createdAtMs: NOW - 1000 },
    { reason: 'spam', detail: null, source: 'profile', cycle: 2, createdAtMs: NOW - 2000 },
    { reason: 'harassment', detail: '舊的', source: 'pm', cycle: 1, createdAtMs: NOW - 9 * DAY },
  ],
  nextCursor: null,
};

type Handler = (name: string, data: Record<string, unknown>) => unknown;
function serve(handler: Handler): void {
  state.callFn.mockImplementation(async (name: string, data: Record<string, unknown>) => handler(name, data));
}
function defaultHandler(name: string, data: Record<string, unknown>): unknown {
  if (name !== 'listReports') throw new Error('unexpected');
  if (data['mode'] === 'reports') return ENTRIES;
  return data['status'] === 'open' ? { items: OPEN_ROWS, nextCursor: null } : { items: DONE_ROWS, nextCursor: null };
}

async function openAs(v: ViewerView, id?: string): Promise<void> {
  state.viewer = v;
  state.params = id ? { id } : {};
  render(<AdminReportsPage />);
  await waitFor(() => expect(document.querySelector('.reg-loading, .page-spinner')).toBeNull());
}

beforeEach(() => {
  vi.clearAllMocks();
  state.lastUid = null;
  serve(defaultHandler);
});
afterEach(() => cleanup());

describe('權限（Functions：super_admin 或 hasPermission，碼不在任何預設／個別授權清單）', () => {
  it.each(['user', 'coach', 'admin'])('%s 沒有 admin.reports.entry：權限不足、不呼叫', async (role) => {
    await openAs(viewer(role));
    expect(screen.getByText('權限不足')).toBeTruthy();
    expect(state.callFn).not.toHaveBeenCalled();
  });

  it('只有 admin.reports.resolve 沒有 entry：仍不得進（listReports 會拒）', async () => {
    await openAs(viewer('admin', ['admin.reports.resolve']));
    expect(screen.getByText('權限不足')).toBeTruthy();
    expect(state.callFn).not.toHaveBeenCalled();
  });

  it('審查帳號（role reviewer、無權限碼）：權限不足、不呼叫', async () => {
    await openAs(viewer('reviewer'));
    expect(screen.getByText('權限不足')).toBeTruthy();
    expect(state.callFn).not.toHaveBeenCalled();
  });

  it('super_admin 不需權限碼即可進，有「處理」卡', async () => {
    await openAs(viewer('super_admin'), ID_USER);
    await screen.findByText('標記結果');
    expect(screen.getByText('處理')).toBeTruthy();
  });

  it('只有 entry 沒有 resolve：詳情唯讀，沒有「處理」卡與標記結果', async () => {
    await openAs(viewer('admin', ['admin.reports.entry']), ID_USER);
    await screen.findByText('說明一');
    expect(screen.queryByText('標記結果')).toBeNull();
    expect(screen.queryByText('處理')).toBeNull();
  });
});

describe('列表', () => {
  it('待處理：照伺服器順序、人數、逾 3 天、留言摘錄、活動名稱；不顯示檢舉人', async () => {
    await openAs(viewer('admin', ['admin.reports.entry']));
    const rows = [...document.querySelectorAll('[data-report-row]')].map((el) => el.getAttribute('data-report-row'));
    expect(rows).toEqual([ID_USER, ID_COMMENT, ID_EVENT]);
    expect(screen.getAllByText('逾 3 天')).toHaveLength(1);
    expect(screen.getByText('3 人')).toBeTruthy();
    expect(screen.getByText('「留言內容」')).toBeTruthy();
    expect(screen.getByText('週末友誼賽')).toBeTruthy();
    expect(state.callFn).toHaveBeenCalledWith('listReports', { mode: 'targets', status: 'open', limit: 20 });
  });

  it.each(['comment', 'reply'] as const)('%s 已刪除且摘錄是空字串：不顯示空引號，仍顯示「內容已移除」', async (targetType) => {
    const removed = row(ID_COMMENT, { targetType, ids: { eventId: 'ev-1', commentId: 'c-1' } }, { excerpt: '', contentDeleted: true });
    serve(() => ({ items: [removed], nextCursor: null }));
    await openAs(viewer('super_admin'));
    expect(screen.getByText('內容已移除')).toBeTruthy();
    expect(document.querySelector('.ar-content')).toBeNull();
    expect(document.body.textContent).not.toContain('「」');
  });

  it('已處理頁籤：處理結果與處理時間', async () => {
    await openAs(viewer('super_admin'));
    fireEvent.click(screen.getByRole('tab', { name: '已處理' }));
    await screen.findByText('已警告');
    expect(screen.getByText('3 人檢舉')).toBeTruthy();
  });

  it('兩種空狀態', async () => {
    serve(() => ({ items: [], nextCursor: null }));
    await openAs(viewer('super_admin'));
    expect(screen.getByText('目前沒有待處理的檢舉')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '已處理' }));
    await screen.findByText('還沒有已處理的檢舉');
  });

  it('載入失敗可重試', async () => {
    let fail = true;
    serve((name, data) => {
      if (fail) throw new Error('x');
      return defaultHandler(name, data);
    });
    await openAs(viewer('super_admin'));
    expect(screen.getByText('載入失敗')).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByText('重試'));
    await waitFor(() => expect(document.querySelectorAll('[data-report-row]')).toHaveLength(3));
  });

  it('載入更多沿 nextCursor 接在後面', async () => {
    serve((_n, data) => (data['cursor']
      ? { items: [row(ID_DONE)], nextCursor: null }
      : { items: OPEN_ROWS, nextCursor: CURSOR }));
    await openAs(viewer('super_admin'));
    fireEvent.click(screen.getByText('載入更多'));
    await waitFor(() => expect(document.querySelectorAll('[data-report-row]')).toHaveLength(4));
    expect(state.callFn).toHaveBeenLastCalledWith('listReports', { mode: 'targets', status: 'open', limit: 20, cursor: CURSOR });
    expect(screen.queryByText('載入更多')).toBeNull();
  });

  it('點一列開詳情路由', async () => {
    await openAs(viewer('super_admin'));
    fireEvent.click(document.querySelector(`[data-report-row="${ID_COMMENT}"]`)!);
    expect(state.route).toHaveBeenCalledWith(`/admin/reports/${ID_COMMENT}`);
  });
});

describe('詳情', () => {
  it('使用者：只列本輪各筆、來源統計、第 N 輪、處理按鈕連到既有功能', async () => {
    await openAs(viewer('super_admin'), ID_USER);
    await screen.findByText('說明一');
    expect(screen.queryByText('舊的')).toBeNull();
    expect(screen.getByText('私訊 1・名片 1')).toBeTruthy();
    expect(screen.getByText('檢舉 3 筆')).toBeTruthy();
    fireEvent.click(screen.getByText('查看名片'));
    expect(state.route).toHaveBeenCalledWith('/profile/u-target');
    fireEvent.click(screen.getByText('前往停權'));
    // 帶人模組用到才載入，前往會晚一拍。
    await waitFor(() => expect(state.route).toHaveBeenCalledWith('/admin/users'));
    // 帶人只放記憶體，網址不帶代號。
    expect(takeMember('U-super_admin', 'restrict')).toBe('u-target');
    fireEvent.click(screen.getByText('前往站內信'));
    await waitFor(() => expect(state.route).toHaveBeenCalledWith('/admin/messages'));
    expect(takeMember('U-super_admin', 'message')).toBe('u-target');
    // 都只是跳頁：一般樣式，沒有紅色按鈕。
    expect([...document.querySelectorAll('.ar-tools button')].every((b) => b.className === 'outline-btn ar-btn')).toBe(true);
    expect(state.callFn).toHaveBeenCalledWith('listReports', { mode: 'reports', reportTargetId: ID_USER, limit: 50 });
  });

  it('留言：摘錄、前往留言到活動頁（沒有刪除按鈕）；沒有來源統計', async () => {
    await openAs(viewer('super_admin'), ID_COMMENT);
    await screen.findByText('說明一');
    expect(screen.getByText('「留言內容」')).toBeTruthy();
    expect(screen.queryByText('私訊 1・名片 1')).toBeNull();
    expect(screen.queryByText(/刪除/)).toBeNull();
    fireEvent.click(screen.getByText('前往留言'));
    expect(state.route).toHaveBeenCalledWith('/events/ev-1');
  });

  it('活動：前往活動，沒有停權；已刪除的對象不出前往', async () => {
    await openAs(viewer('super_admin'), ID_EVENT);
    await screen.findByText('前往活動');
    expect(screen.queryByText('前往停權')).toBeNull();
    cleanup();
    serve((name, data) => (data['mode'] === 'targets'
      ? { items: [row(ID_EVENT, { targetType: 'event', ids: { eventId: 'ev-2' }, targetGone: true })], nextCursor: null }
      : defaultHandler(name, data)));
    await openAs(viewer('super_admin'), ID_EVENT);
    await screen.findByText('已刪除');
    expect(screen.queryByText('前往活動')).toBeNull();
  });

  it('沒有停權、發信權限的 admin 只看到前往', async () => {
    await openAs(viewer('admin', ['admin.reports.entry', 'admin.reports.resolve']), ID_USER);
    await screen.findByText('查看名片');
    expect(screen.queryByText('前往停權')).toBeNull();
    expect(screen.queryByText('前往站內信')).toBeNull();
  });

  it('已處理：唯讀結果卡（結果、備註），沒有標記結果', async () => {
    await openAs(viewer('super_admin'), ID_DONE);
    await screen.findByText('處理結果');
    expect(screen.getByText('已警告')).toBeTruthy();
    expect(screen.getByText('已提醒')).toBeTruthy();
    expect(screen.queryByText('標記結果')).toBeNull();
  });

  it('站內信直接打開：找不到時顯示找不到與回列表', async () => {
    await openAs(viewer('super_admin'), '9'.repeat(40));
    await screen.findByText('找不到這筆檢舉');
    fireEvent.click(screen.getByText('回列表'));
    expect(state.route).toHaveBeenCalledWith('/admin/reports');
  });

  it('id 格式不對不呼叫伺服器', async () => {
    await openAs(viewer('super_admin'), 'not-an-id');
    expect(screen.getByText('找不到這筆檢舉')).toBeTruthy();
    expect(state.callFn).not.toHaveBeenCalled();
  });

  it('標記結果：送 resolveReport，成功後改顯示唯讀結果卡', async () => {
    serve((name, data) => (name === 'resolveReport' ? { ok: true } : defaultHandler(name, data)));
    await openAs(viewer('admin', ['admin.reports.entry', 'admin.reports.resolve']), ID_USER);
    fireEvent.click(await screen.findByText('標記結果'));
    fireEvent.click(screen.getByLabelText('不成立'));
    fireEvent.click(document.querySelector('[data-act="confirm"]')!);
    await screen.findByText('處理結果');
    expect(state.callFn).toHaveBeenCalledWith('resolveReport', { reportTargetId: ID_USER, outcome: 'dismissed' });
    expect(screen.getByText('不成立')).toBeTruthy();
    expect(screen.queryByText('標記結果')).toBeNull();
  });

  it('各筆讀取失敗可重試', async () => {
    let fail = true;
    serve((name, data) => {
      if (data['mode'] === 'reports' && fail) throw new Error('x');
      return defaultHandler(name, data);
    });
    await openAs(viewer('super_admin'), ID_USER);
    await screen.findByText('載入失敗');
    fail = false;
    fireEvent.click(screen.getByText('重試'));
    await screen.findByText('說明一');
  });
});

describe('重設暱稱與頭像', () => {
  const RESETTABLE = row(ID_USER, { canResetProfile: true }, { reportedAvatar: 'https://img.test/a.webp' });
  const openBtn = (): HTMLButtonElement | null => document.querySelector('[data-act="reset-profile"]');
  const confirmBtn = (): HTMLButtonElement => document.querySelector('[data-act="reset-confirm"]')!;
  const resetCalls = (): unknown[][] => state.callFn.mock.calls.filter(([name]) => name === 'resetReportedProfile');
  /** target 是列表裡的那一筆；reset 是重設的回應。 */
  function serveReset(target: ReportTargetRow, reset: () => unknown = () => ({ ok: true, filesDeleted: true })): void {
    serve((name, data) => {
      if (name === 'resetReportedProfile') return reset();
      if (data['mode'] === 'targets') return { items: data['status'] === target.status ? [target] : [], nextCursor: null };
      return defaultHandler(name, data);
    });
  }
  const fail = (code: string) => (): never => {
    throw new CallableError('functions/failed-precondition', code, { code });
  };
  async function openDialog(): Promise<void> {
    await openAs(viewer('super_admin'), ID_USER);
    await screen.findByText('說明一');
    fireEvent.click(openBtn()!);
    await screen.findByRole('dialog');
  }

  it('可處理、待處理的使用者且伺服器標可重設：外框按鈕', async () => {
    serveReset(RESETTABLE);
    await openAs(viewer('admin', ['admin.reports.entry', 'admin.reports.resolve']), ID_USER);
    await screen.findByText('說明一');
    expect(openBtn()?.textContent).toBe('重設暱稱與頭像');
    expect(openBtn()?.className).toBe('outline-btn ar-btn');
  });

  it.each([
    ['沒有欄位（舊後端、其他會員）', row(ID_USER)],
    ['欄位為 false', row(ID_USER, { canResetProfile: false })],
    ['留言', row(ID_USER, { canResetProfile: true, targetType: 'comment', ids: { eventId: 'ev-1', commentId: 'c-1' } })],
    ['已處理', row(ID_USER, { canResetProfile: true, status: 'resolved', outcome: 'warned' })],
  ])('不顯示：%s', async (_name, target) => {
    serveReset(target);
    await openAs(viewer('super_admin'), ID_USER);
    await screen.findByText('說明一');
    expect(openBtn()).toBeNull();
  });

  it('只有查看權限：不顯示', async () => {
    serveReset(RESETTABLE);
    await openAs(viewer('admin', ['admin.reports.entry']), ID_USER);
    await screen.findByText('說明一');
    expect(openBtn()).toBeNull();
  });

  it('按下只開確認視窗、不送出；取消就關閉', async () => {
    serveReset(RESETTABLE);
    await openDialog();
    expect(resetCalls()).toEqual([]);
    expect(document.getElementById('ar-reset-body')?.textContent)
      .toBe('暱稱會改成「新會員」，頭像會清除並刪除圖片，無法復原。需要留存請先截圖。');
    expect(confirmBtn().className).toBe('danger-btn ar-btn');
    fireEvent.click(screen.getByText('取消'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(resetCalls()).toEqual([]);
  });

  it('送出中：兩顆停用、轉圈、不能關、連按只送一次', async () => {
    let finish: (value: unknown) => void = () => undefined;
    serveReset(RESETTABLE, () => new Promise((resolve) => { finish = resolve; }));
    await openDialog();
    fireEvent.click(confirmBtn());
    fireEvent.click(confirmBtn());
    await waitFor(() => expect(document.querySelector('.action-ring-spin .is-collapsed .signup-ring-arc')).not.toBeNull());
    expect(confirmBtn().disabled).toBe(true);
    expect((screen.getByText('取消') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeNull();
    expect(resetCalls()).toEqual([['resetReportedProfile', { reportTargetId: ID_USER }]]);
    finish({ ok: true, filesDeleted: true });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('成功：顯示名與頭像更新、提示；仍為待處理，不結案，可再按', async () => {
    serveReset(RESETTABLE);
    await openDialog();
    expect(document.querySelector('.ar-person img')).not.toBeNull();
    fireEvent.click(confirmBtn());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.querySelector('.ar-person-name')?.textContent).toBe('新會員');
    expect(document.querySelector('.ar-person img')).toBeNull();
    expect(toast.show).toHaveBeenCalledWith({ message: '已重設', tone: 'success' });
    expect(screen.getByText('標記結果')).toBeTruthy();
    expect(screen.queryByText('處理結果')).toBeNull();
    expect(state.callFn.mock.calls.some(([name]) => name === 'resolveReport')).toBe(false);
    expect(openBtn()).not.toBeNull();
  });

  it('從列表打開再重設：回列表也是新顯示名', async () => {
    serveReset(RESETTABLE);
    state.viewer = viewer('super_admin');
    state.params = {};
    const { rerender } = render(<AdminReportsPage />);
    await screen.findByText('被檢舉者');
    state.params = { id: ID_USER };
    rerender(<AdminReportsPage />);
    await screen.findByText('說明一');
    fireEvent.click(openBtn()!);
    fireEvent.click(confirmBtn());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    state.params = {};
    rerender(<AdminReportsPage />);
    expect(document.querySelector(`[data-report-row="${ID_USER}"]`)?.textContent).toContain('新會員');
  });

  it('圖片沒刪完：提示再按一次', async () => {
    serveReset(RESETTABLE, () => ({ ok: true, filesDeleted: false }));
    await openDialog();
    fireEvent.click(confirmBtn());
    await waitFor(() => expect(toast.show).toHaveBeenCalledWith({ message: '已重設，圖片未刪完，請再按一次', tone: 'warning' }));
    expect(openBtn()).not.toBeNull();
  });

  it.each([
    ['RESET_NOT_ALLOWED', '不能重設這位會員'],
    ['RESET_FAILED', '重設失敗，請稍後再試'],
  ])('%s：視窗內提示，資料不變，可再送', async (code, text) => {
    serveReset(RESETTABLE, fail(code));
    await openDialog();
    fireEvent.click(confirmBtn());
    expect((await screen.findByRole('alert')).textContent).toBe(text);
    expect(document.querySelector('.ar-person-name')?.textContent).toBe('被檢舉者');
    expect(toast.show).not.toHaveBeenCalled();
    await waitFor(() => expect(confirmBtn().disabled).toBe(false));
  });

  it('已被別人處理：提示、關閉、改為已處理，回列表會重讀', async () => {
    serveReset(RESETTABLE, fail('REPORT_ALREADY_RESOLVED'));
    state.viewer = viewer('super_admin');
    state.params = {};
    const { rerender } = render(<AdminReportsPage />);
    await screen.findByText('被檢舉者');
    state.params = { id: ID_USER };
    rerender(<AdminReportsPage />);
    await screen.findByText('說明一');
    fireEvent.click(openBtn()!);
    fireEvent.click(confirmBtn());
    await screen.findByText('其他管理員已處理');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(toast.show).toHaveBeenCalledWith({ message: '這筆已處理', tone: 'error' });
    const reads = (): number => state.callFn.mock.calls.filter(([, d]) => d.mode === 'targets' && d.status === 'open').length;
    const before = reads();
    state.params = {};
    rerender(<AdminReportsPage />);
    await waitFor(() => expect(reads()).toBe(before + 1));
  });
});
