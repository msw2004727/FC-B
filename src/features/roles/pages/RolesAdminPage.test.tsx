import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetChunkReloadGuardForTest, installChunkReloadGuard } from '@/core/chunk-reload';
import { _resetRefreshReloadForTest, _setRefreshReloadForTest } from '@/core/refresh-reload';
import { _resetReloadSafetyForTest } from '@/core/reload-safety';
import { CallableError } from '@/data/callables';
import { getToasts, toast } from '@/ui/Toast';
import { EDITABLE_ROLES, viewRoleDoc, type GrantView, type RoleDocs, type RoleView } from '../data/perm-model';
import { forgetDrafts } from '../components/use-perm';
import RolesAdminPage from './RolesAdminPage';

const NOW = Date.parse('2026-12-26T12:00:00+08:00');
const mocks = vi.hoisted(() => ({
  viewer: { uid: null as string | null, role: null as string | null }, ready: true, lastUid: undefined as string | null | undefined,
  loadRoles: vi.fn(), saveRoles: vi.fn(), loadGrants: vi.fn(), saveGrant: vi.fn(), loadRoleCounts: vi.fn(), loadLog: vi.fn(), countCustomRoles: vi.fn(), goBack: vi.fn(),
  layers: new Set<symbol>(),
}));
vi.mock('@/features/profile/data/viewer', () => ({ useViewer: () => mocks.viewer }));
vi.mock('@/features/admin-users/data/viewer-ready', () => ({ isViewerPermissionsLoaded: () => mocks.ready }));
vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => mocks.lastUid }));
vi.mock('@/core/back-guard', () => ({ useGoBack: () => mocks.goBack }));
vi.mock('@/core/overlay-back', async original => {
  const real = await original<typeof import('@/core/overlay-back')>();
  return { ...real, pushOverlay: (onBack: () => boolean) => {
    const layer = Symbol('layer');
    mocks.layers.add(layer);
    const release = real.pushOverlay(onBack);
    return () => { mocks.layers.delete(layer); release(); };
  } };
});
vi.mock('../components/use-grant-users', () => ({ useGrantUsers: () => ({ users: [], busy: false, failed: false, hasMore: false, more: vi.fn(), retry: vi.fn() }) }));
vi.mock('../data/perm-api', async original => ({
  ...await original<object>(), loadRoles: mocks.loadRoles, saveRoles: mocks.saveRoles, loadGrants: mocks.loadGrants, saveGrant: mocks.saveGrant,
  loadRoleCounts: mocks.loadRoleCounts, loadLog: mocks.loadLog, countCustomRoles: mocks.countCustomRoles, loadUserName: async () => '站長', serverNow: () => NOW,
}));

const docs = (coach: string[]): RoleDocs => Object.fromEntries(EDITABLE_ROLES.map(role =>
  [role, viewRoleDoc(role, role === 'user' ? { capabilities: [] } : { permissions: coach, defaultPermissions: coach })]));
const stale = () => Object.assign(Object.create(CallableError.prototype) as object, { code: 'functions/failed-precondition', message: 'STALE', details: { reason: 'STALE' } });
const button = (name: string) => screen.getByRole('button', { name });
// fireEvent.change 在載入 preact/compat 時會改送 input，選單收不到，所以送原生事件。
const pickFirst = (role: string) => {
  const select = screen.getByLabelText('第一個層級') as HTMLSelectElement;
  select.value = role;
  fireEvent(select, new Event('change', { bubbles: true }));
};
const toggle = (name: string) => fireEvent.click(screen.getByRole('switch', { name }));
const dialog = () => screen.getByRole('dialog');
const inDialog = (name: string) => within(dialog()).getByRole('button', { name }) as HTMLButtonElement;
const openCoach = async () => { fireEvent.click(await screen.findByRole('button', { name: /教練/ })); };
const grant: GrantView = {
  uid: 'm1', name: '小明', role: 'user', deleting: false, codes: ['admin.dashboard.entry', 'event.edit_all'], enabled: true,
  expiry: { 'admin.dashboard.entry': NOW - 60_000 },
};

beforeEach(() => {
  vi.resetAllMocks();
  forgetDrafts();
  toast.clear();
  mocks.countCustomRoles.mockResolvedValue(0);
  Object.assign(mocks, { viewer: { uid: 'admin', role: 'super_admin' }, ready: true, lastUid: undefined });
  mocks.loadRoles.mockResolvedValue({ docs: docs(['event.scan']), strangers: [] });
  mocks.loadRoleCounts.mockResolvedValue({ user: 100, coach: 12 });
  mocks.loadGrants.mockResolvedValue({ items: [grant], more: false, catalog: [] });
  mocks.loadLog.mockResolvedValue({ entries: [], next: null });
  mocks.saveRoles.mockImplementation(async (input: { changes: { role: string; before: RoleView; enable?: string[]; disable?: string[] }[] }) =>
    Object.fromEntries(input.changes.map(c => [c.role, { ...c.before, codes: [...(c.before.codes ?? []).filter(x => !c.disable?.includes(x)), ...(c.enable ?? [])] }])));
  mocks.saveGrant.mockResolvedValue(null);
});
afterEach(cleanup);

