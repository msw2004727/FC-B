// 站內搜尋頁：讀取中／讀不到不說「找不到」、空狀態、分類與看全部、已結束收合、黑名單旗標、點結果跳頁、返回鍵。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import type { SearchDoc } from './match';

const state = vi.hoisted(() => ({
  fetchResult: null as unknown,
  viewer: { uid: null as string | null, authPending: false },
  active: [] as Array<Record<string, unknown>>,
  routes: [] as string[],
}));

vi.mock('./search-index-client', async (orig) => ({
  ...(await orig<typeof import('./search-index-client')>()),
  fetchSearchIndex: vi.fn(async () => state.fetchResult),
}));
vi.mock('@/features/profile/data/viewer', async (orig) => ({
  ...(await orig<typeof import('@/features/profile/data/viewer')>()),
  useViewer: () => ({ ...(state.viewer as object), roleLevel: 0, permissions: [] }),
}));
vi.mock('@/features/events/data/events-repo', () => ({
  getEventsRepo: () => ({ getSnapshot: () => ({ active: state.active, terminal: [] }) }),
}));
vi.mock('preact-iso', async (orig) => ({
  ...(await orig<typeof import('preact-iso')>()),
  useLocation: () => ({ route: (p: string) => state.routes.push(p), path: '/', url: '/', query: {} }),
}));

import { filterBlocked, HomeSearchPage } from './HomeSearchPage';
import { parseRows, RECENT_KEY } from './search-index-client';

function row(d: SearchDoc): unknown[] {
  const kind = { event: 'e', competition: 'c', club: 'k', venue: 'v' }[d.k];
  return [kind, d.id, d.n, d.p ?? '', d.t ?? [], d.d ?? '', d.s ?? '', d.sp ?? '', d.c ?? 0, d.b ? 'b' : ''];
}
const DOCS: SearchDoc[] = [
  { k: 'event', id: 'e1', n: '西屯夜踢一', p: '西屯足球場', d: '2026-12-10', s: 'open' },
  { k: 'event', id: 'e2', n: '西屯夜踢二', p: '西屯足球場', d: '2026-12-11', s: 'open' },
  { k: 'event', id: 'e3', n: '西屯夜踢三', p: '西屯足球場', d: '2026-12-12', s: 'full' },
  { k: 'event', id: 'e4', n: '西屯夜踢四', p: '西屯足球場', d: '2026-12-13', s: 'open' },
  { k: 'event', id: 'e5', n: '西屯舊活動', p: '西屯足球場', d: '2026-12-03', s: 'ended' },
  { k: 'event', id: 'eb', n: '西屯黑名單活動', p: '西屯足球場', d: '2026-12-14', s: 'open', b: true },
  { k: 'club', id: 't1', n: '西屯 FC', p: '台中市西屯區', c: 48 },
  { k: 'venue', id: 'v1', n: '西屯足球場', p: '台中市西屯區', c: 6 },
];
function ready(docs = DOCS): void {
  const rows = JSON.stringify(docs.map(row));
  state.fetchResult = {
    cache: { v: 1, builtAt: 'x', fetchedAt: Date.now(), hot: ['足球', '西屯'], syn: [], rows },
    // data.docs 用正式解析，和上線行為一致
    data: { builtAt: 'x', fetchedAt: Date.now(), hot: ['足球', '西屯'], syn: [], docs: parseRows(rows) },
  };
}
async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}
function type(el: HTMLElement, value: string): void {
  fireEvent.input(el, { target: { value } });
}

beforeEach(() => {
  localStorage.clear();
  state.viewer = { uid: null, authPending: false };
  state.active = [];
  state.routes = [];
  state.fetchResult = null;
});
afterEach(() => cleanup());

