// back-nav 卡（顧問 §3.1655 第 5 項）實走用：正式子頁＋記憶體假資料，跟 App 一樣開站時 initBackGuard、每次換頁 trackHistoryEntry。
// 不連 Firestore、不呼叫 Functions（動作全是假的）。?start=<路徑> 當作開站網址（預設賽事詳情）。
// 詳情頁用替身（只放「人員」「我的場次」兩顆導頁鈕），子頁都是正式頁面。
import { render } from 'preact';
import type { JSX } from 'preact';
import { useEffect } from 'preact/hooks';
import { LocationProvider, Route, Router, useLocation, useRoute } from 'preact-iso';
import '../styles/legacy-vars.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '@/styles/category-tokens.css';
import '@/ui/app-shell.css';
import { initBackGuard, trackHistoryEntry } from '@/core/back-guard';
import { setLocale } from '@/i18n/i18n';
import { AppConfirmHost } from '@/ui/AppConfirm';
import { ToastHost } from '@/ui/ToastHost';
import type { MatchDoc } from '@/features/competitions/data/types';
import { CpEnvProvider, type CpInjectedEnv } from '@/features/competitions/env';
import { taipeiMs } from '@/features/competitions/format';
import { loadCompetitionsDict } from '@/features/competitions/i18n';
import { MemoryActionLog } from '@/features/competitions/live/data/action-log';
import type { ScoringBackend } from '@/features/competitions/live/data/live-repo';
import { memorySidStore } from '@/features/competitions/live/data/sid';
import type { ServerMatch } from '@/features/competitions/live/data/types';
import ScorerMatchesPage from '@/features/competitions/pages/ScorerMatchesPage';
import { ScoringScreen } from '@/features/competitions/pages/ScoringPage';
import StaffAssignPage from '@/features/competitions/pages/StaffAssignPage';
import StaffPage from '@/features/competitions/pages/StaffPage';
import { createFakeCpRepo } from '@/features/competitions/testing/fake-cp-repo';
import { competition, hostActor, idleActions } from '@/features/competitions/testing/screen-fixtures';

const params = new URLSearchParams(location.search);
const start = params.get('start') || '/competitions/cup';
const as = params.get('as') === 'scorer' ? 'scorer' : 'host';
history.replaceState(null, '', start);

function match(id: string): MatchDoc {
  return {
    id, divisionId: 'dv_1', stageId: 'group', groupId: 'A', round: 1, matchNo: 1, label: null, matchKey: null,
    kickoffAt: taipeiMs(2027, 1, 9, 9, 0), venueIdx: 0, venueName: '1號場',
    home: { teamId: 'en_h', name: '雷霆隊' }, away: { teamId: 'en_a', name: '海風隊' }, teamIds: ['en_h', 'en_a'],
    score: { home: 0, away: 0 }, penaltyScore: null, status: 'scheduled', rev: 0, resetRev: 0, lock: { locked: false },
    clockBase: { startedAt: null, pausedSec: 0, running: false, period: 'pre' }, finishedAt: null, confirmedAt: null,
    walkoverSide: null, result: null, resultSource: null, updatedAt: null, cancelReason: null, cancelledAt: null,
  };
}

const actor = as === 'scorer' ? { ...hostActor, uid: 'uid_a', displayName: '記分示範' } : hostActor;
const env: CpInjectedEnv = {
  actor,
  repo: createFakeCpRepo({
    competitions: [competition({ id: 'cup', endedAt: null })],
    staff: { cup: [{ uid: 'uid_host', roles: ['host'] }] },
    assignments: { cup: [
      { uid: 'uid_host', roles: ['host'], matchIds: ['mt_1'], expiresAt: null, memberNo: 1 },
      { uid: 'uid_a', roles: ['scorer'], matchIds: ['mt_1'], expiresAt: null, memberNo: 3 },
    ] },
    matches: { cup: [match('mt_1')] },
  }),
  actions: { ...idleActions(), assignStaff: async () => ({}) },
  now: taipeiMs(2027, 1, 9, 8, 0),
};

function scoringBackend(): ScoringBackend {
  const m: ServerMatch = {
    id: 'mt_1', status: 'scheduled', rev: 0, resetRev: 0, score: { home: 0, away: 0 }, lock: { locked: false },
    clockBase: { startedAt: null, pausedSec: 0, running: false, period: 'pre' }, finishedAt: null,
    home: { teamId: 'en_h', name: '雷霆隊', logo: null }, away: { teamId: 'en_a', name: '海風隊', logo: null },
    divisionId: 'dv_1', penaltyScore: null,
  };
  return {
    port: {
      async commit() {}, async loadServer() { return { match: m, control: null }; },
      async loadTimelineFrom() { return { events: [], pending: false }; }, knownEvents: () => [], async takeover() {},
    },
    // 記分員、但這場沒指派：畫面停在「沒有記分權限」＋「回我的場次」，用來走返回。
    async open() {
      return { match: m, control: null, events: [], home: [], away: [], staffRoles: ['scorer'], matchIds: [], expiresAt: null, setVisible() {}, stop() {} };
    },
  } as unknown as ScoringBackend;
}

function Score(): JSX.Element {
  const { params: p } = useRoute();
  return (
    <ScoringScreen
      cid={p?.cid ?? ''}
      mtId={p?.mtId ?? ''}
      nowMs={env.now}
      deps={{
        uid: actor.uid ?? '', backend: scoringBackend(), log: new MemoryActionLog(), sids: memorySidStore(), now: () => env.now ?? 0,
        locks: null, channel: null, wakeRequest: async () => ({ async release() {} }), tick: false,
        online: () => true, watchOnline: () => () => {}, watchVisible: () => () => {}, visible: () => true,
      }}
    />
  );
}

function Detail(): JSX.Element {
  const { route } = useLocation();
  return (
    <div class="cps-root">
      <h1>賽事詳情（替身）</h1>
      <button type="button" onClick={() => route('/competitions/cup/staff')}>人員</button>
      <button type="button" onClick={() => route('/competitions/cup/my-matches')}>我的場次</button>
    </div>
  );
}

function Shell(): JSX.Element {
  const { url, path } = useLocation();
  useEffect(() => initBackGuard(), []);
  useEffect(() => trackHistoryEntry(path || '/'), [url]);
  return (
    <Router>
      <Route path="/" component={() => <h1>首頁（哨兵）</h1>} />
      <Route path="/competitions/:cid" component={Detail} />
      <Route path="/competitions/:cid/staff" component={StaffPage} />
      <Route path="/competitions/:cid/staff/assign" component={StaffAssignPage} />
      <Route path="/competitions/:cid/my-matches" component={ScorerMatchesPage} />
      <Route path="/competitions/:cid/matches/:mtId/score" component={Score} />
    </Router>
  );
}

void (async () => {
  await setLocale('zh-TW');
  await loadCompetitionsDict('zh-TW');
  render(
    <CpEnvProvider value={env}>
      <LocationProvider>
        <Shell />
      </LocationProvider>
      <AppConfirmHost />
      <ToastHost />
    </CpEnvProvider>,
    document.getElementById('app')!,
  );
  (window as unknown as { __CPS_READY: boolean }).__CPS_READY = true;
})();
