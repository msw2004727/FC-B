// 賽事子頁返回鍵不再 route(上一層) 多推一筆（back-nav 卡）：人員頁、指派頁、我的場次、邀請接受頁。
// 有上一頁就 history.back，直開（歷史起點）才取代成預設頁；用 LocationProvider＋Router 跑 jsdom 真歷史。

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import type { JSX } from 'preact';
import { LocationProvider, Route, Router, useLocation } from 'preact-iso';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { markHistoryRoot } from '@/core/back-guard';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { loadCompetitionsDict } from '../i18n';
import { createFakeCpRepo } from '../testing/fake-cp-repo';
import { competition, hostActor, idleActions, memberActor } from '../testing/screen-fixtures';
import InviteAcceptPage from './InviteAcceptPage';
import ScorerMatchesPage from './ScorerMatchesPage';
import StaffAssignPage from './StaffAssignPage';
import StaffPage from './StaffPage';

const DETAIL = '/competitions/cup';
const STAFF = `${DETAIL}/staff`;
const ASSIGN = `${STAFF}/assign`;
const MY = `${DETAIL}/my-matches`;
const INVITE = `${DETAIL}/invite`;

function DetailStub(): JSX.Element {
  const { route } = useLocation();
  return (
    <div>
      <h1>賽事詳情</h1>
      <button type="button" onClick={() => route(STAFF)}>人員</button>
      <button type="button" onClick={() => route(MY)}>我的場次</button>
    </div>
  );
}

function env(actor = hostActor): CpInjectedEnv {
  const repo = createFakeCpRepo({
    competitions: [competition({ id: 'cup' })],
    staff: { cup: [{ uid: 'uid_host', roles: ['host'] }] },
    assignments: { cup: [{ uid: 'uid_host', roles: ['host'], matchIds: [], expiresAt: null, memberNo: 1 }] },
    matches: { cup: [] },
  });
  return { actor, repo, actions: idleActions() };
}

function mount(value: CpInjectedEnv) {
  return render(
    <CpEnvProvider value={value}>
      <LocationProvider>
        <Router>
          <Route path="/competitions/:cid" component={DetailStub} />
          <Route path="/competitions/:cid/staff" component={StaffPage} />
          <Route path="/competitions/:cid/staff/assign" component={StaffAssignPage} />
          <Route path="/competitions/:cid/my-matches" component={ScorerMatchesPage} />
          <Route path="/competitions/:cid/invite" component={InviteAcceptPage} />
        </Router>
      </LocationProvider>
    </CpEnvProvider>,
  );
}

const onDetail = async () => {
  await screen.findByRole('heading', { level: 1, name: '賽事詳情' });
  expect(location.pathname).toBe(DETAIL);
};
const onPage = async (path: string) => {
  await waitFor(() => expect(location.pathname).toBe(path));
  return screen.findByRole('button', { name: '返回' });
};
const isRoot = () => (history.state as Record<string, unknown> | null)?.['__fcbRoot'] === true;

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

beforeEach(() => {
  history.pushState(null, '', '/');
});

afterEach(() => {
  cleanup();
  history.replaceState(null, '', '/');
});

describe('賽事子頁返回鍵', () => {
  it('詳情 → 人員頁：「<」退回詳情，不多推一筆', async () => {
    history.replaceState(null, '', DETAIL);
    markHistoryRoot();
    mount(env());
    await onDetail();
    fireEvent.click(screen.getByRole('button', { name: '人員' }));
    const back = await onPage(STAFF);
    const before = history.length;
    fireEvent.click(back);
    await onDetail();
    expect(history.length).toBe(before);
    expect(isRoot()).toBe(true);
  });

  it('詳情 → 人員 → 指派：「<」回人員頁，人員頁「<」回詳情（不在人員頁與指派頁之間循環）', async () => {
    history.replaceState(null, '', DETAIL);
    markHistoryRoot();
    mount(env());
    await onDetail();
    fireEvent.click(screen.getByRole('button', { name: '人員' }));
    await onPage(STAFF);
    history.pushState(null, '', ASSIGN);
    dispatchEvent(new PopStateEvent('popstate'));
    const assignBack = await onPage(ASSIGN);
    const before = history.length;
    fireEvent.click(assignBack);
    const staffBack = await onPage(STAFF);
    fireEvent.click(staffBack);
    await onDetail();
    expect(history.length).toBe(before);
  });

  it('直開人員頁（分享連結、沒有上一頁）：「<」取代成詳情，仍是起點', async () => {
    history.replaceState(null, '', STAFF);
    markHistoryRoot();
    mount(env());
    const back = await onPage(STAFF);
    const before = history.length;
    fireEvent.click(back);
    await onDetail();
    expect(history.length).toBe(before);
    expect(isRoot()).toBe(true);
  });

  it('詳情 → 我的場次：「<」退回詳情，不多推一筆', async () => {
    history.replaceState(null, '', DETAIL);
    markHistoryRoot();
    mount(env(memberActor));
    await onDetail();
    fireEvent.click(screen.getByRole('button', { name: '我的場次' }));
    const back = await onPage(MY);
    const before = history.length;
    fireEvent.click(back);
    await onDetail();
    expect(history.length).toBe(before);
  });

  it('直開邀請頁（沒有邀請碼）：「<」取代成詳情，仍是起點', async () => {
    history.replaceState(null, '', INVITE);
    markHistoryRoot();
    mount(env(memberActor));
    const back = await onPage(INVITE);
    const before = history.length;
    fireEvent.click(back);
    await onDetail();
    expect(history.length).toBe(before);
    expect(isRoot()).toBe(true);
  });
});