describe('HomeSearchPage', () => {
  it('沒快取又讀不到：顯示暫時無法搜尋與退路，不說找不到', async () => {
    const onFilter = vi.fn();
    const v = render(<HomeSearchPage onClose={() => undefined} onOpenFilter={onFilter} />);
    expect(document.body.querySelector('.busy-spinner')).not.toBeNull();
    await flush();
    expect(document.body.textContent).toContain('暫時無法搜尋');
    expect(document.body.textContent).not.toContain('找不到');
    fireEvent.click(v.getByText('用條件找活動'));
    expect(onFilter).toHaveBeenCalled();
  });

  it('空狀態：最近搜尋與熱門搜尋；清除最近搜尋', async () => {
    ready();
    localStorage.setItem(RECENT_KEY, JSON.stringify(['羽球']));
    await flush();
    const v = render(<HomeSearchPage onClose={() => undefined} onOpenFilter={() => undefined} />);
    await flush();
    expect(document.body.textContent).toContain('最近搜尋');
    expect(document.body.textContent).toContain('熱門搜尋');
    fireEvent.click(v.getByText('清除'));
    expect(document.body.textContent).not.toContain('最近搜尋');
    expect(localStorage.getItem(RECENT_KEY)).toBeNull();
  });

  it('分區先列 3 筆、看全部切到該類；已結束收在最下面', async () => {
    ready();
    await flush();
    const v = render(<HomeSearchPage onClose={() => undefined} onOpenFilter={() => undefined} />);
    await flush();
    type(v.getByRole('searchbox'), '西屯');
    const sections = document.body.querySelectorAll('.hs-section');
    expect(sections[0]?.querySelectorAll('.hs-row')).toHaveLength(3);
    expect(v.getByText('看全部 5 筆')).toBeTruthy();
    expect(document.body.textContent).toContain('已結束 1 筆');
    expect(document.body.textContent).not.toContain('西屯舊活動');
    fireEvent.click(v.getByText('看全部 5 筆'));
    expect(document.body.querySelectorAll('.hs-list--full .hs-row')).toHaveLength(5);
    fireEvent.click(v.getByText('已結束 1 筆'));
    expect(document.body.textContent).toContain('西屯舊活動');
  });

  it('黑名單旗標：訪客看得到；登入者在首頁清單找不到就不顯示', async () => {
    ready();
    await flush();
    const guest = render(<HomeSearchPage onClose={() => undefined} onOpenFilter={() => undefined} />);
    await flush();
    type(guest.getByRole('searchbox'), '黑名單');
    expect(document.body.textContent).toContain('西屯黑名單活動');
    cleanup();
    state.viewer = { uid: 'Uviewer', authPending: false };
    const user = render(<HomeSearchPage onClose={() => undefined} onOpenFilter={() => undefined} />);
    await flush();
    type(user.getByRole('searchbox'), '黑名單');
    expect(document.body.textContent).not.toContain('西屯黑名單活動');
  });

  it('點活動跳詳情並關閉；點場地留在頁內搜活動；記入最近搜尋', async () => {
    ready();
    await flush();
    const onClose = vi.fn();
    const v = render(<HomeSearchPage onClose={onClose} onOpenFilter={() => undefined} />);
    await flush();
    type(v.getByRole('searchbox'), '西屯足球場');
    fireEvent.click(document.body.querySelector('.hs-ico--venue')!.closest('button')!);
    expect(onClose).not.toHaveBeenCalled();
    expect((v.getByRole('searchbox') as HTMLInputElement).value).toBe('西屯足球場');
    fireEvent.click(v.getByText('西屯夜踢一').closest('button')!);
    expect(state.routes).toEqual(['/events/e1']);
    expect(onClose).toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem(RECENT_KEY) || '[]')[0]).toBe('西屯足球場');
  });

  it('找不到：給建議詞與用條件找活動', async () => {
    ready();
    await flush();
    const v = render(<HomeSearchPage onClose={() => undefined} onOpenFilter={() => undefined} />);
    await flush();
    type(v.getByRole('searchbox'), '游泳');
    expect(document.body.textContent).toContain('找不到「游泳」');
    expect(document.body.textContent).toContain('用條件找活動');
  });
});

describe('filterBlocked', () => {
  const b: SearchDoc = { k: 'event', id: 'ce_9', n: '有黑名單', b: true };
  const plain: SearchDoc = { k: 'event', id: 'ce_1', n: '一般' };
  const viewer = (uid: string | null, authPending = false) => ({ uid, authPending, roleLevel: 0, permissions: [] }) as never;
  it('訪客全留；登入還原中當成登入者（保守）', () => {
    expect(filterBlocked([b, plain], viewer(null), [])).toHaveLength(2);
    expect(filterBlocked([b, plain], viewer(null, true), [])).toEqual([plain]);
  });
  it('登入者：首頁清單有且可見才留；被擋則不留', () => {
    expect(filterBlocked([b], viewer('Ua'), [{ id: 'ce_9', blockedUids: ['Ub'] }])).toEqual([b]);
    expect(filterBlocked([b], viewer('Ua'), [{ id: 'ce_9', blockedUids: ['Ua'] }])).toEqual([]);
    expect(filterBlocked([b], viewer('Ua'), [])).toEqual([]);
  });
});
