// 子頁頭「回賽事首頁」房子鈕（CpFrame、S4bFrame）：走過的紀錄裡有這場賽事的詳情頁，就 history.go(-n) 退回去，
// 不再 route() 多推一筆（原 bug：推一筆詳情頁後，按瀏覽器／LINE 返回又回到子頁，離不開賽事）。
// 用 LocationProvider＋Router 跑 jsdom 真歷史；換頁追蹤跟 App 一樣在每次 url 變動時呼叫 trackHistoryEntry。

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import type { JSX } from 'preact';
import { useEffect } from 'preact/hooks';
import { LocationProvider, Route, Router, useLocation } from 'preact-iso';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getCurrentLocale } from '@/i18n/i18n';
import { _resetHistoryTrackForTest, markHistoryRoot, trackHistoryEntry } from '@/core/back-guard';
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