describe('誰可以進入', () => {
  it('登入狀態還沒確定、權限還沒讀完都只顯示載入，不讀資料也不說沒權限', () => {
    mocks.viewer = { uid: null, role: null };
    const { rerender } = render(<RolesAdminPage />);
    expect(screen.queryByRole('alert')).toBeNull();
    Object.assign(mocks, { viewer: { uid: 'admin', role: null }, ready: false });
    rerender(<RolesAdminPage />);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mocks.loadRoles).not.toHaveBeenCalled();
    Object.assign(mocks, { viewer: { uid: 'admin', role: 'super_admin' }, ready: true });
    rerender(<RolesAdminPage />);
    expect(mocks.loadRoles).toHaveBeenCalledTimes(1);
  });
  it.each(['user', 'coach', 'admin'])('%s 擋下且不讀資料', role => {
    mocks.viewer = { uid: 'x', role };
    render(<RolesAdminPage />);
    expect(screen.getByRole('alert').textContent).toBe('只有總管可以進入');
    expect(mocks.loadRoles).not.toHaveBeenCalled();
  });
  it('確定沒登入時擋下', () => {
    Object.assign(mocks, { viewer: { uid: null, role: null }, lastUid: null });
    render(<RolesAdminPage />);
    expect(screen.getByRole('alert')).toBeTruthy();
  });
  it('讀取失敗可以再試；人數讀不到不擋頁面', async () => {
    mocks.loadRoles.mockRejectedValueOnce(new Error('x'));
    mocks.loadRoleCounts.mockRejectedValue(new Error('x'));
    render(<RolesAdminPage />);
    fireEvent.click(await screen.findByRole('button', { name: '再試一次' }));
    await openCoach();
    toggle('手動改簽到');
    fireEvent.click(button('查看並儲存'));
    expect(within(dialog()).getByText('存了馬上生效')).toBeTruthy();
  });
});

