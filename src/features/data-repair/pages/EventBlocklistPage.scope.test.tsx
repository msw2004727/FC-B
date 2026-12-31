// 黑名單頁的找人範圍（走真的名單讀取，Firestore 為假的）。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { setLocale } from '@/i18n/i18n';
import { docs, failing, graphOf, holdRead, log, resetFake } from '@/features/profile/data/member-search-test-fake';
import type { ViewerView } from '@/features/profile/data/viewer';

import type { BlocklistEvent } from '../data/event-blocklist-model';
import EventBlocklistPage from './EventBlocklistPage';

vi.mock('firebase/firestore', async () => (await import('@/features/profile/data/member-search-test-fake')).sdk);
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ db: {} }) }));
const state = vi.hoisted(() => ({
  viewer: null as unknown, events: [] as unknown[], graph: vi.fn(), write: vi.fn(), confirm: vi.fn(),
}));
vi.mock('@/features/profile/friends/friends-cache', () => ({ loadGraph: state.graph }));
vi.mock('@/features/profile/data/viewer', async original => ({
  ...await original<typeof import('@/features/profile/data/viewer')>(), useViewer: () => state.viewer,
}));
vi.mock('@/core/back-guard', () => ({ useGoBack: () => vi.fn() }));
vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => 'me' }));
vi.mock('@/ui/Toast', () => ({ toast: { show: vi.fn() } }));
vi.mock('@/ui/AppConfirm', () => ({ appConfirm: state.confirm }));
vi.mock('../data/event-blocklist', () => ({ changeEventBlocklist: state.write }));
vi.mock('@/features/events/data/events-repo', () => ({ getEventsRepo: () => ({
  getSnapshot: () => ({ active: state.events, terminal: [] }), loadEventsStatic: async () => [],
}) }));

const event = (): BlocklistEvent => ({
  id: 'evtA', _docId: 'evtA', title: '週末活動', date: '2026/10/30', creator: '主辦人',
  blockedUids: ['s1'], blockedUidsLog: [{ uid: 's1', by: 'boss', action: 'add', at: '2026-10-01T00:00:00Z', reason: '' }],
});
const person = (name: string) => ({ name, lineUserId: '' });
const userInput = () => document.getElementById('eb-user-search') as HTMLInputElement;
const eventInput = () => document.getElementById('eb-event-search') as HTMLInputElement;
const text = () => document.body.textContent ?? '';
const listText = () => document.getElementById('eb-existing-list')!.textContent ?? '';
const options = () => [...document.querySelectorAll('#eb-user-search + .ce-delegate-dropdown .ce-delegate-item-name')]
  .map(el => el.textContent);
const type = async (value: string) => { await act(async () => { fireEvent.input(userInput(), { target: { value } }); }); };
const focus = async () => {
  await act(async () => { userInput().blur(); userInput().focus(); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
};
const userReads = () => log.filter(line => line.startsWith('list users'));

function open(): void {
  render(<EventBlocklistPage />);
}

beforeAll(async () => { await setLocale('zh-TW'); });
beforeEach(() => {
  vi.clearAllMocks();
  resetFake({
    'users/f1': person('好友甲'),
    'users/s1': person('路人甲'),
    'users/boss': person('管理員甲'),
    'rolePermissions/admin': { disabledCodes: ['member.search_all'] },
  });
  state.viewer = {
    uid: 'me', role: 'admin', displayName: '管理員', hasPermission: () => true,
    permissionSources: { rolePermissions: ['admin.repair.event_blocklist'], userGrants: [], customRoles: [] },
  } as unknown as ViewerView;
  state.events = [event()];
  state.graph.mockResolvedValue(graphOf(['f1']));
  state.confirm.mockResolvedValue(true);
  state.write.mockResolvedValue({ changed: true, event: { ...event(), blockedUids: [] } });
});
afterEach(cleanup);

describe('開關關閉', () => {
  it('挑人只有好友與關注；現有名單依代號讀名字，不讀全部', async () => {
    open();
    await waitFor(() => expect(listText()).toContain('路人甲'));
    expect(listText()).toContain('管理員甲');
    expect(userInput().placeholder).toBe('僅能搜尋已關注與好友的用戶...');
    await type('甲');
    await waitFor(() => expect(options()).toEqual(['好友甲']));
    await type('沒有這個人');
    expect(text()).toContain('找不到符合的好友或關注');
    expect(userReads().every(line => line === 'list users __name__in')).toBe(true);
    expect(log.some(line => line.startsWith('count'))).toBe(false);
  });

  it('移除非好友：確認框與寫入用名單上的名字', async () => {
    open();
    await waitFor(() => expect(listText()).toContain('路人甲'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '移除' })); });
    await waitFor(() => expect(state.write).toHaveBeenCalled());
    expect(String(state.confirm.mock.calls[0]![0])).toContain('路人甲');
    const sent = state.write.mock.calls[0]![0] as { users: { uid: string }[] };
    expect(sent.users.map(u => u.uid)).toContain('s1');
    expect(sent.users.map(u => u.uid)).not.toContain('f1');
  });

  it('新增時帶挑人名單', async () => {
    open();
    fireEvent.input(eventInput(), { target: { value: '週末' } });
    fireEvent.click(await screen.findByRole('button', { name: /週末活動/ }));
    await type('好友');
    fireEvent.click(await screen.findByRole('button', { name: /好友甲/ }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '加入黑名單' })); });
    const sent = state.write.mock.calls[0]![0] as { uid: string; users: { uid: string }[] };
    expect(sent.uid).toBe('f1');
    expect(sent.users.map(u => u.uid)).toEqual(['f1']);
  });

  it('超過上限在清單下方說明', async () => {
    state.graph.mockResolvedValue(graphOf(['f1', ...Array.from({ length: 500 }, (_, i) => `x${i}`)]));
    open();
    await type('好友');
    await waitFor(() => expect(text()).toContain('只列出前 500 位'));
  });
});

