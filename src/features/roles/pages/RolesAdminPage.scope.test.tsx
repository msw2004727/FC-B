// 「搜尋所有會員」開關的確認句：兩個儲存入口。
import { cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from '@/ui/Toast';
import { CATALOG, EDITABLE_ROLES, viewRoleDoc, type RoleDocs } from '../data/perm-model';
import { forgetDrafts } from '../components/use-perm';
import RolesAdminPage from './RolesAdminPage';

const mocks = vi.hoisted(() => ({ loadRoles: vi.fn(), loadLog: vi.fn() }));
vi.mock('@/features/profile/data/viewer', () => ({ useViewer: () => ({ uid: 'admin', role: 'super_admin' }) }));
vi.mock('@/features/admin-users/data/viewer-ready', () => ({ isViewerPermissionsLoaded: () => true }));
vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => undefined }));
vi.mock('@/core/back-guard', () => ({ useGoBack: () => vi.fn() }));
vi.mock('../components/use-grant-users', () => ({ useGrantUsers: () => ({ users: [], busy: false, failed: false, hasMore: false, more: vi.fn(), retry: vi.fn() }) }));
vi.mock('../data/perm-api', async original => ({
  ...await original<object>(), loadRoles: mocks.loadRoles, loadRoleCounts: async () => ({}), loadGrants: async () => ({ items: [], more: false, catalog: [] }),
  loadLog: mocks.loadLog, countCustomRoles: async () => 0, saveRoles: vi.fn(),
}));

const NAME = '搜尋所有會員';
const note = (role: string) => `${role}在後台也會找不到非好友的會員，包括用戶管理、站內信和黑名單。`;
const docs: RoleDocs = Object.fromEntries(EDITABLE_ROLES.map(role => [role, viewRoleDoc(role, role === 'user'
  ? { capabilities: [] }
  : { permissions: role === 'admin' ? ['admin.users.entry'] : ['event.scan'] })]));
const dialog = () => screen.getByRole('dialog');
const notes = () => [...dialog().querySelectorAll('[data-limit-note]')].map(el => el.textContent);

beforeEach(() => {
  forgetDrafts();
  toast.clear();
  mocks.loadRoles.mockResolvedValue({ docs, strangers: [] });
  mocks.loadLog.mockResolvedValue({ entries: [], next: null });
});
afterEach(cleanup);

async function reviewRole(role: RegExp): Promise<void> {
  render(<RolesAdminPage />);
  fireEvent.click(await screen.findByRole('button', { name: role }));
  fireEvent.click(screen.getByRole('switch', { name: NAME }));
  fireEvent.click(screen.getByRole('button', { name: '查看並儲存' }));
}

async function byPerm(): Promise<void> {
  render(<RolesAdminPage />);
  fireEvent.click(await screen.findByRole('button', { name: '依權限' }));
  fireEvent.click(screen.getByRole('button', { name: new RegExp(NAME) }));
}

describe('關閉時的確認句', () => {
  it('清單有兩筆，各層級系統一筆', () => {
    expect(CATALOG.filter(item => item.name === NAME).map(item => item.code).sort()).toEqual(['member.search_all', 'user.member.search_all']);
  });
  it('依層級：有後台權限的管理員出現，分兩行', async () => {
    await reviewRole(/管理員/);
    expect(notes()).toEqual([note('管理員')]);
    expect(dialog().querySelectorAll('[data-limit-note] span')).toHaveLength(2);
  });
  it('依層級：沒有後台權限的教練不出現', async () => {
    await reviewRole(/教練/);
    expect(notes()).toEqual([]);
  });
  it('依層級：一般用戶不出現', async () => {
    await reviewRole(/一般用戶/);
    expect(notes()).toEqual([]);
  });
  it('依權限：只列有後台權限的層級；一般用戶旁不標只限自己的', async () => {
    await byPerm();
    expect(within(dialog()).queryByText('只限自己的')).toBeNull();
    for (const role of ['一般用戶', '教練', '管理員']) fireEvent.click(within(dialog()).getByRole('switch', { name: role }));
    expect(notes()).toEqual([note('管理員')]);
  });
});

describe('紀錄還原會關掉搜尋時的確認句', () => {
  /** 某次變更開啟了搜尋；還原就是關掉。 */
  async function restore(role: 'admin' | 'coach', label: string, permissions: string[]): Promise<void> {
    mocks.loadLog.mockResolvedValue({ next: null, entries: [{
      id: 'h1', kind: 'role', target: role, name: '', actorUid: '', at: 1, reason: '', data: {
        role, enabled: ['member.search_all'], disabled: [],
        before: viewRoleDoc(role, { permissions, disabledCodes: ['member.search_all'] }),
      },
    }] });
    render(<RolesAdminPage />);
    fireEvent.click(await screen.findByRole('tab', { name: '紀錄' }));
    fireEvent.click(await screen.findByRole('button', { name: `還原${label}` }));
  }

  it('有後台權限的層級出現', async () => {
    await restore('admin', '管理員', ['admin.users.entry']);
    expect(notes()).toEqual([note('管理員')]);
  });
  it('沒有後台權限的層級不出現', async () => {
    await restore('coach', '教練', ['event.scan']);
    expect(dialog().textContent).toContain('關閉');
    expect(notes()).toEqual([]);
  });
});
