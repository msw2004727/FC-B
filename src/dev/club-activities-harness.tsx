// 俱樂部頁首數字列與活動清單 harness（站長 12-22 四項的第 1、3、4 項）：真 Header＋真 Panels＋假資料（假名、假 id、示範圖），不連 Firebase、不登入。
// ?theme= ?cat=competitive|education ?tab=events|overview ?mp=0|12 ?load=1（讀取中） ?few=1（賽事讀不到，只列名稱） ?empty=1 ?lang=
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
import '@/features/clubs/legacy/team-form.css';
// 正式打包的順序：team-theme 是共用檔，排在 teams-glass 之前
import '@/features/clubs/legacy/team-theme.css';
import '@/features/clubs/legacy/teams-glass.css';
import '@/features/clubs/legacy/team-detail-v2.css';
import '@/features/clubs/legacy/team-detail-poster.css';
import { buildTeamThemeVars } from '@/features/clubs/data/team-theme-palette';
import { LegacyTeamCard } from '@/features/clubs/components/legacy/LegacyTeamCard';
import { setLocale } from '@/i18n/i18n';
import { addTaipeiDays, formatTaipei, taipeiStartOfDay } from '@/core/taipei-time';
import { TeamDetailV2Header, type V2TabDef, type V2TabKey } from '@/features/clubs/components/legacy/TeamDetailV2Header';
import { TeamDetailV2Panels } from '@/features/clubs/components/legacy/TeamDetailV2Panels';
import { useClubCompRows } from '@/features/clubs/components/legacy/use-club-comp-rows';
import type { ClubCompStats } from '@/features/clubs/comp-stats/club-comp-view';
import { getCompetitionsRepo } from '@/features/competitions/data/cp-repo';
import type { CompetitionDoc } from '@/features/competitions/data/types';
import type { EventDoc } from '@/features/events/data/types';
import type { ClubViewer, TeamDoc } from '@/features/clubs/data/types';
import type { Locale } from '@/i18n/locales';

const q = new URLSearchParams(location.search);
document.documentElement.setAttribute('data-theme', q.get('theme') === 'dark' ? 'dark' : 'light');
// 正式站由全域 load 監聽補 img-loaded（legacy base.css 的 img 預設 opacity:0）；harness 自己補。
document.addEventListener('load', (e) => { if (e.target instanceof HTMLImageElement) e.target.classList.add('img-loaded'); }, true);
const noop = (): void => undefined;
const PHOTO = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 300"><rect width="800" height="300" fill="#2f7d4f"/><circle cx="400" cy="150" r="60" fill="none" stroke="#fff" stroke-width="6"/><path d="M400 0v300" stroke="#fff" stroke-width="6"/></svg>')}`;
const cat = q.get('cat') ?? 'competitive';
const loading = q.get('load') === '1';
// 活動讀取失敗時頁面沒有專屬與團報資料，只剩賽事列。
const failed = q.get('es') === 'error';
const empty = q.get('empty') === '1';
const mp = Number(q.get('mp') ?? 0);
const activeTab = (q.get('tab') ?? 'events') as V2TabKey;

// ?color=RRGGBB 主題色；?photo=1 有隊徽與封面；?scene=lobby 大廳卡片
const color = q.get('color') ? `#${q.get('color')}` : null;
const vars = buildTeamThemeVars(color);
const TEAM = { id: 'demo-club', _docId: 'demo-club', name: cat === 'education' ? '示範足球學院' : '示範足球俱樂部', type: cat, sportTag: 'football', region: '臺北市', captainUid: 'demo-c', members: 24, active: true, themeColor: color,
  ...(q.get('photo') === '1' ? { avatarUrl: `${location.origin}/dev-harness/club-crest-crest.svg`, image: `${location.origin}/dev-harness/club-activities-photo.svg` } : {}) } as unknown as TeamDoc;
const VIEWER: ClubViewer = { uid: 'demo-me', teamIds: new Set(['demo-club']), hasPermission: () => false };
const TABS: V2TabDef[] = [
  { key: 'overview', label: '總覽' },
  ...(cat === 'education' ? [{ key: 'courses' as const, label: '課程' }] : []),
  { key: 'events', label: '活動' }, { key: 'members', label: '成員' }, { key: 'comp', label: '賽事' },
];
const day0 = taipeiStartOfDay(Date.now()) as number;
const at = (d: number): number => addTaipeiDays(day0, d) as number;
const ev = (id: string, title: string, d: number, time: string, loc: string, cur: number, max: number, image = ''): EventDoc => ({
  id, title, date: `${formatTaipei(at(d), 'YYYY/MM/DD')} ${time}`, location: loc, current: cur, realCurrent: cur, max, status: 'open', image,
} as unknown as EventDoc);
// 活動圖只收 http(s) 網址，用本機示範圖檔。
const LOCAL = `${location.origin}/dev-harness/club-activities-photo.svg`;
const OWN = empty || failed ? [] : [ev('e1', '週三隊內練習', 1, '19:30~21:30', '示範運動公園', 14, 20, LOCAL), ev('e2', '月底友誼練習賽', 6, '18:00~20:00', '示範河濱球場', 9, 22)];
const GROUP = empty || failed ? [] : [ev('g1', '週末七人制臨打', 3, '15:00~17:00', '示範國中操場', 18, 21, LOCAL)];
const HOUR = 3_600_000;
const comp = (name: string, over: Partial<CompetitionDoc>): CompetitionDoc => ({
  name, status: 'published', visibility: 'public', hidden: false, endedAt: null, venues: [{ name: '示範足球場' }], cover: { url: PHOTO, thumb: PHOTO },
  firstMatchAt: at(4) + 9 * HOUR, lastMatchAt: at(5), ...over,
}) as unknown as CompetitionDoc;
const DOCS: Record<string, CompetitionDoc> = {
  c1: comp('2026 冬季城市盃', {}),
  c2: comp('示範聯賽第三季', { cover: null, firstMatchAt: at(-7), lastMatchAt: at(20) }),
  c3: comp('北區青年邀請賽暨年度總決賽', { status: 'postponed', firstMatchAt: at(9), lastMatchAt: at(9) }),
};
getCompetitionsRepo().getCompetition = async (cid: string) => {
  if (q.get('few') === '1' || cid === 'c4') throw new Error('demo');
  return DOCS[cid] ?? null;
};
const STATS = loading ? null : {
  club: { comps: 4, mp, w: 7, d: 2, l: 3, gf: 20, ga: 11, cs: 4, champ: 0, best: 2, y: 3, r: 0 }, comps: [], incomplete: false,
  active: empty ? [] : [{ cid: 'c1', name: '2026 冬季城市盃' }, { cid: 'c2', name: '示範聯賽第三季' }, { cid: 'c3', name: '北區青年邀請賽' }, { cid: 'c4', name: '只讀到名稱的賽事' }],
} as unknown as ClubCompStats;