describe('讀不到與範圍改變', () => {
  it('開關讀失敗：不顯示任何名單，focus 重試', async () => {
    failing.set('rolePermissions/', 'unavailable');
    open();
    await waitFor(() => expect(listText()).toBe('資料載入失敗，請重試'));
    await type('甲');
    expect(options()).toEqual([]);
    expect(userReads()).toEqual([]);
    failing.clear();
    await focus();
    await waitFor(() => expect(options()).toEqual(['好友甲']));
    await waitFor(() => expect(listText()).toContain('路人甲'));
  });

  it('開關讀失敗後再輸入字也會重試', async () => {
    failing.set('rolePermissions/', 'unavailable');
    open();
    await waitFor(() => expect(listText()).toBe('資料載入失敗，請重試'));
    failing.clear();
    await type('甲');
    await waitFor(() => expect(options()).toEqual(['好友甲']));
  });

  it('原本全部、focus 時已關閉：舊名單清掉重讀', async () => {
    docs.delete('rolePermissions/admin');
    open();
    await type('甲');
    await waitFor(() => expect(options()).toContain('路人甲'));
    docs.set('rolePermissions/admin', { disabledCodes: ['member.search_all'] });
    await focus();
    await waitFor(() => expect(options()).toEqual(['好友甲']));
    await waitFor(() => expect(listText()).toContain('路人甲'));
  });
});

describe('重新整份讀取', () => {
  it('層級改變會重讀名單', async () => {
    docs.delete('rolePermissions/admin');
    docs.set('rolePermissions/coach', { disabledCodes: ['member.search_all'] });
    const view = render(<EventBlocklistPage />);
    await type('甲');
    await waitFor(() => expect(options()).toContain('路人甲'));
    state.viewer = { ...(state.viewer as ViewerView), role: 'coach' };
    view.rerender(<EventBlocklistPage />);
    await type('甲');
    await waitFor(() => expect(options()).toEqual(['好友甲']));
  });

  it('範圍改變後，較早的名單晚回不會蓋掉新的', async () => {
    docs.delete('rolePermissions/admin');
    const release = holdRead('list users');
    open();
    await type('甲');
    await waitFor(() => expect(log).toContain('list users'));
    docs.set('rolePermissions/admin', { disabledCodes: ['member.search_all'] });
    await focus();
    await waitFor(() => expect(options()).toEqual(['好友甲']));
    await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(options()).toEqual(['好友甲']);
  });

  it('不是正常代號的照舊顯示代號，其他名字照樣讀到', async () => {
    state.events = [{ ...event(), blockedUids: ['s1', 'odd/uid'] }];
    open();
    await waitFor(() => expect(listText()).toContain('路人甲'));
    expect(listText()).toContain('odd/uid');
  });
});
