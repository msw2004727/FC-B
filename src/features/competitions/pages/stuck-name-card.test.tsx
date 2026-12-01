// 顧問 §3.1048（第 6 項 P2-2 選甲）：個人主辦「刪到一半被鎖」的賽事（根文件 hidden＋deletingAt），
// 後端鎖定時不扇出 cpMine hidden，頁籤仍有該場的 cpMine 名稱卡（殘留）。這裡證明：
// 主辦點那張殘留卡 → 進詳情頁（走 repo 讀根文件，不是注入 bundle）→ 看到「繼續刪除」→ 續刪呼叫後端。
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { LocationProvider, Route, Router } from 'preact-iso';
import { AppConfirmHost, _resetAppConfirmForTest } from '@/ui/AppConfirm';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { InAppSection } from '../components/InAppSection';
import { loadCompetitionsDict } from '../i18n';
import { createFakeCpRepo } from '../testing/fake-cp-repo';
import { competition, hostActor, idleActions, NOW } from '../testing/screen-fixtures';
import { DELETE_ARM_MS } from '../ui/delete-competition';
import CompetitionDetailPage from './CompetitionDetailPage';

const STUCK_CID = 'cp_stuck';

function setup() {
  const stuck = competition({
    id: STUCK_CID,
    name: '刪到一半的盃',
    hostType: 'personal',
    hostTeamId: null,
    hidden: true,
    hiddenReason: null,
    deletingAt: NOW - 60_000,
  });
  const repo = createFakeCpRepo({
    launch: { isPublic: true, bannedWords: [] },
    competitions: [stuck],
    // 後端鎖定時沒扇出 hidden：cpMine 仍是一般的名稱列
    mine: { [hostActor.uid!]: [{ id: STUCK_CID, cid: STUCK_CID, roles: ['host'], host: true, name: '刪到一半的盃', category: 'league' }] },
    staff: { [STUCK_CID]: [{ uid: hostActor.uid!, roles: ['host'] }] },
  });
  const deleteCompetition = vi.fn(async ({ cid }: { cid: string }) => ({ cid, deleted: true as const }));
  const env: CpInjectedEnv = {
    actor: hostActor,
    repo,
    actions: { ...idleActions(), deleteCompetition },
    now: NOW,
  };
  render(
    <LocationProvider>
      <CpEnvProvider value={env}>
        <Router>
          <Route path="/" component={() => <InAppSection tab="all" active />} />
          <Route path="/competitions/:cid" component={CompetitionDetailPage} />
        </Router>
      </CpEnvProvider>
      <AppConfirmHost />
    </LocationProvider>,
  );
  return { deleteCompetition };
}

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

afterEach(() => {
  cleanup();
  _resetAppConfirmForTest();
  localStorage.clear();
  history.replaceState(null, '', '/');
});

describe('刪到一半被鎖的殘留名稱卡（顧問 §3.1048）', () => {
  it('主辦：頁籤有殘留名稱卡 → 點進詳情頁 → 「繼續刪除」→ 續刪呼叫後端', async () => {
    history.replaceState(null, '', '/');
    const { deleteCompetition } = setup();
    const card = await screen.findByText('刪到一半的盃');
    const link = card.closest('a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe(`/competitions/${STUCK_CID}`);
    fireEvent.click(link);
    await waitFor(() => expect(window.location.pathname).toBe(`/competitions/${STUCK_CID}`));
    // 詳情頁不是錯誤頁或空白頁：讀到根文件，顯示續刪提示與按鈕
    await waitFor(() => expect(document.body.textContent).toContain('刪除沒有完成，請按下方「繼續刪除」'));
    const resume = screen.getAllByRole('button').find((btn) => btn.textContent?.trim() === '繼續刪除');
    expect(resume).toBeTruthy();
    fireEvent.click(resume!);
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('checkbox', { name: '我了解刪除後無法復原' }));
    await new Promise((resolve) => setTimeout(resolve, DELETE_ARM_MS + 100));
    const confirm = within(dialog).getAllByRole('button').find((btn) => btn.textContent?.includes('繼續刪除'));
    fireEvent.click(confirm!);
    await waitFor(() => expect(deleteCompetition).toHaveBeenCalledWith({ cid: STUCK_CID }));
    // 等 onDeleted 整段跑完（waitOverlayReleased 輪詢 history → 換頁回列表）才結束，
    // 否則測試結束拆掉 jsdom 後輪詢讀 history 會丟 Unhandled Rejection（CI 0.20261201a）。
    await waitFor(() => expect(window.location.pathname).toBe('/tournaments'));
  });
});
