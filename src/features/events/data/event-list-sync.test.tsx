import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/preact';
import { h } from 'preact';
import { getDocs, updateDoc } from 'firebase/firestore';
import type { ViewerView } from '@/features/profile/data/viewer';
import { deleteEventViaCallable } from './event-delete';
import { cancelEvent } from './event-lifecycle';
import { getEventsRepo } from './events-repo';
import { _clearEventsSnapshotForTest, readEventsSnapshot } from './events-snapshot-cache';
import { _resetUseEventsForTest, useEvents, type UseEventsTerminalMode } from './use-events';
import type { EventDoc } from './types';

// 取消／刪除成功後 30 秒內回到活動列表、首頁、俱樂部頁：不可沿用處理前的清單、不可先閃舊狀態、同一場不可出現兩次。
// 真的 useEvents＋events-repo＋本機快照，只換掉 Firestore SDK、登入帳號與 Callable。
const mocks = vi.hoisted(() => ({ callFn: vi.fn() }));
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(), collectionGroup: vi.fn(), query: vi.fn((_base: unknown, ...list: unknown[]) => list),
  where: vi.fn((field: string, _op: string, value: unknown) => ({ field, value })),
  orderBy: vi.fn(), limit: vi.fn(), startAfter: vi.fn(), getDocs: vi.fn(), doc: vi.fn(), getDoc: vi.fn(),
  updateDoc: vi.fn(async () => undefined), setDoc: vi.fn(async () => undefined), serverTimestamp: vi.fn(),
}));
vi.mock('@/data/firebase', async original => ({
  ...(await original<typeof import('@/data/firebase')>()),
  getFirebase: vi.fn(async () => ({ db: {} })), getFirebaseCore: vi.fn(async () => ({ db: {} })),
}));
vi.mock('@/data/auth', async original => ({ ...(await original<typeof import('@/data/auth')>()), getLastKnownAuthUid: () => 'u1' }));
vi.mock('@/data/callables', () => ({ callFn: mocks.callFn }));
vi.mock('@/data/op-log', () => ({ writeOpLog: vi.fn(async () => undefined) }));
vi.mock('./event-change-notify', () => ({ loadEventNotifyRecipientUids: vi.fn(async () => []) }));

const viewer = {
  uid: 'u1', teamIds: new Set<string>(), hasPermission: () => true, roleLevel: 5, role: 'super_admin', displayName: '測試', capabilities: [],
} as unknown as ViewerView;
const event = (id: string, status = 'open'): EventDoc =>
  ({ id: `pub-${id}`, _docId: id, title: id, status, date: '2099/01/01 10:00~12:00', creatorUid: 'u1' }) as unknown as EventDoc;

let server: Map<string, string>;
type Rows = { docs: { id: string; data: () => EventDoc }[]; metadata: { fromCache: boolean } };
function read(constraints: unknown): Rows {
  const statuses = (constraints as { field?: string; value?: string[] }[]).find(c => c?.field === 'status')!.value!;
  return {
    docs: [...server].filter(([, status]) => statuses.includes(status)).map(([id, status]) => ({ id, data: () => event(id, status) })),
    metadata: { fromCache: false },
  };
}
const activeReads = (): number =>
  vi.mocked(getDocs).mock.calls.filter(([q]) => JSON.stringify(q).includes('"open"')).length;

let frames: string[] = [];
function List({ mode = 'preview' }: { mode?: UseEventsTerminalMode }): preact.JSX.Element {
  const { events } = useEvents('u1', { terminalMode: mode });
  const text = events.map(e => `${e._docId}:${e.status}`).sort().join(',');
  frames.push(text);
  return h('p', { 'data-testid': 'p' }, text);
}
async function settle(): Promise<void> {
  await act(async () => { await new Promise<void>(resolve => { setTimeout(resolve, 5); }); });
}
async function openList(mode?: UseEventsTerminalMode): Promise<ReturnType<typeof render>> {
  frames = [];
  const view = render(h(List, { mode }));
  await settle();
  return view;
}
const cancelA = (): Promise<void> => cancelEvent({ event: event('a'), eventDocId: 'a', viewer });

beforeEach(async () => {
  cleanup();
  _resetUseEventsForTest();
  _clearEventsSnapshotForTest();
  server = new Map([['a', 'open'], ['b', 'open']]);
  vi.mocked(getDocs).mockReset().mockImplementation(async q => read(q) as never);
  vi.mocked(updateDoc).mockReset().mockImplementation(async () => { server.set('a', 'cancelled'); });
  mocks.callFn.mockReset().mockImplementation(async () => { server.delete('a'); return { ok: true }; });
  await getEventsRepo().loadEventsStatic({ terminalMode: 'preview', forceTerminalRefresh: true });
});
afterEach(cleanup);

it('列表 → 取消 → 30 秒內回列表：第一個畫面就不是開放中，而且同一場只有一筆', async () => {
  (await openList()).unmount();
  await cancelA();
  const before = activeReads();
  await openList();
  expect(frames.filter(text => text.includes('a:open'))).toEqual([]);
  expect(frames.at(-1)).toBe('a:cancelled,b:open');
  expect(activeReads()).toBe(before + 1);
});

