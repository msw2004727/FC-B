// 抽屜「賽事管理」預覽（站長第 6 項）：正式元件＋記憶體假資料。不連 Firestore、不呼叫 Functions。
// ?screen= ?theme=light|dark。畫完設 window.__CPM_READY。只供預覽截圖（dev-harness/vite.cp-list.config.ts）。
import { render } from 'preact';
import type { ComponentChildren } from 'preact';
import { LocationProvider } from 'preact-iso';
import '../styles/legacy-vars.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/legacy/base.css';
import '../styles/legacy/layout.css';
import '../styles/legacy-body-state.css';
import '../styles/legacy-line-height.css';
import '@/ui/app-shell.css';
import { setLocale } from '@/i18n/i18n';
import { AppConfirmHost } from '@/ui/AppConfirm';
import { ToastHost } from '@/ui/ToastHost';
import { SideDrawer } from '@/ui/SideDrawer';
import type { RouteAccessContext } from '@/core/feature-types';
import type { ViewerView } from '@/features/profile/data/viewer';
import { CpEnvProvider, type CpInjectedEnv } from '@/features/competitions/env';
import { createFakeCpRepo } from '@/features/competitions/testing/fake-cp-repo';
import { NOW, competition, idleActions, memberActor } from '@/features/competitions/testing/screen-fixtures';
import { summaryShardIdOf } from '@/features/competitions/data/schedule-load';
import { taipeiMs } from '@/features/competitions/format';
import type { CompetitionDoc, CpMineItem, SummaryEntry } from '@/features/competitions/data/types';
import type { CplState } from './cp-list-fakes/state';
import TournamentsPage from '@/features/tournaments/pages/TournamentsPage';
import { EXTRA_SCREENS, extraBoot } from './cp-manage-extra';

const params = new URLSearchParams(location.search);
const screenName = params.get('screen') || 'tab';
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.setAttribute('data-theme', theme);
const win = window as unknown as { __CPM_READY?: boolean; __CPM_ERROR?: string; __CPL: CplState };

// ── 抽屜三種身分 ──
const ADMIN_CODES = /^(admin\.|activity\.manage\.entry|event\.edit_all|team\.manage\.entry)/;
function access(kind: 'admin' | 'host' | 'player'): RouteAccessContext & { displayName: string; pictureUrl: null } {
  const admin = kind === 'admin';
  return {
    uid: admin ? 'uid_admin' : kind === 'host' ? 'uid_host' : 'uid_player',
    role: admin ? 'admin' : 'user',
    roleLevel: admin ? 4 : 0,
    capabilities: [],
    hasPermission: (code: string) => admin && ADMIN_CODES.test(code) && code !== 'admin.dashboard.entry' && code !== 'admin.notif.entry' && code !== 'admin.announcements.entry' && code !== 'admin.logs.entry' && code !== 'admin.inactive.entry',
    permissionSources: { rolePermissions: admin ? ['admin.repair.event_blocklist'] : [] },
    displayName: admin ? '黃示範' : kind === 'host' ? '王示範' : '林示範',
    pictureUrl: null,
  };
}

function DrawerScreen({ kind }: { kind: 'admin' | 'host' | 'player' }): ComponentChildren {
  const ra = access(kind);
  return (
    <SideDrawer
      open
      onClose={() => undefined}
      user={{ uid: ra.uid!, displayName: ra.displayName, pictureUrl: null }}
      routeAccess={ra}
    />
  );
}

