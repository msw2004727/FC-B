// 用戶管理的找人範圍：受限時只讀好友、關注、已停權與帶入的人（走真的資料層，Firestore 為假的）。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { offerMember } from '@/core/member-handoff';
import { docs, failing, graphOf, holdRead, log, resetFake, sdk } from '@/features/profile/data/member-search-test-fake';
import type { ViewerView } from '@/features/profile/data/viewer';

import AdminUsersPage from './AdminUsersPage';

vi.mock('firebase/firestore', async () => (await import('@/features/profile/data/member-search-test-fake')).sdk);
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ db: {}, auth: { currentUser: null } }) }));
const state = vi.hoisted(() => ({ viewer: null as unknown, graph: vi.fn(), manage: vi.fn() }));
vi.mock('@/features/profile/friends/friends-cache', () => ({ loadGraph: state.graph }));
vi.mock('@/features/profile/data/viewer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/profile/data/viewer')>();
  return { ...actual, useViewer: () => state.viewer };
});
vi.mock('preact-iso', () => ({ useLocation: () => ({ route: vi.fn(), path: '/admin/users' }) }));
vi.mock('@/core/back-guard', () => ({ useGoBack: () => vi.fn() }));
vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => 'me', getCurrentUser: async () => ({ uid: 'me' }) }));
vi.mock('@/data/user-roles', () => ({
  userLevelFromExp: () => 0, getCachedUserLevel: () => undefined, useUserRoles: () => ({}),
}));
vi.mock('@/ui/Toast', () => ({ toast: { show: vi.fn() } }));
vi.mock('@/ui/AppConfirm', () => ({ appConfirm: vi.fn(async () => true) }));
vi.mock('@/data/callables', () => ({ callFn: state.manage }));
vi.mock('@/data/op-log', () => ({ writeOpLog: vi.fn(async () => undefined) }));

const viewerOf = (role: string, uid = 'me') => ({
  uid, role, displayName: '操作者', pictureUrl: null, capabilities: [], teamIds: new Set<string>(), roleLevel: 0,
  isRestricted: false, hasPermission: () => true,
}) as unknown as ViewerView;

const person = (name: string, extra: Record<string, unknown> = {}) => ({ uid: undefined, name, displayName: name, role: 'user', ...extra });

function seed(extra: Record<string, Record<string, unknown>> = {}): void {
  resetFake({
    'users/f1': person('好友甲'),
    'users/w1': person('關注乙'),
    'users/fan': person('粉絲丙'),
    'users/s1': person('路人丁'),
    'users/bad': person('停權戊', { isRestricted: true }),
    'users/f1/profilePrivate/profile': { email: 'f1@example.test' },
    'users/s1/profilePrivate/profile': { email: 's1@example.test' },
    'rolePermissions/admin': { disabledCodes: ['member.search_all'] },
    ...extra,
  });
}

const names = (): string[] => [...document.querySelectorAll('.admin-user-card .ui-user-tag')].map(el => el.textContent ?? '');
const searchInput = () => document.getElementById('admin-user-search') as HTMLInputElement;
const privateReads = () => log.filter(line => line.includes('/profilePrivate/'));

async function open(viewer = viewerOf('admin'), extraUi = false) {
  state.viewer = viewer;
  const view = render(<AdminUsersPage extraUiEnabled={extraUi} />);
  await waitFor(() => expect(document.querySelector('.reg-loading')).toBeNull());
  return view;
}

