// 俱樂部隊徽與封面 harness（站長 12-22 第 2 項）：真列表卡＋真頁首＋真表單＋假資料（假名、假 id、示範圖），不登入。
// ?theme= ?scene=list|header|form ?img=both|cover|crest-broken|none ?mode=create|edit ?lang=；圖片網址 https://demo.test/* 由截圖腳本就地回應。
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
import '@/features/clubs/legacy/teams-glass.css';
import '@/features/clubs/legacy/team-detail-v2.css';
import '@/features/clubs/legacy/team-detail-poster.css';
import { setLocale } from '@/i18n/i18n';
import type { Locale } from '@/i18n/locales';
import { LegacyTeamCard } from '@/features/clubs/components/legacy/LegacyTeamCard';
import { TeamDetailV2Header } from '@/features/clubs/components/legacy/TeamDetailV2Header';
import { TeamFormModal } from '@/features/clubs/components/legacy/TeamFormModal';
import type { ClubViewer, TeamDoc } from '@/features/clubs/data/types';

const q = new URLSearchParams(location.search);
document.documentElement.setAttribute('data-theme', q.get('theme') === 'dark' ? 'dark' : 'light');
// 正式站由全域 load 監聽補 img-loaded（legacy base.css 的 img 預設 opacity:0）；harness 自己補。
document.addEventListener('load', (e) => { if (e.target instanceof HTMLImageElement) e.target.classList.add('img-loaded'); }, true);
const noop = (): void => undefined;
const CREST = 'https://demo.test/crest.svg';
const PHOTO = 'https://demo.test/photo.svg';

const IMG: Record<string, Record<string, unknown>> = {
  both: { avatarUrl: CREST, image: PHOTO, imageVariants: { cover: PHOTO, card: PHOTO } },
  cover: { image: PHOTO },
  'crest-broken': { avatarUrl: 'https://demo.test/missing.svg', image: PHOTO },
  none: {},
};
const team = (img: string, id = 'demo-club', over: Record<string, unknown> = {}): TeamDoc => ({
  id, _docId: id, name: '示範足球俱樂部', type: 'competitive', sportTag: 'football', region: '臺北市', captainUid: 'demo-me', captainName: '示範主席',
  members: 24, active: true, ...IMG[img], ...over,
} as TeamDoc);
const VIEWER: ClubViewer = { uid: 'demo-me', teamIds: new Set(['demo-club']), hasPermission: () => false };

function List(): JSX.Element {
  return (
    <div class="legacy-ui teams-root">
      <section class="page active" id="page-teams">
        <div class="team-grid" id="team-list">
          <LegacyTeamCard team={team('both', 'd1')} onSelect={noop} myRole="captain" />
          <LegacyTeamCard team={team('cover', 'd2', { name: '只有封面的俱樂部', type: 'leisure' })} onSelect={noop} />
          <LegacyTeamCard team={team('crest-broken', 'd3', { name: '隊徽讀不到', type: 'education' })} onSelect={noop} />
          <LegacyTeamCard team={team('none', 'd4', { name: '沒有圖的俱樂部' })} onSelect={noop} />
        </div>
      </section>
    </div>
  );
}

function Header(): JSX.Element {
  return (
    <div class="legacy-ui">
      <section class="page active td-v2-active" id="page-team-detail">
        <div class="detail-body" id="team-detail-body">
          <div class="td-v2-shell" data-team-id="demo-club" data-cat="competitive">
            <TeamDetailV2Header
              team={team(q.get('img') ?? 'both')} viewer={VIEWER} canEdit primaryAction="leave" busy={false} memberCount={24} eventCount={4}
              compWin={{ show: true, rate: 58, mp: 12, ready: true }} tabs={[{ key: 'overview', label: '總覽' }, { key: 'events', label: '活動' }, { key: 'members', label: '成員' }]}
              activeTab="overview" onBack={noop} onContact={noop} onInvite={noop} onCopyLink={noop} onEditAvatar={noop} onEditCover={noop}
              imageBusyKind={null} onJoin={noop} onJoined={noop} onJoinPending={noop} onLeave={noop} onSelectTab={noop}
            />
          </div>
        </div>
      </section>
    </div>
  );
}

async function start(): Promise<void> {
  await setLocale((q.get('lang') ?? 'zh-TW') as Locale);
  const root = document.getElementById('app');
  if (!root) return;
  const scene = q.get('scene') ?? 'list';
  const edit = q.get('mode') === 'edit';
  render(
    <div class="app-shell ui-app-shell"><main class="app-main">
      {scene === 'form' ? (
        <TeamFormModal
          open mode={edit ? 'edit' : 'create'} team={edit ? team(q.get('img') ?? 'both') : null} onClose={noop} onSaved={noop}
          viewer={{ uid: 'demo-me', displayName: '示範主席', role: 'user', capabilities: ['user.activity.team_create'], hasPermission: () => false }}
        />
      ) : scene === 'header' ? <Header /> : <List />}
    </main></div>,
    root,
  );
  await new Promise((r) => setTimeout(r, 700));
  (window as unknown as { __CPS_READY: boolean }).__CPS_READY = true;
}
void start();