describe('層級權限', () => {
  it('高風險沒勾不能存；送出的內容含確認過的項目', async () => {
    render(<RolesAdminPage />);
    await openCoach();
    toggle('編輯所有活動');
    toggle('掃碼簽到');
    fireEvent.click(button('查看並儲存'));
    expect(within(dialog()).getByText('影響 12 人，存了馬上生效')).toBeTruthy();
    expect(inDialog('儲存').disabled).toBe(true);
    fireEvent.click(within(dialog()).getByRole('checkbox', { name: /編輯所有活動/ }));
    fireEvent.click(inDialog('儲存'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const [input] = mocks.saveRoles.mock.calls[0]!;
    expect(input.confirmed).toEqual([{ role: 'coach', code: 'event.edit_all' }]);
    expect(input.changes).toHaveLength(1);
    expect(input.changes[0]).toMatchObject({ role: 'coach', disable: ['event.scan'], before: { codes: ['event.scan'] } });
    expect(input.changes[0].enable).toContain('event.edit_all');
    expect(input.changes[0]).not.toHaveProperty('saveBaseline');
    expect(screen.getByText('沒有變更')).toBeTruthy();
  });
  it('連點只送一次；失敗重試用同一個代號，改了原因就換新代號', async () => {
    mocks.saveRoles.mockRejectedValue(new Error('network'));
    render(<RolesAdminPage />);
    await openCoach();
    toggle('手動改簽到');
    fireEvent.click(button('查看並儲存'));
    const save = inDialog('儲存');
    fireEvent.click(save); fireEvent.click(save);
    await waitFor(() => expect(inDialog('儲存').disabled).toBe(false));
    expect(mocks.saveRoles).toHaveBeenCalledTimes(1);
    fireEvent.click(inDialog('儲存'));
    await waitFor(() => expect(mocks.saveRoles).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(inDialog('儲存').disabled).toBe(false));
    fireEvent.input(within(dialog()).getByLabelText('原因'), { target: { value: '補充' } });
    fireEvent.click(inDialog('儲存'));
    await waitFor(() => expect(mocks.saveRoles).toHaveBeenCalledTimes(3));
    const ids = mocks.saveRoles.mock.calls.map(([input]) => input.requestId);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[1]);
  });
  it('別人先改過：列出雙方變更，合併後送出的是最新內容加我的變更', async () => {
    mocks.saveRoles.mockRejectedValueOnce(stale());
    render(<RolesAdminPage />);
    await openCoach();
    toggle('手動改簽到');
    mocks.loadRoles.mockResolvedValue({ docs: docs(['event.scan', 'admin.dashboard.entry']), strangers: [] });
    fireEvent.click(button('查看並儲存'));
    fireEvent.click(inDialog('儲存'));
    await screen.findByText('剛才有人改過「教練」');
    expect(within(dialog()).getByText('數據儀表板')).toBeTruthy();
    expect(within(dialog()).getByText('手動改簽到')).toBeTruthy();
    fireEvent.click(inDialog('合併後再看'));
    fireEvent.click(inDialog('儲存'));
    await waitFor(() => expect(mocks.saveRoles).toHaveBeenCalledTimes(2));
    expect(mocks.saveRoles.mock.calls[1]![0].changes[0].before.codes).toEqual(['event.scan', 'admin.dashboard.entry']);
  });
  it('撥過去又撥回來的項目，別人改了之後不會被我蓋掉', async () => {
    mocks.saveRoles.mockRejectedValueOnce(stale());
    render(<RolesAdminPage />);
    await openCoach();
    toggle('數據儀表板'); toggle('數據儀表板');
    toggle('手動改簽到');
    mocks.loadRoles.mockResolvedValue({ docs: docs(['event.scan', 'admin.dashboard.entry']), strangers: [] });
    fireEvent.click(button('查看並儲存'));
    fireEvent.click(inDialog('儲存'));
    await screen.findByText('剛才有人改過「教練」');
    fireEvent.click(inDialog('合併後再看'));
    fireEvent.click(inDialog('儲存'));
    await waitFor(() => expect(mocks.saveRoles).toHaveBeenCalledTimes(2));
    expect(mocks.saveRoles.mock.calls[1]![0].changes[0].disable).toEqual([]);
  });
  it('重送時後端不回內容，改用重讀', async () => {
    mocks.saveRoles.mockResolvedValue(null);
    render(<RolesAdminPage />);
    await openCoach();
    toggle('手動改簽到');
    fireEvent.click(button('查看並儲存'));
    fireEvent.click(inDialog('儲存'));
    await waitFor(() => expect(mocks.loadRoles).toHaveBeenCalledTimes(2));
  });
  it('離開再回來草稿還在；換帳號不會看到別人的草稿', async () => {
    const first = render(<RolesAdminPage />);
    await openCoach();
    toggle('數據儀表板');
    first.unmount();
    const second = render(<RolesAdminPage />);
    await openCoach();
    expect(screen.getByText('1 項變更')).toBeTruthy();
    second.unmount();
    mocks.viewer = { uid: 'admin2', role: 'super_admin' };
    render(<RolesAdminPage />);
    await openCoach();
    expect(screen.getByText('沒有變更')).toBeTruthy();
  });
  it('比較：不適用顯示「－」且另列，不算進不同幾項', async () => {
    render(<RolesAdminPage />);
    fireEvent.click(await screen.findByRole('button', { name: '比較' }));
    pickFirst('user');
    const section = (title: RegExp) => within(screen.getByText(title).closest('section')!);
    // 一般用戶沒有「掃碼簽到」這個項目（由專用項目決定），主席有開。
    const single = section(/^一般用戶不適用 1 項$/);
    expect(single.getByText('掃碼簽到')).toBeTruthy();
    expect(single.getByLabelText('一般用戶不適用').textContent).toBe('－');
    expect(single.getByLabelText('主席開')).toBeTruthy();
    expect(screen.queryByLabelText('一般用戶關')).toBeNull();
    expect(screen.getByText('兩邊都適用的項目都相同')).toBeTruthy();
    expect(section(/^一般用戶專用$/).getByText('現場簽到與候補')).toBeTruthy();
  });
  it('比較：兩邊都適用、一開一關的算進不同幾項', async () => {
    mocks.loadRoles.mockResolvedValue({ docs: { ...docs(['event.scan']), captain: viewRoleDoc('captain', { permissions: ['event.scan', 'event.create'] }) }, strangers: [] });
    render(<RolesAdminPage />);
    fireEvent.click(await screen.findByRole('button', { name: '比較' }));
    expect(screen.getByText('不同 1 項')).toBeTruthy();
    expect(screen.queryByText(/不適用/)).toBeNull();
    pickFirst('user');
    expect(screen.getByText('不同 1 項')).toBeTruthy();
    expect(screen.getByLabelText('一般用戶關')).toBeTruthy();
  });
  it('缺權限資料的層級鎖住，只能補上', async () => {
    mocks.loadRoles.mockResolvedValue({ docs: { ...docs(['event.scan']), coach: viewRoleDoc('coach', { defaultPermissions: ['event.scan'] }) }, strangers: [] });
    render(<RolesAdminPage />);
    await openCoach();
    expect((screen.getByRole('switch', { name: '掃碼簽到' }) as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(button('查看並補上'));
    fireEvent.click(inDialog('補上'));
    await waitFor(() => expect(mocks.saveRoles).toHaveBeenCalled());
    expect(mocks.saveRoles.mock.calls[0]![0].changes[0]).toMatchObject({ role: 'coach', createMissing: true, enable: ['event.scan'] });
  });
});

describe('個別授權', () => {
  const openGrant = async () => {
    fireEvent.click(await screen.findByRole('tab', { name: '個別授權' }));
    fireEvent.click(await screen.findByRole('button', { name: '調整' }));
    await screen.findByText('常用組合');
  };
  it('剛到期還沒收回的標「已到期，收回中」', async () => {
    render(<RolesAdminPage />);
    fireEvent.click(await screen.findByRole('tab', { name: '個別授權' }));
    expect(await screen.findByText('已到期，收回中')).toBeTruthy();
    fireEvent.click(button('調整'));
    await screen.findByText('常用組合');
    expect(screen.getByText('已到期，收回中')).toBeTruthy();
  });
  it('只加新項目時只帶期限，不動原本的；勾了才一起改期限', async () => {
    render(<RolesAdminPage />);
    await openGrant();
    fireEvent.click(button('7 天'));
    toggle('使用分析');
    fireEvent.click(button('查看並儲存'));
    fireEvent.click(inDialog('儲存'));
    await waitFor(() => expect(mocks.saveGrant).toHaveBeenCalledTimes(1));
    expect(mocks.saveGrant.mock.calls[0]![0]).toMatchObject({ uid: 'm1', enable: ['admin.usage.entry'], disable: [], days: 7 });
    expect(mocks.saveGrant.mock.calls[0]![0]).not.toHaveProperty('renew');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('checkbox', { name: /也改用這個期限/ }));
    fireEvent.click(button('查看並儲存'));
    fireEvent.click(inDialog('儲存'));
    await waitFor(() => expect(mocks.saveGrant).toHaveBeenCalledTimes(2));
    expect(mocks.saveGrant.mock.calls[1]![0]).toMatchObject({ renew: ['admin.dashboard.entry'], days: null });
  });
  it('恢復時，名單裡原有的高風險也要勾選', async () => {
    mocks.loadGrants.mockResolvedValue({ items: [{ ...grant, enabled: false }], more: false, catalog: [] });
    render(<RolesAdminPage />);
    await openEditor();
    fireEvent.click(button('恢復'));
    expect(inDialog('恢復').disabled).toBe(true);
    fireEvent.click(within(dialog()).getByRole('checkbox', { name: /編輯所有活動/ }));
    fireEvent.click(inDialog('恢復'));
    await waitFor(() => expect(mocks.saveGrant).toHaveBeenCalled());
    expect(mocks.saveGrant.mock.calls[0]![0]).toMatchObject({ setEnabled: true, confirmed: ['event.edit_all'] });
  });
  it('編輯中按左上角返回回到名單，不離開頁面', async () => {
    render(<RolesAdminPage />);
    await openGrant();
    fireEvent.click(button('返回'));
    expect(await screen.findByText('已授權 1 人')).toBeTruthy();
    expect(mocks.goBack).not.toHaveBeenCalled();
  });
});

describe('紀錄', () => {
  it('還原帶上來源紀錄，內容以現在為準重新計算', async () => {
    mocks.loadLog.mockResolvedValue({ next: null, entries: [{
      id: 'h1', kind: 'role', target: 'coach', name: '', actorUid: 'admin', at: NOW, reason: '', data: {
        role: 'coach', enabled: ['event.scan'], disabled: ['event.manual_checkin'], before: viewRoleDoc('coach', { permissions: ['event.manual_checkin'] }),
      },
    }] });
    render(<RolesAdminPage />);
    fireEvent.click(await screen.findByRole('tab', { name: '紀錄' }));
    fireEvent.click(await screen.findByRole('button', { name: '還原教練' }));
    fireEvent.click(inDialog('還原'));
    await waitFor(() => expect(mocks.saveRoles).toHaveBeenCalled());
    expect(mocks.saveRoles.mock.calls[0]![0]).toMatchObject({
      restoredFrom: 'h1', changes: [{ role: 'coach', enable: ['event.manual_checkin'], disable: ['event.scan'] }],
    });
  });
  it('到期收回沒有還原按鈕', async () => {
    mocks.loadLog.mockResolvedValue({ next: null, entries: [{
      id: 'x', kind: 'grant', target: 'm1', name: '小明', actorUid: 'system', at: NOW, reason: '', data: { action: 'expire', previousPermissions: ['event.scan'], permissions: [] },
    }] });
    render(<RolesAdminPage />);
    fireEvent.click(await screen.findByRole('tab', { name: '紀錄' }));
    expect(await screen.findByText('到期收回 掃碼簽到')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /還原/ })).toBeNull();
  });
});