beforeEach(() => {
  seed();
  sdk.getDoc.mockClear();
  state.graph.mockReset().mockResolvedValue(graphOf(['f1'], ['w1'], ['fan']));
  state.manage.mockReset().mockResolvedValue({ success: true });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('開關關閉', () => {
  it('只列好友、關注和已停權的人；不取總人數、不整批讀、私密資料只讀列出來的人', async () => {
    await open();
    expect(names().sort()).toEqual(['停權戊', '好友甲', '關注乙'].sort());
    expect(screen.getByText('只列出好友、關注和已停權的用戶')).toBeTruthy();
    expect(screen.queryByText('只列出前 500 位')).toBeNull();
    expect(searchInput().placeholder).toBe('僅能搜尋已關注與好友的用戶...');
    expect(log.filter(line => line.startsWith('count'))).toEqual([]);
    expect(log.filter(line => line.startsWith('list') && line.includes('users'))).toEqual([
      'list users isRestricted==', 'list users __name__in',
    ]);
    expect(log.some(line => line.startsWith('list group:'))).toBe(false);
    expect(privateReads().sort()).toEqual(['bad', 'f1', 'w1'].map(id => `get users/${id}/profilePrivate/profile`));
  });

  it('搜尋與人數只算列出來的人；停權的人解除後仍留在畫面上', async () => {
    await open();
    fireEvent.input(searchInput(), { target: { value: '路人' } });
    expect(names()).toEqual([]);
    fireEvent.input(searchInput(), { target: { value: '停權' } });
    expect(names()).toEqual(['停權戊']);
    const restrict = [...document.querySelectorAll<HTMLButtonElement>('.admin-user-card button')]
      .find(button => button.textContent === '解除限制' || button.textContent?.includes('解'))!;
    await act(async () => { restrict.click(); });
    await waitFor(() => expect(state.manage).toHaveBeenCalledWith('adminManageUser', {
      targetUid: 'bad', restrictionUpdate: { isRestricted: false },
    }));
    expect(names()).toEqual(['停權戊']);
  });

  it('超過上限另加一行', async () => {
    state.graph.mockResolvedValue(graphOf(Array.from({ length: 501 }, (_, i) => `x${i}`)));
    await open();
    expect(screen.getByText('只列出前 500 位')).toBeTruthy();
  });

  it('私密資料第一輪就被拒絕時不再往下讀', async () => {
    const ids = Array.from({ length: 70 }, (_, i) => `x${String(i).padStart(2, '0')}`);
    seed(Object.fromEntries(ids.map(id => [`users/${id}`, person(id)])));
    state.graph.mockResolvedValue(graphOf(ids));
    for (const id of ids) failing.set(`users/${id}/profilePrivate`, 'permission-denied');
    failing.set('users/bad/profilePrivate', 'permission-denied');
    await open();
    expect(privateReads()).toHaveLength(30);
    expect(names().length).toBeGreaterThan(0);
  });

  it('手動重新整理只補沒讀過的人', async () => {
    await open(viewerOf('admin'), true);
    log.length = 0;
    state.graph.mockResolvedValue(graphOf(['f1', 's1'], ['w1']));
    await act(async () => { document.getElementById('admin-user-refresh')!.click(); });
    await waitFor(() => expect(names()).toContain('路人丁'));
    expect(privateReads()).toEqual(['get users/s1/profilePrivate/profile']);
  });

  it('個別授權給一般用戶：一般用戶關閉時後台一樣受限', async () => {
    seed({ 'roleActivityCapabilities/user': { disabledCodes: ['user.member.search_all'] } });
    await open(viewerOf('user'));
    expect(names()).not.toContain('路人丁');
    expect(names()).toContain('好友甲');
    expect(log).toContain('get roleActivityCapabilities/user');
  });
});

describe('讀不到', () => {
  it('開關讀失敗：顯示錯誤、沒有任何名單，重試整個重來', async () => {
    failing.set('rolePermissions/', 'unavailable');
    await open();
    expect(screen.getByRole('alert').textContent).toContain('資料載入失敗，請重試');
    expect(names()).toEqual([]);
    expect(log.filter(line => !line.startsWith('get rolePermissions/'))).toEqual([]);
    failing.clear();
    fireEvent.click(screen.getByRole('button', { name: /重試|重新/ }));
    await waitFor(() => expect(names()).toContain('好友甲'));
    expect(names()).not.toContain('路人丁');
  });

  it('好友資料讀失敗：同樣不列名單、不改走全部', async () => {
    state.graph.mockRejectedValue(new Error('offline'));
    await open();
    expect(screen.getByRole('alert').textContent).toContain('資料載入失敗，請重試');
    expect(names()).toEqual([]);
    expect(log.filter(line => line.startsWith('count') || line.startsWith('list group:'))).toEqual([]);
  });

  it('重新整理時開關讀失敗：清掉原本的全部名單', async () => {
    docs.delete('rolePermissions/admin');
    await open(viewerOf('admin'), true);
    expect(names()).toContain('路人丁');
    failing.set('rolePermissions/', 'unavailable');
    await act(async () => { document.getElementById('admin-user-refresh')!.click(); });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('資料載入失敗，請重試'));
    expect(names()).toEqual([]);
  });
});

describe('開關開啟', () => {
  it('走原本路徑，只多讀一次開關', async () => {
    docs.delete('rolePermissions/admin');
    await open();
    expect(names()).toContain('路人丁');
    expect(screen.queryByText('只列出好友、關注和已停權的用戶')).toBeNull();
    expect(state.graph).not.toHaveBeenCalled();
    expect(sdk.getDoc).toHaveBeenCalledTimes(1);
    expect(log).toContain('count users');
    expect(log).toContain('list group:profilePrivate');
  });
});

describe('從檢舉帶人', () => {
  const offer = (ownerUid = 'me') => offerMember({ ownerUid, to: 'restrict', uid: 's1' });

  it('受限時只多這一位，排在最前面；重新進頁就沒有', async () => {
    offer();
    const view = await open(viewerOf('admin'), true);
    expect(names()[0]).toBe('路人丁');
    expect(names()).toHaveLength(4);
    await act(async () => { document.getElementById('admin-user-refresh')!.click(); });
    await waitFor(() => expect(log.filter(line => line === 'list users __name__in')).toHaveLength(2));
    expect(names()[0]).toBe('路人丁');
    view.unmount();
    await open();
    expect(names()).not.toContain('路人丁');
  });

  it('換帳號就清掉', async () => {
    offer();
    const view = await open();
    expect(names()).toContain('路人丁');
    state.viewer = viewerOf('admin', 'other');
    view.rerender(<AdminUsersPage />);
    await waitFor(() => expect(names()).not.toContain('路人丁'));
  });

  it('別的帳號帶來的不顯示', async () => {
    offer('other');
    await open();
    expect(names()).not.toContain('路人丁');
  });

  it('開關開啟：已在名單就只移到最前，不多讀', async () => {
    docs.delete('rolePermissions/admin');
    offer();
    await open();
    expect(names()[0]).toBe('路人丁');
    expect(names()).toHaveLength(5);
    expect(log).not.toContain('list users __name__in');
  });
});

describe('範圍、帳號與層級改變', () => {
  const HINT = '僅能搜尋已關注與好友的用戶...';
  const loading = () => document.querySelector('.reg-loading');
  const refresh = async () => { await act(async () => { document.getElementById('admin-user-refresh')!.click(); }); };
  const hasEmail = (id: string) => (document.body.textContent ?? '').includes(`${id}@example.test`);
  const restrict = () => { docs.set('rolePermissions/admin', { disabledCodes: ['member.search_all'] }); };
  const allowAll = () => { docs.delete('rolePermissions/admin'); };
  const toCoach = (view: ReturnType<typeof render>) => {
    state.viewer = viewerOf('coach');
    view.rerender(<AdminUsersPage extraUiEnabled />);
  };

  it('層級改變會重讀名單，私密資料不沿用', async () => {
    allowAll();
    docs.set('rolePermissions/coach', { disabledCodes: ['member.search_all'] });
    const view = await open(viewerOf('admin'), true);
    expect(names()).toContain('路人丁');
    log.length = 0;
    toCoach(view);
    await waitFor(() => expect(names()).not.toContain('路人丁'));
    await waitFor(() => expect(names()).toContain('好友甲'));
    expect(privateReads()).toContain('get users/f1/profilePrivate/profile');
  });

  it('較早的載入晚回不會蓋掉新的名單', async () => {
    allowAll();
    docs.set('rolePermissions/coach', { disabledCodes: ['member.search_all'] });
    const release = holdRead('list users');
    state.viewer = viewerOf('admin');
    const view = render(<AdminUsersPage extraUiEnabled />);
    await waitFor(() => expect(log).toContain('list users'));
    toCoach(view);
    await waitFor(() => expect(names()).toContain('好友甲'));
    await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(names()).not.toContain('路人丁');
    expect(screen.getByText('只列出好友、關注和已停權的用戶')).toBeTruthy();
  });

  it('重新整理發現受限時，新名單回來前就先清掉全部名單', async () => {
    allowAll();
    await open(viewerOf('admin'), true);
    expect(names()).toContain('路人丁');
    restrict();
    const release = holdRead('list users isRestricted==');
    await refresh();
    await waitFor(() => expect(loading()).not.toBeNull());
    expect(names()).toEqual([]);
    await act(async () => { release(); });
    await waitFor(() => expect(names()).toContain('好友甲'));
    expect(names()).not.toContain('路人丁');
  });

  it('載入失敗時搜尋欄用原本的提示', async () => {
    await open(viewerOf('admin'), true);
    expect(searchInput().placeholder).toBe(HINT);
    state.graph.mockRejectedValue(new Error('offline'));
    await refresh();
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(searchInput().placeholder).not.toBe(HINT);
  });

  it('受限改回全部後，電話與 Email 補齊', async () => {
    await open(viewerOf('admin'), true);
    expect(hasEmail('f1')).toBe(true);
    allowAll();
    await refresh();
    await waitFor(() => expect(names()).toContain('路人丁'));
    expect(hasEmail('s1')).toBe(true);
  });

  it('整批私密資料讀失敗：保留已讀到的，下次再讀', async () => {
    await open(viewerOf('admin'), true);
    allowAll();
    failing.set('profilePrivate', 'unavailable');
    await refresh();
    await waitFor(() => expect(names()).toContain('路人丁'));
    expect(hasEmail('f1')).toBe(true);
    expect(hasEmail('s1')).toBe(false);
    failing.clear();
    await refresh();
    await waitFor(() => expect(hasEmail('s1')).toBe(true));
  });
});
