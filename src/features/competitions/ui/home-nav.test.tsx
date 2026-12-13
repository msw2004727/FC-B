// 子頁頭「回賽事首頁」房子鈕（CpFrame、S4bFrame）：走過的紀錄裡有這場賽事的詳情頁，就 history.go(-n) 退回去，
// 不再 route() 多推一筆（原 bug：推一筆詳情頁後，按瀏覽器／LINE 返回又回到子頁，離不開賽事）。
// 用 LocationProvider＋Router 跑 jsdom 真歷史；換頁追蹤跟 App 一樣在每次 url 變動時呼叫 trackHistoryEntry。

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import type { JSX } from 'preact';
import { useEffect } from 'preact/hooks';
import { LocationProvider, Route, Router, useLocation } from 'preact-iso';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCurrentLocale } from '@/i18n/i18n';
import { HISTORY_IDX_KEY, _resetHistoryTrackForTest, markHistoryRoot, trackHistoryEntry, visitedPaths } from '@/core/back-guard';
import { loadCompetitionsDict } from '../i18n';
import { S4bFrame } from '../step4b/ui';
import { CpFrame, goCpPath } from './shell';

const LIST = '/tournaments';
const DETAIL = '/competitions/cup';
const STAFF = `${DETAIL}/staff`;
const ASSIGN = `${STAFF}/assign`;

function Tracker(): null {
  const { url, path } = useLocation();
  useEffect(() => trackHistoryEntry(path || '/'), [url]);
  return null;
}

function Go({ to, label }: { to: string; label: string }): JSX.Element {
  const { route } = useLocation();
  return <button type="button" onClick={() => route(to)}>{label}</button>;
}

const ListStub = () => <div><h1>賽事列表</h1><Go to={DETAIL} label="進賽事" /></div>;
const DetailStub = () => <div><h1>賽事詳情</h1><Go to={STAFF} label="人員" /></div>;
const StaffStub = () => <CpFrame title="人員"><Go to={ASSIGN} label="指派" /></CpFrame>;
function AssignStub(): JSX.Element {
  const { route } = useLocation();
  return (
    <S4bFrame title="指派" screen="staff-assign">
      <button type="button" onClick={() => goCpPath(route, 'cup', STAFF)}>回人員</button>
    </S4bFrame>
  );
}

function mount() {
  return render(
    <LocationProvider>
      <Tracker />
      <Router>
        <Route path={LIST} component={ListStub} />
        <Route path="/competitions/:cid" component={DetailStub} />
        <Route path="/competitions/:cid/staff" component={StaffStub} />
        <Route path="/competitions/:cid/staff/assign" component={AssignStub} />
      </Router>
    </LocationProvider>,
  );
}

const heading = (name: string) => screen.findByRole('heading', { level: 1, name });
const homeButton = () => document.querySelector('.cps-home') as HTMLButtonElement;

beforeAll(async () => {
  await loadCompetitionsDict(getCurrentLocale());
});

beforeEach(() => {
  // 模擬重新開站：jsdom 的歷史跨案累積，先推一筆砍掉前一案留下的前進紀錄，目前這筆才是最後一筆。
  history.pushState(null, '', '/');
  _resetHistoryTrackForTest();
});

afterEach(() => {
  cleanup();
  history.replaceState(null, '', '/');
});

describe('房子鈕退回賽事首頁', () => {
  it('列表 → 詳情 → 人員 → 指派：房子退兩筆回詳情、不多推；再按瀏覽器返回就離開賽事回列表', async () => {
    history.replaceState(null, '', LIST);
    markHistoryRoot();
    mount();
    await heading('賽事列表');
    fireEvent.click(screen.getByRole('button', { name: '進賽事' }));
    await heading('賽事詳情');
    fireEvent.click(screen.getByRole('button', { name: '人員' }));
    await heading('人員');
    fireEvent.click(screen.getByRole('button', { name: '指派' }));
    await heading('指派');
    const lengthAtAssign = history.length;

    fireEvent.click(homeButton());
    await heading('賽事詳情');
    expect(location.pathname).toBe(DETAIL);
    expect(history.length).toBe(lengthAtAssign);

    history.back();
    await heading('賽事列表');
    expect(location.pathname).toBe(LIST);
  });

  it('goCpPath 指定去處（記分頁「回我的場次」同一支）：退到最近那筆，不多推', async () => {
    history.replaceState(null, '', DETAIL);
    markHistoryRoot();
    mount();
    await heading('賽事詳情');
    fireEvent.click(screen.getByRole('button', { name: '人員' }));
    await heading('人員');
    fireEvent.click(screen.getByRole('button', { name: '指派' }));
    await heading('指派');
    const before = history.length;
    fireEvent.click(screen.getByRole('button', { name: '回人員' }));
    await heading('人員');
    expect(location.pathname).toBe(STAFF);
    expect(history.length).toBe(before);
  });

  it('CpFrame 房子：人員頁退一筆回詳情', async () => {
    history.replaceState(null, '', DETAIL);
    markHistoryRoot();
    mount();
    await heading('賽事詳情');
    fireEvent.click(screen.getByRole('button', { name: '人員' }));
    await heading('人員');
    const before = history.length;
    fireEvent.click(homeButton());
    await heading('賽事詳情');
    expect(history.length).toBe(before);
    // 詳情頁就是起點：之後的頁內返回不會再往回退
    expect((history.state as Record<string, unknown> | null)?.['__fcbRoot']).toBe(true);
  });

  it('直接開子頁（分享連結、沒有上一頁）：房子取代成詳情頁，仍是起點', async () => {
    history.replaceState(null, '', ASSIGN);
    markHistoryRoot();
    mount();
    await heading('指派');
    const before = history.length;
    fireEvent.click(homeButton());
    await heading('賽事詳情');
    expect(location.pathname).toBe(DETAIL);
    expect(history.length).toBe(before);
    expect((history.state as Record<string, unknown> | null)?.['__fcbRoot']).toBe(true);
  });

  it('從賽事以外的頁直接進子頁（中間沒有詳情頁）：照舊往前導到詳情頁', async () => {
    history.replaceState(null, '', LIST);
    markHistoryRoot();
    mount();
    await heading('賽事列表');
    history.pushState(null, '', STAFF);
    dispatchEvent(new PopStateEvent('popstate'));
    await heading('人員');
    const before = history.length;
    fireEvent.click(homeButton());
    await heading('賽事詳情');
    await waitFor(() => expect(history.length).toBe(before + 1));
  });
});