// ── 共用 ──
const g = (patch: Partial<GrantView> = {}): GrantView => ({ ...grant, expiry: {}, ...patch });
const grants = (patch: Partial<GrantView> = {}) => ({ items: [g(patch)], more: false, catalog: [] });
const failure = (code: string, message: string) => Object.assign(new CallableError(`functions/${code}`, message), {});
const lost = () => failure('unavailable', 'unavailable');
const message = () => getToasts()[0]?.message;
const coachDocs = (permissions: string[], base = ['event.scan']): RoleDocs => ({
  ...docs(['event.scan']), coach: viewRoleDoc('coach', { permissions, defaultPermissions: base }),
});
// 打開「手動改簽到」會一起帶上入口。
const SAVED = ['event.scan', 'event.manual_checkin', 'activity.manage.entry'];
const rolesAre = (next: RoleDocs) => mocks.loadRoles.mockResolvedValue({ docs: next, strangers: [] });
const openEditor = async () => {
  fireEvent.click(await screen.findByRole('tab', { name: '個別授權' }));
  fireEvent.click(await screen.findByRole('button', { name: '調整' }));
  await screen.findByRole('button', { name: '查權限' });
};
const openTab = async (name: string) => fireEvent.click(await screen.findByRole('tab', { name }));
const startRoleSave = async () => {
  render(<RolesAdminPage />);
  await openCoach();
  toggle('手動改簽到');
  fireEvent.click(button('查看並儲存'));
};
const openPermRow = async (name: RegExp) => {
  render(<RolesAdminPage />);
  fireEvent.click(await screen.findByRole('button', { name: '依權限' }));
  fireEvent.click(screen.getByRole('button', { name }));
};
const flip = (role: string) => fireEvent.click(within(dialog()).getByRole('switch', { name: role }));
const gone = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
const off = (name: string) => (screen.getByRole('switch', { name }) as HTMLInputElement).disabled;
const reasonBox = () => within(dialog()).getByLabelText('原因') as HTMLInputElement;
const grantLog = (data: Record<string, unknown>) => ({ next: null, entries: [{
  id: 'g1', kind: 'grant', target: 'm1', name: '小明', actorUid: 'admin', at: NOW, reason: '', data: { previousEnabled: true, enabled: true, previousExpiry: {}, ...data },
}] });

