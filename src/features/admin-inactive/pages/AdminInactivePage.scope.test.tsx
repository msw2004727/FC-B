// 用戶狀態頁籤的找人範圍（走真的資料層，Firestore 為假的）。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { setLocale } from '@/i18n/i18n';
import { docs, failing, graphOf, holdRead, log, resetFake, ts } from '@/features/profile/data/member-search-test-fake';
import type { ViewerView } from '@/features/profile/data/viewer';

import AdminInactivePage from './AdminInactivePage';

vi.mock('firebase/firestore', async () => (await import('@/features/profile/data/member-search-test-fake')).sdk);
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ db: {} }) }));
const state = vi.hoisted(() => ({ viewer: null as unknown, graph: vi.fn() }));
vi.mock('@/features/profile/friends/friends-cache', () => ({ loadGraph: state.graph }));
vi.mock('@/features/profile/data/viewer', async original => ({
  ...await original<typeof import('@/features/profile/data/viewer')>(), useViewer: () => state.viewer,
}));
vi.mock('@/core/back-guard', () => ({ useGoBack: () => vi.fn() }));
vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => 'me' }));
vi.mock('@/ui/Toast', () => ({ toast: { show: vi.fn() } }));

const DAY = 86_400_000;
const NOW = Date.now();
const friends = Array.from({ length: 12 }, (_, i) => `f${String(i).padStart(2, '0')}`);
const row = (name: string, days?: number) => ({ displayName: name, ...(days === undefined ? {} : { lastLogin: ts(NOW - days * DAY) }) });

beforeAll(async () => { await setLocale('zh-TW'); });
beforeEach(() => {
  resetFake({
    ...Object.fromEntries(friends.map((id, i) => [`users/${id}`, row(`好友${id}`, 100 + i)])),
    'users/mid1': row('好友中段', 45),
    'users/new1': row('好友活躍', 1),
    'users/never1': row('好友沒登入'),
    'users/s1': row('路人甲', 200),
    'rolePermissions/admin': { disabledCodes: ['member.search_all'] },
  });
  state.viewer = { uid: 'me', role: 'admin', hasPermission: () => true } as unknown as ViewerView;
  state.graph.mockReset().mockResolvedValue(graphOf([...friends, 'mid1', 'new1', 'never1']));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const rows = (segment: string) => [...document.querySelectorAll(`[data-segment="${segment}"] [data-uid]`)]
  .map(el => el.getAttribute('data-uid'));

async function open(): Promise<void> {
  render(<AdminInactivePage />);
  await act(async () => { fireEvent.click(screen.getByRole('tab', { name: '用戶狀態' })); });
  await waitFor(() => expect(document.querySelector('[data-inactive-panel="users"] .reg-loading')).toBeNull());
}

describe('開關關閉', () => {
  it('統計照舊；名單只有好友與關注、最久沒登入在前，載入更多在本機加', async () => {
    await open();
    expect(document.body.textContent).toContain('名單只列出已關注與好友的用戶');
    // 統計含全部人（路人與從未登入都算在超過 90 天）。
    expect(log.filter(line => line.startsWith('count users'))).toHaveLength(4);
    expect(document.body.textContent).toContain('超過 90 天未登入（12 人）');
    expect(document.body.textContent).toContain('30~90 天未登入（1 人）');
    expect(rows('over90')).toEqual([...friends].reverse().slice(0, 10));
    expect(rows('mid')).toEqual(['mid1']);
    const before = log.length;
    const more = document.querySelector<HTMLButtonElement>('[data-segment="over90"] button')!;
    await act(async () => { more.click(); });
    expect(rows('over90')).toHaveLength(12);
    expect(log).toHaveLength(before);
    expect(log.filter(line => line.startsWith('list users'))).toEqual(['list users __name__in']);
  });

  it('超過上限另加一行', async () => {
    state.graph.mockResolvedValue(graphOf(Array.from({ length: 501 }, (_, i) => `x${i}`)));
    await open();
    expect(document.body.textContent).toContain('只列出前 500 位');
  });
});

describe('讀不到', () => {
  it('開關讀失敗：顯示錯誤、不列名單，重試成功', async () => {
    failing.set('rolePermissions/', 'unavailable');
    await open();
    expect(screen.getByRole('alert').textContent).toContain('資料載入失敗，請重試');
    expect(document.querySelector('[data-segment]')).toBeNull();
    expect(log.filter(line => line.startsWith('list users'))).toEqual([]);
    failing.clear();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /重試|重新/ })); });
    await waitFor(() => expect(rows('mid')).toEqual(['mid1']));
  });
});

describe('帳號與層級改變', () => {
  const as = (uid: string, role: string) => { state.viewer = { uid, role, hasPermission: () => true } as unknown as ViewerView; };
  const settle = () => waitFor(() => expect(document.querySelector('[data-inactive-panel="users"] .reg-loading')).toBeNull());

  async function openView() {
    const view = render(<AdminInactivePage />);
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: '用戶狀態' })); });
    await settle();
    return view;
  }

  it('層級改變會重讀名單', async () => {
    const view = await openView();
    expect(rows('over90')).not.toContain('s1');
    as('me', 'coach');
    view.rerender(<AdminInactivePage />);
    await waitFor(() => expect(rows('over90')).toContain('s1'));
  });

  it('帳號改變會重讀名單', async () => {
    const view = await openView();
    state.graph.mockResolvedValue(graphOf(['mid1']));
    as('other', 'admin');
    view.rerender(<AdminInactivePage />);
    await waitFor(() => expect(rows('mid')).toEqual(['mid1']));
    expect(rows('over90')).toEqual([]);
  });

  it('重新載入後「載入更多」可以再按', async () => {
    docs.delete('rolePermissions/admin');
    const view = await openView();
    const more = () => document.querySelector<HTMLButtonElement>('[data-segment="over90"] button')!;
    const line = log.filter(entry => entry.startsWith('list users')).find(entry => entry.includes('lastLogin<='))!;
    const release = holdRead(line);
    await act(async () => { more().click(); });
    expect(more().disabled).toBe(true);
    as('me', 'coach');
    view.rerender(<AdminInactivePage />);
    await settle();
    await waitFor(() => expect(more().disabled).toBe(false));
    await act(async () => { release(); });
    expect(more().disabled).toBe(false);
  });
});
