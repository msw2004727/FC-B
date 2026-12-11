// 站內搜尋頁：讀取中／讀不到不說「找不到」、空狀態、分類與看全部、已結束收合、黑名單旗標、點結果跳頁、返回鍵。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import type { SearchDoc } from './match';

const state = vi.hoisted(() => ({
  fetchResult: null as unknown,
  gate: null as Promise<void> | null,
  viewer: { uid: null as string | null, authPending: false },
  active: [] as Array<Record<string, unknown>>,
  routes: [] as string[],
  regs: [] as unknown[],
  regCalls: [] as string[],
}));

vi.mock('./search-index-client', async (orig) => ({
  ...(await orig<typeof import('./search-index-client')>()),
  fetchSearchIndex: vi.fn(async () => {
    if (state.gate) await state.gate;
    return state.fetchResult;
  }),
}));
vi.mock('@/features/profile/data/viewer', async (orig) => ({
  ...(await orig<typeof import('@/features/profile/data/viewer')>()),
  useViewer: () => ({ ...(state.viewer as object), roleLevel: 0, permissions: [] }),
}));
vi.mock('@/features/events/data/events-repo', () => ({
  getEventsRepo: () => ({ getSnapshot: () => ({ active: state.active, terminal: [] }) }),
}));
vi.mock('@/features/events/data/viewer-registrations', () => ({
  loadViewerRegistrations: vi.fn(async (_uid: string, docId: string) => {
    state.regCalls.push(docId);
    return state.regs;
  }),
}));
vi.mock('preact-iso', async (orig) => ({
  ...(await orig<typeof import('preact-iso')>()),
  useLocation: () => ({ route: (p: string) => state.routes.push(p), path: '/', url: '/', query: {} }),
}));

import { blockedForViewer, filterBlocked, HomeSearchPage } from './HomeSearchPage';
import { parseRows, RECENT_KEY, writeSearchCache } from './search-index-client';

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
  state.gate = null;
  state.regs = [];
  state.regCalls = [];
});
afterEach(() => cleanup());

describe('HomeSearchPage', () => {
  it('第一次用（沒快取）：索引還沒回來就打字，回來後直接出結果，不顯示找不到', async () => {
    ready();
    let release: () => void = () => undefined;
    state.gate = new Promise<void>((r) => { release = r; });
    const v = render(<HomeSearchPage onClose={() => undefined} onOpenFilter={() => undefined} />);
    await flush();
    type(v.getByRole('searchbox'), '西屯');
    release();
    await flush();
    await flush();
    expect(document.body.textContent).toContain('西屯夜踢一');
    expect(document.body.textContent).not.toContain('找不到');
  });

  it('已有舊快取：正在看結果時背景換新的索引先暫存，不讓畫面跳動', async () => {
    const oldRows = JSON.stringify([['e', 'old1', '西屯舊快取活動', '西屯', [], '2026-12-20', 'open', '', 0, '']]);
    writeSearchCache({ v: 1, builtAt: 'old', fetchedAt: 0, hot: [], syn: [], rows: oldRows } as never);
    ready();
    let release: () => void = () => undefined;
    state.gate = new Promise<void>((r) => { release = r; });
    const v = render(<HomeSearchPage onClose={() => undefined} onOpenFilter={() => undefined} />);
    await flush();
    type(v.getByRole('searchbox'), '西屯');
    expect(document.body.textContent).toContain('西屯舊快取活動');
    release();
    await flush();
    await flush();
    expect(document.body.textContent).toContain('西屯舊快取活動');
    expect(document.body.textContent).not.toContain('西屯夜踢一');
    // 下一次輸入才換成新索引
    type(v.getByRole('searchbox'), '西屯夜');
    await flush();
    expect(document.body.textContent).toContain('西屯夜踢一');
    expect(document.body.textContent).not.toContain('西屯舊快取活動');
  });

  it('沒快取、索引還沒回來就打字、最後讀取失敗：顯示暫時無法搜尋，不說找不到', async () => {
    state.fetchResult = null;
    let release: () => void = () => undefined;
    state.gate = new Promise<void>((r) => { release = r; });
    const v = render(<HomeSearchPage onClose={() => undefined} onOpenFilter={() => undefined} />);
    await flush();
    type(v.getByRole('searchbox'), '西屯');
    expect(document.body.textContent).not.toContain('找不到');
    release();
    await flush();
    await flush();
    expect(document.body.textContent).toContain('暫時無法搜尋');
    expect(document.body.textContent).toContain('用條件找活動');
    expect(document.body.textContent).not.toContain('找不到');
  });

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

  it('黑名單旗標：被擋的登入者只查該場本人報名；有紀錄才顯示，沒報名的場次不查', async () => {
    ready();
    state.viewer = { uid: 'Uviewer', authPending: false };
    state.active = [{ id: 'eb', _docId: 'doc_eb', blockedUids: ['Uviewer'] }];
    state.regs = [{ eventId: 'eb', userId: 'Uviewer', status: 'removed' }];
    const v = render(<HomeSearchPage onClose={() => undefined} onOpenFilter={() => undefined} />);
    await flush();
    await flush();
    type(v.getByRole('searchbox'), '黑名單');
    expect(state.regCalls).toEqual(['doc_eb']);
    expect(document.body.textContent).toContain('西屯黑名單活動');
    cleanup();
    state.regs = [];
    state.regCalls = [];
    const w = render(<HomeSearchPage onClose={() => undefined} onOpenFilter={() => undefined} />);
    await flush();
    await flush();
    type(w.getByRole('searchbox'), '黑名單');
    expect(document.body.textContent).not.toContain('西屯黑名單活動');
    cleanup();
    state.active = [{ id: 'eb', _docId: 'doc_eb', blockedUids: ['Uother'] }];
    state.regCalls = [];
    const x = render(<HomeSearchPage onClose={() => undefined} onOpenFilter={() => undefined} />);
    await flush();
    type(x.getByRole('searchbox'), '黑名單');
    expect(state.regCalls).toEqual([]);
    expect(document.body.textContent).toContain('西屯黑名單活動');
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
  it('被擋但在該場有報名紀錄（含已取消）仍可見；別場的紀錄不算（R-EVT-011 第三態）', () => {
    const ev = { id: 'ce_9', _docId: 'd9', blockedUids: ['Ua'] };
    expect(filterBlocked([b], viewer('Ua'), [ev], [{ eventId: 'ce_9', userId: 'Ua', status: 'cancelled' } as never])).toEqual([b]);
    expect(filterBlocked([b], viewer('Ua'), [ev], [{ eventId: 'ce_8', userId: 'Ua', status: 'confirmed' } as never])).toEqual([]);
  });
  it('blockedForViewer：只挑本人被擋、而且索引帶旗標的場次', () => {
    const evBlocked = { id: 'ce_9', blockedUids: ['Ua'] };
    const evOther = { id: 'ce_1', blockedUids: ['Ua'] };
    expect(blockedForViewer([b, plain], viewer('Ua'), [evBlocked, evOther])).toEqual([evBlocked]);
    expect(blockedForViewer([b], viewer('Ub'), [evBlocked])).toEqual([]);
    expect(blockedForViewer([b], viewer(null), [evBlocked])).toEqual([]);
  });
});