describe('F1 存檔結果不明', () => {
  it('重讀後內容相符就當成功，不重送', async () => {
    mocks.saveRoles.mockRejectedValue(lost());
    await startRoleSave();
    rolesAre(coachDocs(SAVED));
    fireEvent.click(inDialog('儲存'));
    await gone();
    await waitFor(() => expect(message()).toBe('已儲存'));
    expect(mocks.saveRoles).toHaveBeenCalledTimes(1);
  });
  it('重讀後內容沒變就說沒有存到，留在視窗', async () => {
    mocks.saveRoles.mockRejectedValue(lost());
    await startRoleSave();
    fireEvent.click(inDialog('儲存'));
    await waitFor(() => expect(message()).toBe('沒有存到，請再按一次'));
    expect(inDialog('儲存').disabled).toBe(false);
  });
  it('重讀也失敗時顯示不確定，按重新確認只重讀', async () => {
    mocks.saveRoles.mockRejectedValue(lost());
    await startRoleSave();
    mocks.loadRoles.mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(inDialog('儲存'));
    expect((await screen.findByRole('alert')).textContent).toContain('不確定有沒有存到');
    expect(reasonBox().disabled).toBe(true);
    expect(inDialog('關閉').disabled).toBe(false);
    rolesAre(coachDocs(SAVED));
    fireEvent.click(inDialog('重新確認'));
    await waitFor(() => expect(message()).toBe('已儲存'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.saveRoles).toHaveBeenCalledTimes(1);
  });
  it('重送成功但重讀失敗：說已儲存，頁面改成讀取失敗可再試', async () => {
    mocks.saveRoles.mockResolvedValue(null);
    await startRoleSave();
    mocks.loadRoles.mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(inDialog('儲存'));
    fireEvent.click(await screen.findByRole('button', { name: '再試一次' }));
    expect(message()).toBe('已儲存，畫面還沒更新');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await screen.findByRole('tab', { name: '層級權限' })).toBeTruthy();
  });
  it('個別授權重送成功但重讀失敗', async () => {
    render(<RolesAdminPage />);
    await openEditor();
    toggle('使用分析');
    fireEvent.click(button('查看並儲存'));
    mocks.loadGrants.mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(inDialog('儲存'));
    fireEvent.click(await screen.findByRole('button', { name: '再試一次' }));
    expect(message()).toBe('已儲存，畫面還沒更新');
    expect(await screen.findByRole('button', { name: '查權限' })).toBeTruthy();
  });
  it('個別授權結果不明、重讀相符就當成功', async () => {
    mocks.loadGrants.mockResolvedValue(grants());
    mocks.saveGrant.mockRejectedValue(lost());
    render(<RolesAdminPage />);
    await openEditor();
    toggle('使用分析');
    fireEvent.click(button('查看並儲存'));
    mocks.loadGrants.mockResolvedValue(grants({ codes: [...grant.codes!, 'admin.usage.entry'] }));
    fireEvent.click(inDialog('儲存'));
    await gone();
    expect(screen.getByText('沒有變更')).toBeTruthy();
    expect(mocks.saveGrant).toHaveBeenCalledTimes(1);
  });
  it.each([['基本款', async (): Promise<string> => {
    render(<RolesAdminPage />);
    rolesAre(coachDocs(['event.scan'], []));
    await openCoach();
    fireEvent.click(button('存成基本款'));
    return '存成基本款';
  }], ['依權限', async (): Promise<string> => {
    await openPermRow(/^手動改簽到/);
    flip('教練');
    return '儲存';
  }]] as const)('%s 的視窗也用同一套確認', async (_, open) => {
    mocks.saveRoles.mockRejectedValue(lost());
    const label = await open();
    mocks.loadRoles.mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(inDialog(label));
    expect((await screen.findByRole('alert')).textContent).toContain('不確定有沒有存到');
    expect(inDialog('重新確認')).toBeTruthy();
  });
});

describe('F3、F7 存好之後', () => {
  it('存檔後上次的檢查結果清掉', async () => {
    render(<RolesAdminPage />);
    await openTab('紀錄');
    await openTab('檢查');
    fireEvent.click(button('開始檢查'));
    await screen.findByRole('button', { name: '重新檢查' });
    await openTab('層級權限');
    await openCoach();
    toggle('手動改簽到');
    fireEvent.click(button('查看並儲存'));
    fireEvent.click(inDialog('儲存'));
    await gone();
    await openTab('檢查');
    expect(screen.getByRole('button', { name: '開始檢查' })).toBeTruthy();
  });
  it('從紀錄存好後，相同的層級草稿一起清掉', async () => {
    const entry = (id: string, before: string[]) => ({ next: null, entries: [{
      id, kind: 'role', target: 'coach', name: '', actorUid: 'admin', at: NOW, reason: '', data: { before: viewRoleDoc('coach', { permissions: before }) },
    }] });
    mocks.loadLog.mockResolvedValue(entry('h1', ['event.scan', 'admin.dashboard.entry']));
    render(<RolesAdminPage />);
    await openCoach();
    toggle('數據儀表板');
    await openTab('紀錄');
    fireEvent.click(await screen.findByRole('button', { name: '還原教練' }));
    mocks.loadLog.mockResolvedValue(entry('h2', ['event.scan']));
    fireEvent.click(inDialog('還原'));
    await gone();
    fireEvent.click(await screen.findByRole('button', { name: '還原教練' }));
    fireEvent.click(inDialog('還原'));
    await gone();
    await openTab('層級權限');
    expect(screen.getByText('沒有變更')).toBeTruthy();
  });
  it('從紀錄存好後，相同的個別授權草稿不再列在未儲存', async () => {
    mocks.loadGrants.mockResolvedValue(grants());
    mocks.loadLog.mockResolvedValue(grantLog({ previousPermissions: [...grant.codes!, 'admin.usage.entry'], permissions: grant.codes }));
    mocks.saveGrant.mockResolvedValue({ codes: [...grant.codes!, 'admin.usage.entry'], enabled: true, expiry: {} });
    render(<RolesAdminPage />);
    await openEditor();
    toggle('使用分析');
    fireEvent.click(button('返回'));
    expect(await screen.findByText('還沒儲存')).toBeTruthy();
    await openTab('紀錄');
    fireEvent.click(await screen.findByRole('button', { name: /^還原小明/ }));
    await screen.findByRole('dialog');
    fireEvent.click(inDialog('還原'));
    await gone();
    await openTab('個別授權');
    await screen.findByText(/已授權/);
    expect(screen.queryByText('還沒儲存')).toBeNull();
  });
});