describe('房子鈕 go 之後的保險（顧問 §3.1655）', () => {
  /** 列表 → 詳情 → 人員 → 指派，回傳指派頁的位置編號。 */
  async function walkToAssign(startState?: Record<string, unknown>): Promise<number> {
    history.replaceState(startState ?? null, '', LIST);
    if (!startState) markHistoryRoot();
    mount();
    await heading('賽事列表');
    fireEvent.click(screen.getByRole('button', { name: '進賽事' }));
    await heading('賽事詳情');
    fireEvent.click(screen.getByRole('button', { name: '人員' }));
    await heading('人員');
    fireEvent.click(screen.getByRole('button', { name: '指派' }));
    await heading('指派');
    return (history.state as Record<string, unknown>)[HISTORY_IDX_KEY] as number;
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('步數算多一格（退到列表）：落點不是詳情就把落點取代成詳情，長度不變、監聽拆掉', async () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const at = await walkToAssign();
    visitedPaths[at - 3] = DETAIL; // 假裝詳情在列表那格
    visitedPaths[at - 2] = STAFF;
    const before = history.length;
    fireEvent.click(homeButton());
    await heading('賽事詳情');
    await waitFor(() => expect(location.pathname).toBe(DETAIL));
    expect(history.length).toBe(before);
    // 落點那筆原本的編號留著
    expect((history.state as Record<string, unknown>)[HISTORY_IDX_KEY]).toBe(at - 3);
    const settle = add.mock.calls.filter(([type]) => type === 'popstate').slice(-1)[0]?.[1];
    expect(typeof settle).toBe('function');
    expect(remove.mock.calls.some(([type, fn]) => type === 'popstate' && fn === settle)).toBe(true);
  });

  it('步數算少一格（停在人員頁）：取代成詳情', async () => {
    const at = await walkToAssign();
    visitedPaths[at - 1] = DETAIL; // 假裝詳情在人員那格
    const before = history.length;
    fireEvent.click(homeButton());
    await heading('賽事詳情');
    await waitFor(() => expect(location.pathname).toBe(DETAIL));
    expect(history.length).toBe(before);
    expect((history.state as Record<string, unknown>)[HISTORY_IDX_KEY]).toBe(at - 1);
  });

  it('go 沒生效（沒有 popstate）：逾時後把目前這筆取代成詳情，不多推', async () => {
    await walkToAssign();
    const go = vi.spyOn(history, 'go').mockImplementation(() => undefined);
    const before = history.length;
    fireEvent.click(homeButton());
    expect(go).toHaveBeenCalledWith(-2);
    expect(location.pathname).toBe(ASSIGN);
    await heading('賽事詳情');
    await waitFor(() => expect(location.pathname).toBe(DETAIL), { timeout: 2000 });
    expect(history.length).toBe(before);
  });

  it('連點房子鈕：退回中再按略過，只送出一次 history.go（顧問 §3.1658）', async () => {
    await walkToAssign();
    const go = vi.spyOn(history, 'go');
    const before = history.length;
    fireEvent.click(homeButton());
    fireEvent.click(homeButton());
    expect(go).toHaveBeenCalledTimes(1);
    expect(go).toHaveBeenCalledWith(-2);
    await heading('賽事詳情');
    await waitFor(() => expect(location.pathname).toBe(DETAIL));
    expect(history.length).toBe(before);
  });

  it('落點是 LINE 首頁哨兵：取代成詳情後拿掉 sentinel，保留位置編號與起點標記（顧問 §3.1658）', async () => {
    const at = await walkToAssign({ source: 'sportshub', sentinel: true, __fcbRoot: true });
    visitedPaths[at - 3] = DETAIL; // 假裝詳情在哨兵那格，go 會退到哨兵
    visitedPaths[at - 2] = STAFF;
    fireEvent.click(homeButton());
    await heading('賽事詳情');
    await waitFor(() => expect(location.pathname).toBe(DETAIL));
    const state = history.state as Record<string, unknown>;
    expect(state['sentinel']).toBeUndefined();
    expect(state[HISTORY_IDX_KEY]).toBe(at - 3);
    expect(state['__fcbRoot']).toBe(true);
  });
});