// ── 賽事頁籤（站內）：一般會員林示範 ──
// 公開 3 場；另有 3 場已下架：他個人主辦的（cpMine 只有名稱）、他當球員的（cpMine 只有名稱）、他代表的俱樂部主辦的（listByHostTeam）。
function entry(id: string, k: number, st: SummaryEntry['st']): SummaryEntry {
  return { id, k, st, dv: 'dv', r: 1, no: 1, v: null, h: { id: 'h', n: '主' }, a: { id: 'a', n: '客' }, s: [0, 0], wo: null } as SummaryEntry;
}
const SHARD = summaryShardIdOf(NOW);
const P = { hostType: 'personal', hostTeamId: null, feeNote: null } as const;
const TAB_COMPS: CompetitionDoc[] = [
  competition({ ...P, id: 'live_cup', name: '示範盃五人制足球賽', category: 'cup', regCloseAt: taipeiMs(2026, 12, 1, 23, 59), firstMatchAt: NOW - 3_600_000, lastMatchAt: NOW + 2 * 86_400_000, venues: [{ name: '示範運動公園' }] } as Partial<CompetitionDoc>),
  competition({ ...P, id: 'warm_lg', name: '冬季聯賽', category: 'league', regCloseAt: taipeiMs(2026, 12, 9, 23, 59), firstMatchAt: taipeiMs(2026, 12, 13, 9, 0), lastMatchAt: taipeiMs(2026, 12, 14, 18, 0), venues: [{ name: '河濱足球場' }] } as Partial<CompetitionDoc>),
  competition({ ...P, id: 'rec_fr', name: '新春迎新友誼賽', category: 'friendly', venues: [{ name: '示範國小' }] } as Partial<CompetitionDoc>),
  competition({ ...P, id: 'hid_host', name: '秋季社區盃', category: 'cup', hidden: true, hiddenReason: '賽事資訊不實' } as Partial<CompetitionDoc>),
  competition({ ...P, id: 'hid_play', name: '週末五人制聯賽', category: 'league', hidden: true, hiddenReason: '冒用名義' } as Partial<CompetitionDoc>),
  competition({ id: 'hid_club', name: '示範俱樂部邀請賽', category: 'friendly', hostType: 'club', hostTeamId: 'club_host', hidden: true, hiddenReason: '重複建立', venues: [{ name: '示範運動公園' }] } as Partial<CompetitionDoc>),
];
// hidden 是 6-2 (i) 後端同步進 cpMine 的旗標（改前的程式不認得這欄，照樣出名稱卡）。
const TAB_MINE = [
  { id: 'hid_host', cid: 'hid_host', roles: ['host'], host: true, name: '秋季社區盃', category: 'cup', hidden: true },
  { id: 'hid_play', cid: 'hid_play', roles: ['player'], host: false, name: '週末五人制聯賽', category: 'league', hidden: true },
] as unknown as CpMineItem[];

function tabEnv(): CpInjectedEnv {
  const repo = createFakeCpRepo({
    launch: { isPublic: true, bannedWords: [] },
    competitions: TAB_COMPS,
    summary: { live_cup: [{ id: SHARD, entries: [entry('m1', taipeiMs(2026, 12, 10, 10, 0), 'finished'), entry('m2', taipeiMs(2026, 12, 10, 14, 30), 'scheduled')] }] },
    mine: { uid_member: TAB_MINE },
  });
  const actor = { ...memberActor, repClubs: [{ id: 'club_host', name: '示範俱樂部' }] };
  return { actor, repo, actions: idleActions(), now: NOW } as CpInjectedEnv;
}

function viewer(): ViewerView {
  return {
    uid: 'uid_member', role: 'user', roleLevel: 0, teamIds: new Set(), capabilities: [],
    displayName: '林示範', pictureUrl: null, hasPermission: () => false,
  } as unknown as ViewerView;
}

function hasText(text: string): boolean {
  return (document.body.textContent ?? '').includes(text);
}

async function until(label: string, ready: () => boolean): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < 8000) {
    if (ready()) return;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  throw new Error(`畫面未出現：${label}`);
}

const BASE_SCREENS: Record<string, { view: () => ComponentChildren; ready: () => Promise<void> }> = {
  'drawer-admin': { view: () => <DrawerScreen kind="admin" />, ready: () => until('抽屜', () => hasText('個人數據')) },
  'drawer-host': { view: () => <DrawerScreen kind="host" />, ready: () => until('抽屜', () => hasText('個人數據')) },
  'drawer-player': { view: () => <DrawerScreen kind="player" />, ready: () => until('抽屜', () => hasText('個人數據')) },
  tab: {
    view: () => (
      <CpEnvProvider value={tabEnv()}>
        <div class="ui-app-shell">
          <main class="app-main" style="padding-top:8px;padding-bottom:24px">
            <TournamentsPage />
          </main>
        </div>
      </CpEnvProvider>
    ),
    ready: async () => {
      await until('站內卡', () => hasText('新春迎新友誼賽'));
      await new Promise((r) => setTimeout(r, 600));
    },
  },
};

void start();

async function start(): Promise<void> {
  try {
    win.__CPL = { viewer: viewer(), cards: [], ext: 'ready' };
    localStorage.clear();
    extraBoot(screenName);
    await setLocale('zh-TW');
    const def = BASE_SCREENS[screenName] ?? EXTRA_SCREENS[screenName];
    if (!def) throw new Error(`沒有這個 screen：${screenName}`);
    render(
      <LocationProvider>
        {def.view()}
        <AppConfirmHost />
        <ToastHost />
      </LocationProvider>,
      document.getElementById('app')!,
    );
    await def.ready();
    win.__CPM_READY = true;
  } catch (err) {
    win.__CPM_ERROR = err instanceof Error ? err.message : String(err);
  }
}