describe('F2、F11 暫停與恢復', () => {
  it('使用中的狀態卡可以暫停，只送暫停', async () => {
    mocks.loadGrants.mockResolvedValue(grants());
    render(<RolesAdminPage />);
    await openEditor();
    expect(screen.getByText('授權使用中')).toBeTruthy();
    expect(screen.getByText('2 項')).toBeTruthy();
    fireEvent.click(button('暫停'));
    expect(within(dialog()).getByText('項目會留著，之後可以一次恢復')).toBeTruthy();
    fireEvent.click(inDialog('暫停'));
    await waitFor(() => expect(mocks.saveGrant).toHaveBeenCalled());
    expect(mocks.saveGrant.mock.calls[0]![0]).toMatchObject({ setEnabled: false, enable: [], disable: [] });
    expect(mocks.saveGrant.mock.calls[0]![0]).not.toHaveProperty('renew');
  });
  it('暫停中只能關閉：沒有常用組合與全開，沒開的開關停用，關了可撥回', async () => {
    mocks.loadGrants.mockResolvedValue(grants({ enabled: false }));
    render(<RolesAdminPage />);
    await openEditor();
    expect(screen.getByText('授權已暫停')).toBeTruthy();
    expect(screen.queryByText('常用組合')).toBeNull();
    expect(screen.queryByRole('button', { name: /全開$/ })).toBeNull();
    expect(off('使用分析')).toBe(true);
    toggle('數據儀表板');
    expect(screen.getByText('1 項變更')).toBeTruthy();
    toggle('數據儀表板');
    expect(screen.getByText('沒有變更')).toBeTruthy();
  });
  it('恢復時分開列出會與不會恢復的，不會恢復的高風險不用勾', async () => {
    mocks.loadGrants.mockResolvedValue(grants({ enabled: false, expiry: { 'event.edit_all': NOW - 1 } }));
    render(<RolesAdminPage />);
    await openEditor();
    fireEvent.click(button('恢復'));
    expect(within(dialog()).getByText('會恢復 1 項')).toBeTruthy();
    expect(within(dialog()).getByText('不會恢復 1 項')).toBeTruthy();
    expect(within(dialog()).queryByRole('checkbox')).toBeNull();
    fireEvent.click(inDialog('恢復'));
    await waitFor(() => expect(mocks.saveGrant).toHaveBeenCalled());
    expect(mocks.saveGrant.mock.calls[0]![0]).toMatchObject({ setEnabled: true, confirmed: [] });
  });
  it('名單用「已暫停」', async () => {
    mocks.loadGrants.mockResolvedValue(grants({ enabled: false }));
    render(<RolesAdminPage />);
    await openTab('個別授權');
    expect(await screen.findByText('已暫停')).toBeTruthy();
  });
});