it('取消後本機快照也改成已取消，其他活動與儲存時間不動', async () => {
  (await openList()).unmount();
  const key = 'fcb:events-snapshot:v2';
  const savedAt = JSON.parse(localStorage.getItem(key)!).savedAt;
  await cancelA();
  expect(readEventsSnapshot('u1')!.map(e => `${e._docId}:${e.status}`).sort()).toEqual(['a:cancelled', 'b:open']);
  expect(JSON.parse(localStorage.getItem(key)!).savedAt).toBe(savedAt);
});

it.each(['preview', 'none'] as const)('取消途中有 %s 讀取還沒回來：舊結果不可蓋回，之後再進列表會重讀', async (mode) => {
  (await openList()).unmount();
  const stale = read([{ field: 'status', value: ['open', 'full', 'upcoming'] }]);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await getEventsRepo().loadEventsStatic({ terminalMode: 'none' });
  vi.mocked(getDocs).mockImplementation(async q => {
    if (!JSON.stringify(q).includes('"open"')) return read(q) as never;
    await gate;
    return stale as never;
  });
  const running = getEventsRepo().loadEventsStatic({ terminalMode: mode });
  await settle();
  await cancelA();
  release();
  await running;
  expect(getEventsRepo().getSnapshot().active.map(e => e._docId)).toEqual(['b']);
  vi.mocked(getDocs).mockImplementation(async q => read(q) as never);
  const before = activeReads();
  await openList();
  expect(frames.at(-1)).toBe('a:cancelled,b:open');
  expect(activeReads()).toBe(before + 1);
});

it('首頁（只讀進行中）與俱樂部頁（沿用 30 秒內清單）也不再出現已取消的活動', async () => {
  (await openList('none')).unmount();
  await cancelA();
  await openList('none');
  expect(frames.filter(text => text.includes('a:open'))).toEqual([]);
  await getEventsRepo().loadEventsStatic({ terminalMode: 'none', reuseActiveIfFresh: true });
  expect(getEventsRepo().getSnapshot().active.map(e => e._docId)).toEqual(['b']);
});

it('取消後又重新開放：新的讀取照伺服器顯示開放中', async () => {
  await cancelA();
  server.set('a', 'open');
  await openList();
  expect(frames.at(-1)).toBe('a:open,b:open');
});

it('刪除活動後 30 秒內回列表：第一個畫面就沒有那一場', async () => {
  (await openList()).unmount();
  await deleteEventViaCallable(event('a'));
  await openList();
  expect(frames.filter(text => text.includes('a:'))).toEqual([]);
  expect(frames.at(-1)).toBe('b:open');
});

it('歷史清單已載過也會重讀：取消的那場出現在已取消，刪除已結束的那場不再出現', async () => {
  server.set('c', 'ended');
  await getEventsRepo().ensureTerminalEventsLoaded({ mode: 'history', force: true });
  await cancelA();
  await openList();
  expect(getEventsRepo().getSnapshot().terminal.map(e => e._docId).sort()).toEqual(['a', 'c']);
  cleanup();
  await getEventsRepo().ensureTerminalEventsLoaded({ mode: 'history', force: true });
  mocks.callFn.mockImplementation(async () => { server.delete('c'); return { ok: true }; });
  await deleteEventViaCallable(event('c', 'ended'));
  expect(getEventsRepo().getSnapshot().terminal.map(e => e._docId)).toEqual(['a']);
  await openList();
  expect(getEventsRepo().getSnapshot().terminal.map(e => e._docId)).toEqual(['a']);
});

it('列表還在讀取時取消並重新進列表：不共用處理前那一輪', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const stale = read([{ field: 'status', value: ['open', 'full', 'upcoming'] }]);
  vi.mocked(getDocs).mockImplementation(async q => {
    if (!JSON.stringify(q).includes('"open"')) return read(q) as never;
    await gate;
    return stale as never;
  });
  getEventsRepo().dropEvent('other'); // 讓這一輪真的去讀
  const first = render(h(List, { mode: 'preview' }));
  await settle();
  first.unmount();
  await cancelA();
  vi.mocked(getDocs).mockImplementation(async q => read(q) as never);
  await openList();
  release();
  await settle();
  expect(frames.at(-1)).toBe('a:cancelled,b:open');
  expect(readEventsSnapshot('u1')!.map(e => `${e._docId}:${e.status}`).sort()).toEqual(['a:cancelled', 'b:open']);
});

it('列表同步這一步自己出錯：取消與刪除照樣算成功', async () => {
  const broken = vi.spyOn(getEventsRepo(), 'dropEvent').mockImplementation(() => { throw new Error('x'); });
  await expect(cancelA()).resolves.toBeUndefined();
  await expect(deleteEventViaCallable(event('a'))).resolves.toEqual({ alreadyDeleted: false });
  broken.mockRestore();
});

it('取消或刪除失敗：清單與沿用都不動', async () => {
  (await openList()).unmount();
  vi.mocked(updateDoc).mockRejectedValue(new Error('offline'));
  mocks.callFn.mockRejectedValue(new Error('offline'));
  const before = activeReads();
  await expect(cancelA()).rejects.toThrow();
  await expect(deleteEventViaCallable(event('a'))).rejects.toThrow();
  await openList();
  await waitFor(() => expect(frames.at(-1)).toBe('a:open,b:open'));
  expect(activeReads()).toBe(before);
});
