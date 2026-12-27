import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CallableError } from '@/data/callables';
import { EDITABLE_ROLES, viewRoleDoc, type GrantView, type RoleDocs, type RoleView } from '../data/perm-model';
import { forgetDrafts } from '../components/use-perm';
import RolesAdminPage from './RolesAdminPage';

const NOW = Date.parse('2026-12-26T12:00:00+08:00');
const mocks = vi.hoisted(() => ({
  viewer: { uid: null as string | null, role: null as string | null }, ready: true, lastUid: undefined as string | null | undefined,
  loadRoles: vi.fn(), saveRoles: vi.fn(), loadGrants: vi.fn(), saveGrant: vi.fn(), loadRoleCounts: vi.fn(), loadLog: vi.fn(), goBack: vi.fn(),
}));
vi.mock('@/features/profile/data/viewer', () => ({ useViewer: () => mocks.viewer }));
vi.mock('@/features/admin-users/data/viewer-ready', () => ({ isViewerPermissionsLoaded: () => mocks.ready }));
vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => mocks.lastUid }));
vi.mock('@/core/back-guard', () => ({ useGoBack: () => mocks.goBack }));
vi.mock('../components/use-grant-users', () => ({ useGrantUsers: () => ({ users: [], busy: false, failed: false, hasMore: false, more: vi.fn(), retry: vi.fn() }) }));
vi.mock('../data/perm-api', async original => ({
  ...await original<object>(), loadRoles: mocks.loadRoles, saveRoles: mocks.saveRoles, loadGrants: mocks.loadGrants, saveGrant: mocks.saveGrant,
  loadRoleCounts: mocks.loadRoleCounts, loadLog: mocks.loadLog, loadUserName: async () => '站長', serverNow: () => NOW,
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
  vi.clearAllMocks();
  forgetDrafts();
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
  it('重新啟用時，名單裡原有的高風險也要勾選', async () => {
    mocks.loadGrants.mockResolvedValue({ items: [{ ...grant, enabled: false }], more: false, catalog: [] });
    render(<RolesAdminPage />);
    await openGrant();
    fireEvent.click(screen.getByRole('checkbox', { name: /重新啟用/ }));
    fireEvent.click(button('查看並儲存'));
    expect(inDialog('儲存').disabled).toBe(true);
    fireEvent.click(within(dialog()).getByRole('checkbox', { name: /編輯所有活動/ }));
    fireEvent.click(inDialog('儲存'));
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