describe('F4 個別授權衝突', () => {
  const change = async (name: string, latest: Partial<GrantView>) => {
    mocks.loadGrants.mockResolvedValue(grants());
    mocks.saveGrant.mockRejectedValueOnce(stale());
    render(<RolesAdminPage />);
    await openEditor();
    toggle(name);
    fireEvent.click(button('查看並儲存'));
    mocks.loadGrants.mockResolvedValue(grants(latest));
    const box = within(dialog()).queryByRole('checkbox', { name: new RegExp(name) });
    if (box) fireEvent.click(box);
    fireEvent.click(inDialog('儲存'));
  };
  it('別人暫停後，要開的項目不算剩下的變更，不開視窗', async () => {
    await change('使用分析', { enabled: false });
    await waitFor(() => expect(message()).toBeTruthy());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('沒有變更')).toBeTruthy();
  });
  it('列出別人暫停授權', async () => {
    await change('編輯所有活動', { enabled: false });
    await screen.findByText('剛才有人改過「小明」');
    expect(within(dialog()).getByText('暫停授權')).toBeTruthy();
    fireEvent.click(inDialog('合併後再看'));
    fireEvent.click(inDialog('儲存'));
    await waitFor(() => expect(mocks.saveGrant).toHaveBeenCalledTimes(2));
    expect(mocks.saveGrant.mock.calls[1]![0]).toMatchObject({ enable: [], disable: ['event.edit_all'], before: { enabled: false } });
  });
  it('我的暫停用文字列出', async () => {
    mocks.loadGrants.mockResolvedValue(grants());
    mocks.saveGrant.mockRejectedValueOnce(stale());
    render(<RolesAdminPage />);
    await openEditor();
    fireEvent.click(button('暫停'));
    mocks.loadGrants.mockResolvedValue(grants({ codes: ['event.edit_all'] }));
    fireEvent.click(inDialog('暫停'));
    await screen.findByText('剛才有人改過「小明」');
    expect(within(dialog()).getByText('暫停授權')).toBeTruthy();
    expect(within(dialog()).queryByText('期限或暫停設定')).toBeNull();
  });
  it('全部收回時別人已經收完，不開視窗', async () => {
    mocks.loadGrants.mockResolvedValue(grants({ codes: ['admin.dashboard.entry'] }));
    mocks.saveGrant.mockRejectedValueOnce(stale());
    render(<RolesAdminPage />);
    await openEditor();
    fireEvent.click(button('全部收回'));
    mocks.loadGrants.mockResolvedValue(grants({ codes: [] }));
    fireEvent.click(inDialog('收回'));
    await waitFor(() => expect(message()).toBeTruthy());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('F5、F6 依權限', () => {
  it('別人先改過：視窗與選擇保留，列出雙方變更，再存用最新內容', async () => {
    mocks.saveRoles.mockRejectedValueOnce(stale());
    await openPermRow(/^手動改簽到/);
    flip('教練');
    rolesAre(coachDocs(['event.scan', 'admin.dashboard.entry']));
    fireEvent.click(inDialog('儲存'));
    await screen.findByText('剛才有人改過，請再看一次');
    expect(within(dialog()).getByText('教練：數據儀表板')).toBeTruthy();
    expect(within(dialog()).getByText('教練：手動改簽到')).toBeTruthy();
    fireEvent.click(inDialog('儲存'));
    await gone();
    expect(mocks.saveRoles.mock.calls[1]![0].changes[0].before.codes).toEqual(['event.scan', 'admin.dashboard.entry']);
    expect(mocks.saveRoles.mock.calls[1]![0].requestId).not.toBe(mocks.saveRoles.mock.calls[0]![0].requestId);
  });
  it('重讀失敗時留在原畫面', async () => {
    mocks.saveRoles.mockRejectedValueOnce(stale());
    await openPermRow(/^手動改簽到/);
    flip('教練');
    mocks.loadRoles.mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(inDialog('儲存'));
    await waitFor(() => expect(message()).toBe('讀取失敗，請再試一次'));
    expect(inDialog('儲存').disabled).toBe(false);
  });
  it('關入口時逐層級列出還開著的', async () => {
    rolesAre(docs(['activity.manage.entry', 'event.scan']));
    await openPermRow(/^活動管理入口/);
    flip('教練');
    const title = within(dialog()).getByText('教練的入口關了，這些還開著');
    expect(within(title.parentElement!).getByText('掃碼簽到')).toBeTruthy();
  });
});

describe('F8 衝突後保留', () => {
  it('合併後的確認框保留原因', async () => {
    mocks.saveRoles.mockRejectedValueOnce(stale());
    await startRoleSave();
    fireEvent.input(reasonBox(), { target: { value: '排班' } });
    rolesAre(coachDocs(['event.scan', 'admin.dashboard.entry']));
    fireEvent.click(inDialog('儲存'));
    await screen.findByText('剛才有人改過「教練」');
    fireEvent.click(inDialog('合併後再看'));
    expect(reasonBox().value).toBe('排班');
  });
  it('個別授權也保留原因', async () => {
    mocks.loadGrants.mockResolvedValue(grants());
    mocks.saveGrant.mockRejectedValueOnce(stale());
    render(<RolesAdminPage />);
    await openEditor();
    toggle('使用分析');
    fireEvent.click(button('查看並儲存'));
    fireEvent.input(reasonBox(), { target: { value: '排班' } });
    mocks.loadGrants.mockResolvedValue(grants({ codes: ['event.edit_all'] }));
    fireEvent.click(inDialog('儲存'));
    await screen.findByText('剛才有人改過「小明」');
    fireEvent.click(inDialog('合併後再看'));
    expect(reasonBox().value).toBe('排班');
  });
  it('只剩存基本款要做時仍開視窗', async () => {
    mocks.saveRoles.mockRejectedValueOnce(stale());
    await startRoleSave();
    fireEvent.click(within(dialog()).getByRole('checkbox', { name: '同時存成基本款' }));
    rolesAre(coachDocs(SAVED));
    fireEvent.click(inDialog('儲存'));
    await screen.findByText('剛才有人改過「教練」');
    expect(within(dialog()).getByText('同時存成基本款')).toBeTruthy();
    fireEvent.click(inDialog('合併後再看'));
    fireEvent.click(inDialog('儲存'));
    await waitFor(() => expect(mocks.saveRoles).toHaveBeenCalledTimes(2));
    expect(mocks.saveRoles.mock.calls[1]![0].changes[0]).toMatchObject({ enable: [], disable: [], saveBaseline: true });
  });
});

describe('F10 申請刪除帳號中', () => {
  const closing = { deleting: true, canClose: true };
  it('名單可調整，狀態卡只能暫停或收回', async () => {
    mocks.loadGrants.mockResolvedValue(grants(closing));
    render(<RolesAdminPage />);
    await openEditor();
    expect(screen.getByText('申請刪除帳號中')).toBeTruthy();
    expect(screen.getByText('只能關閉或收回')).toBeTruthy();
    expect(button('暫停')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '恢復' })).toBeNull();
    expect(screen.queryByText('常用組合')).toBeNull();
    expect(off('使用分析')).toBe(true);
    expect(off('數據儀表板')).toBe(false);
  });
  it('已暫停時不出現暫停與恢復', async () => {
    mocks.loadGrants.mockResolvedValue(grants({ ...closing, enabled: false }));
    render(<RolesAdminPage />);
    await openEditor();
    expect(screen.queryByRole('button', { name: /^(暫停|恢復)$/ })).toBeNull();
    expect(button('全部收回')).toBeTruthy();
  });
  it('紀錄還原會開東西時擋下', async () => {
    mocks.loadGrants.mockResolvedValue(grants(closing));
    mocks.loadLog.mockResolvedValue(grantLog({ previousPermissions: [...grant.codes!, 'admin.usage.entry'], permissions: grant.codes }));
    render(<RolesAdminPage />);
    await openTab('紀錄');
    fireEvent.click(await screen.findByRole('button', { name: /^還原小明/ }));
    await waitFor(() => expect(message()).toBe('申請刪除帳號中，只能收回'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('紀錄還原只關不開可以做', async () => {
    mocks.loadGrants.mockResolvedValue(grants(closing));
    mocks.loadLog.mockResolvedValue(grantLog({ previousPermissions: ['event.edit_all'], permissions: grant.codes }));
    render(<RolesAdminPage />);
    await openTab('紀錄');
    fireEvent.click(await screen.findByRole('button', { name: /^還原小明/ }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });
});

describe('維持原本行為', () => {
  it('明確被拒絕時顯示原因，不重讀', async () => {
    mocks.saveRoles.mockRejectedValue(failure('permission-denied', 'SUPER_ADMIN_REQUIRED'));
    await startRoleSave();
    fireEvent.click(inDialog('儲存'));
    await waitFor(() => expect(message()).toBe('只有總管可以調整'));
    expect(mocks.loadRoles).toHaveBeenCalledTimes(1);
  });
  it('刪除執行中整頁鎖定', async () => {
    mocks.loadGrants.mockResolvedValue(grants({ deleting: true }));
    render(<RolesAdminPage />);
    await openTab('個別授權');
    await screen.findByText(/已授權/);
    expect(screen.queryByRole('button', { name: '調整' })).toBeNull();
  });
});

describe('退修：暫停與鎖定', () => {
  const restore = async (patch: Partial<GrantView>) => {
    mocks.loadGrants.mockResolvedValue(grants(patch));
    mocks.loadLog.mockResolvedValue(grantLog({
      previousPermissions: [...grant.codes!, 'admin.usage.entry'], permissions: grant.codes, previousEnabled: false, enabled: false,
    }));
    render(<RolesAdminPage />);
    await openTab('紀錄');
    fireEvent.click(await screen.findByRole('button', { name: /^還原小明/ }));
  };
  it('授權已暫停時，紀錄還原會開東西而不恢復就擋下', async () => {
    await restore({ enabled: false });
    await waitFor(() => expect(message()).toBe('授權已暫停，請先恢復'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('刪除執行中不出現常用組合與期限', async () => {
    mocks.loadGrants.mockResolvedValue(grants());
    render(<RolesAdminPage />);
    await openEditor();
    toggle('使用分析');
    fireEvent.click(button('返回'));
    mocks.loadGrants.mockResolvedValue(grants({ deleting: true }));
    fireEvent.click(await screen.findByRole('button', { name: '繼續' }));
    await screen.findByText('這位會員正在刪除帳號，不能調整');
    expect(screen.queryByText('常用組合')).toBeNull();
    expect(screen.queryByText('期限')).toBeNull();
  });
});

it('樣式不依視窗寬度切版：頁面在全站外框（最寬 640px）裡，電腦版也是單欄', () => {
  const css = readFileSync(resolve(__dirname, '../components/roles-config.css'), 'utf8');
  expect(css).not.toMatch(/@media[^{]*width/);
});

it('儲存列在內容最後面，不懸浮（站長 12-28）', async () => {
  const css = readFileSync(resolve(__dirname, '../components/roles-config.css'), 'utf8');
  expect(css).toMatch(/\.rcf-save \{/);
  expect(css).not.toMatch(/\.rcf-save \{[^}]*(position|bottom|z-index)\s*:/);
  render(<RolesAdminPage />);
  await screen.findByRole('tab', { name: '層級權限' });
  await waitFor(() => expect(document.querySelector('.rcf-save')).not.toBeNull());
  const bar = document.querySelector('.rcf-save')!;
  for (let el = bar; el.id !== 'page-admin-roles'; el = el.parentElement!) expect(el.nextElementSibling).toBeNull();
});

describe('個別授權回名單', () => {
  it('在會員裡再點分頁、或切走再點回來，都回名單，草稿留著', async () => {
    mocks.loadGrants.mockResolvedValue(grants());
    render(<RolesAdminPage />);
    await openEditor();
    toggle('使用分析');
    await openTab('個別授權');
    expect(await screen.findByText('還沒儲存')).toBeTruthy();
    fireEvent.click(button('繼續'));
    await screen.findByText('常用組合');
    expect(screen.getByText('1 項變更')).toBeTruthy();
    await openTab('檢查');
    await openTab('個別授權');
    expect(await screen.findByText('還沒儲存')).toBeTruthy();
    expect(screen.queryByText('常用組合')).toBeNull();
  });
  it('從檢查按去調整仍直接開到那位', async () => {
    mocks.loadGrants.mockResolvedValue(grants({ codes: ['admin.users.restrict'], expiry: {} }));
    render(<RolesAdminPage />);
    await openTab('檢查');
    fireEvent.click(button('開始檢查'));
    const row = (await screen.findByText('小明的用戶管理入口沒開')).closest('.rcf-row') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: '去調整' }));
    expect(await screen.findByText('常用組合')).toBeTruthy();
  });
  it('切換後沒有殘留返回層', async () => {
    mocks.loadGrants.mockResolvedValue(grants());
    render(<RolesAdminPage />);
    await openEditor();
    expect(mocks.layers.size).toBe(1);
    await openTab('個別授權');
    expect(mocks.layers.size).toBe(0);
    await openEditor();
    await openTab('紀錄');
    expect(mocks.layers.size).toBe(0);
    await openTab('個別授權');
    expect(mocks.layers.size).toBe(0);
  });
});

describe('延後的程式檔載入失敗', () => {
  it('有未儲存的修改：不整頁重載，修改還在，仍可儲存', async () => {
    const reload = vi.fn();
    _setRefreshReloadForTest(reload);
    history.replaceState(null, '', '/admin/roles');
    installChunkReloadGuard();
    try {
      render(<RolesAdminPage />);
      await openCoach();
      toggle('掃碼簽到');
      const off = screen.getByRole('switch', { name: '掃碼簽到' }).getAttribute('aria-checked');
      const event = new Event('vite:preloadError', { cancelable: true });
      window.dispatchEvent(event);
      await new Promise((resolve) => { setTimeout(resolve, 400); });
      expect(event.defaultPrevented).toBe(false);
      expect(reload).not.toHaveBeenCalled();
      expect(screen.getByRole('switch', { name: '掃碼簽到' }).getAttribute('aria-checked')).toBe(off);
      fireEvent.click(button('查看並儲存'));
      fireEvent.click(inDialog('儲存'));
      await waitFor(() => expect(mocks.saveRoles).toHaveBeenCalledTimes(1));
      expect(mocks.saveRoles.mock.calls[0]![0].changes[0]).toMatchObject({ role: 'coach', disable: ['event.scan'] });
    } finally {
      _resetChunkReloadGuardForTest();
      _resetRefreshReloadForTest();
      _resetReloadSafetyForTest();
      history.replaceState(null, '', '/');
    }
  });
});