function App(): JSX.Element {
  const { rows, loadDocs } = useClubCompRows(STATS);
  return (
    <div class="legacy-ui">
      <section class="page active td-v2-active" id="page-team-detail">
        <div class="detail-body" id="team-detail-body">
          <div class={`td-v2-shell${vars ? ' has-theme' : ''}`} data-team-id="demo-club" data-cat={cat} style={vars ?? undefined}>
            <TeamDetailV2Header
              team={TEAM} viewer={VIEWER} canEdit={false} primaryAction="leave" busy={false} memberCount={24}
              eventCount={OWN.length + GROUP.length + rows.length}
              compWin={{ show: cat === 'competitive', rate: mp > 0 && !loading ? 58 : null, mp, ready: !loading }}
              courseCount={cat === 'education' ? (loading ? null : 3) : undefined}
              tabs={TABS} activeTab={activeTab}
              onBack={noop} onContact={noop} onInvite={noop} onCopyLink={noop} onEditAvatar={noop} onEditCover={noop}
              imageBusyKind={null} onJoin={noop} onJoined={noop} onJoinPending={noop} onLeave={noop} onSelectTab={noop}
            />
            <TeamDetailV2Panels
              team={TEAM} activeTab={activeTab} tabKeys={new Set<V2TabKey>(['overview', 'events', 'comp'])} roster={[]} membersStatus="guest"
              events={OWN} groupEvents={GROUP} compRows={rows} onNeedCompDocs={loadDocs} eventsStatus={(q.get('es') ?? 'ready') as 'ready' | 'error'} compStats={STATS} competitive={cat === 'competitive'}
              onOpenComp={noop} viewer={VIEWER} onTeamChanged={noop} canCreateEvent onCreateEvent={noop} busy={false}
              onSelectTab={noop} onSelectEvent={noop} onOpenProfile={noop} onRetryMembers={noop} onRetryEvents={noop} onLogin={noop}
            />
          </div>
        </div>
      </section>
    </div>
  );
}

const card = (id: string, name: string, type: string, themeColor: string | null, over: Record<string, unknown> = {}): TeamDoc => ({
  id, _docId: id, name, type, themeColor, sportTag: 'football', region: '臺北市', members: 24, active: true, ...over } as unknown as TeamDoc);
const CREST = { avatarUrl: `${location.origin}/dev-harness/club-crest-crest.svg` };
function Lobby(): JSX.Element {
  return (
    <div class="legacy-ui teams-root"><section class="page active" id="page-teams"><div class="team-grid" id="team-list">
      <LegacyTeamCard team={card('a', '示範紅隊（我的）', 'competitive', '#dc2626', CREST)} onSelect={noop} myRole="captain" />
      <LegacyTeamCard team={card('b', '示範藍隊', 'competitive', '#2563eb', CREST)} onSelect={noop} />
      <LegacyTeamCard team={card('c', '紫色學院', 'education', '#7c3aed')} onSelect={noop} />
      <LegacyTeamCard team={card('d', '黃色俱樂部', 'leisure', '#facc15')} onSelect={noop} />
      <LegacyTeamCard team={card('e', '置頂俱樂部', 'competitive', '#ea580c', { ...CREST, pinned: true })} onSelect={noop} />
      <LegacyTeamCard team={card('f', '光跡俱樂部', 'leisure', '#db2777', { ...CREST, attentionEffectEnabled: true, attentionEffectColor: '#f59e0b' })} onSelect={noop} />
      <LegacyTeamCard team={card('g', '黑色俱樂部', 'none', '#111111', CREST)} onSelect={noop} />
      <LegacyTeamCard team={card('h', '沒設主題色', 'competitive', null, CREST)} onSelect={noop} />
    </div></section></div>
  );
}

void setLocale((q.get('lang') ?? 'zh-TW') as Locale).then(() => {
  render(q.get('scene') === 'lobby' ? <Lobby /> : <App />, document.getElementById('app')!);
  setTimeout(() => { (window as unknown as { __CPS_READY: boolean }).__CPS_READY = true; }, 600);
});
