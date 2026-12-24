// 俱樂部接賽事數據第二期：真的 TeamDetailV2Header＋「賽事」頁籤（甲版）＋假資料（假名、假 id），不連 Firebase、不登入。
// ?theme=light|dark ?cat=competitive|education|leisure|none ?empty=1 ?incomplete=1 ?guest=1 ?lang=zh-TW|en|ja|ko|th|vi|zh-CN
// 用法：node node_modules/vite/bin/vite.js --config dev-harness/vite.club-hex.config.ts --port 5764 --strictPort --host 127.0.0.1
//       再開 /dev-harness/club-stats-p2.html?...；畫完設 window.__CPS_READY。
import { render } from 'preact';
import type { JSX } from 'preact';
import '../styles/legacy-vars.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/legacy/base.css';
import '../styles/legacy/layout.css';
import '../styles/legacy-line-height.css';
import '@/styles/category-tokens.css';
import '@/ui/app-shell.css';
import '@/features/clubs/legacy/team.css';
import '@/features/clubs/legacy/team-detail-v2.css';
import '@/features/clubs/legacy/team-detail-poster.css';
import { setLocale } from '@/i18n/i18n';
import { TeamDetailV2Header, getTeamDetailCategory, type V2TabDef } from '@/features/clubs/components/legacy/TeamDetailV2Header';
import { TeamCompTab } from '@/features/clubs/components/legacy/TeamCompTab';
import { buildLeaders, clubWinRate, parseClubCompStats } from '@/features/clubs/comp-stats/club-comp-view';
import type { ClubViewer, TeamDoc } from '@/features/clubs/data/types';

const params = new URLSearchParams(location.search);
document.documentElement.setAttribute('data-theme', params.get('theme') === 'dark' ? 'dark' : 'light');
const noop = (): void => undefined;
const cat = (params.get('cat') ?? 'competitive') as 'competitive' | 'education' | 'leisure' | 'none';

const NAMES: Record<typeof cat, string> = {
  competitive: '示範足球俱樂部',
  education: '示範青少年足球學院',
  leisure: '示範週末踢球會',
  none: '示範足球同好會',
};

const TEAM: TeamDoc = {
  id: 'demo-club',
  _docId: 'demo-club',
  name: NAMES[cat],
  type: cat,
  sportTag: 'football',
  region: '臺北市',
  captainUid: 'demo-manager',
  active: true,
} as TeamDoc;

const VIEWER: ClubViewer = { uid: 'demo-me', teamIds: new Set(['demo-club']), hasPermission: () => false };

// 公開投影 clubCompStats/{teamId} 的假文件（形狀同 functions-cp buildProjection 的 pub）
const RAW = params.get('empty') === '1'
  ? { schema: 1, deleted: true }
  : {
    schema: 1,
    club: { comps: 3, mp: 12, w: 7, d: 2, l: 3, gf: 21, ga: 9, cs: 4, champ: 1, best: 1, g: 19, y: 6, r: 1 },
    comps: [
      { cid: 'demo-c1', name: '2026 冬季城市盃', st: 'active', rank: 2, champ: 0, mp: 3, w: 2, d: 1, l: 0, gf: 7, ga: 2, endedMs: null },
      { cid: 'demo-c2', name: '2026 秋季社區聯賽', st: 'ended', rank: 1, champ: 1, mp: 6, w: 4, d: 1, l: 1, gf: 11, ga: 4, endedMs: 1 },
      { cid: 'demo-c3', name: '十月週末五人制邀請賽暨新北市社區交流盃', st: 'ended', rank: 4, champ: 0, mp: 3, w: 1, d: 0, l: 2, gf: 3, ga: 3, endedMs: 1 },
    ],
    active: [{ cid: 'demo-c1', name: '2026 冬季城市盃' }],
    incomplete: params.get('incomplete') === '1' ? 1 : 0,
  };
const STATS = parseClubCompStats(RAW);

// 成員數據 clubCompMembers（只給登入者）＋成員清單的名字（假名）
const MEMBERS = [
  { name: '林小明', stats: { reg: 12, g: 3 } },
  { name: '張志豪', stats: { reg: 10, g: 6 } },
  { name: '李建宏', stats: { reg: 11, g: 1 } },
  { name: '吳家瑋', stats: { reg: 8, g: 5 } },
  { name: '陳教練', stats: {} },
];
const LEADERS = params.get('guest') === '1' ? null : { g: buildLeaders(MEMBERS, 'g'), reg: buildLeaders(MEMBERS, 'reg') };

const CLUB_EVENTS = 2;

function tabsFor(): V2TabDef[] {
  const tabs: V2TabDef[] = [{ key: 'overview', label: '總覽' }];
  if (cat === 'education') tabs.push({ key: 'courses', label: '課程' });
  tabs.push({ key: 'events', label: '活動' }, { key: 'members', label: '成員' });
  tabs.push({ key: 'comp', label: '賽事' });
  return tabs;
}

function Page(): JSX.Element {
  const tabs = tabsFor();
  const competitive = getTeamDetailCategory(TEAM) === 'competitive';
  const rate = clubWinRate(STATS);
  return (
    <div class="legacy-ui">
      <section class="page active td-v2-active" id="page-team-detail">
        <div class="detail-body" id="team-detail-body">
          <div class="td-v2-shell" data-team-id="demo-club" data-cat={getTeamDetailCategory(TEAM)}>
            <TeamDetailV2Header
              team={TEAM}
              viewer={VIEWER}
              canEdit={false}
              primaryAction="leave"
              busy={false}
              memberCount={24}
              eventCount={CLUB_EVENTS + (STATS ? STATS.active.length : 0)}
              compWin={{ show: competitive && rate !== null, rate: rate ?? 0, mp: STATS?.club.mp ?? 0 }}
              tabs={tabs}
              activeTab="comp"
              onBack={noop}
              onContact={noop}
              onInvite={noop}
              onCopyLink={noop}
              onEditAvatar={noop}
              onEditCover={noop}
              imageBusyKind={null}
              onJoin={noop}
              onJoined={noop}
              onJoinPending={noop}
              onLeave={noop}
              onSelectTab={noop}
            />
            <main class="td-v2-content">
              <section class="td-v2-panel td-v2-panel-comp active" data-panel="comp">
                <TeamCompTab stats={STATS} competitive={competitive} football={new URLSearchParams(location.search).get('sport') !== 'other'} leaders={LEADERS} onOpenComp={noop} />
              </section>
            </main>
          </div>
        </div>
      </section>
    </div>
  );
}

async function start(): Promise<void> {
  await setLocale((params.get('lang') ?? 'zh-TW') as Parameters<typeof setLocale>[0]);
  const root = document.getElementById('app');
  if (!root) return;
  render(
    <div class="app-shell ui-app-shell">
      <main class="app-main">
        <Page />
      </main>
    </div>,
    root,
  );
  await new Promise((resolve) => setTimeout(resolve, 400));
  (window as unknown as { __CPS_READY: boolean }).__CPS_READY = true;
}
void start();
