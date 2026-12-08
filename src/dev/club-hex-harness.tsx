// 俱樂部成員卡「登錄 N 場」＋放大卡賽事數據（俱樂部接賽事數據第三期）：正式元件＋假資料，不連 Firebase、不登入。
// 讀取函式由 dev-harness/vite.club-hex.config.ts 換成 src/dev/fake-club-comp-members.ts。
// ?theme=light|dark；?type=competitive|leisure（非競技類：勝率改參賽賽事）。放大卡由截圖腳本點成員卡開啟。畫完設 window.__CPS_READY。
// 用法：node node_modules/vite/bin/vite.js --config dev-harness/vite.club-hex.config.ts --port 5763 --strictPort --host 127.0.0.1
import { render } from 'preact';
import type { ComponentChildren, JSX } from 'preact';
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
import { setLocale } from '@/i18n/i18n';
import { ToastHost } from '@/ui/ToastHost';
import { LegacyTeamMembersCard } from '@/features/clubs/components/legacy/LegacyTeamMembersCard';
import type { ClubViewer, TeamDoc, TeamRosterRow } from '@/features/clubs/data/types';

const params = new URLSearchParams(location.search);
document.documentElement.setAttribute('data-theme', params.get('theme') === 'dark' ? 'dark' : 'light');
const noop = (): void => undefined;

const TEAM: TeamDoc = {
  id: 'club',
  _docId: 'club',
  name: '示範足球俱樂部',
  type: params.get('type') === 'leisure' ? 'leisure' : 'competitive',
  captainUid: 'manager',
  coachUids: ['coach'],
  sportTag: 'football',
  active: true,
  memberMatchData: {
    manager: { jerseyNumber: '1', position: '門將' },
    coach: { jerseyNumber: '', position: '' },
    me: { jerseyNumber: '7', position: '中場' },
    m2: { jerseyNumber: '10', position: '前鋒' },
    m3: { jerseyNumber: '23', position: '後衛' },
    m4: { jerseyNumber: '18', position: '前鋒' },
  },
};

const VIEWER: ClubViewer = { uid: 'me', teamIds: new Set(), hasPermission: () => false };

// docId：users 文件 id。m2 示範 users.uid 欄位 ≠ 文件 id（R-ID-002）。
function rosterRow(uid: string, name: string, roles: string[] = [], docId = uid): TeamRosterRow {
  return { uid, name, isMember: true, roles, user: { uid, _docId: docId, teamIds: ['club'] }, labelKey: 'clubs.roster.member', isMissingName: false };
}

const ROSTER = [
  rosterRow('manager', '王主席', ['clubs.role.captain']),
  rosterRow('coach', '陳教練', ['clubs.role.coach']),
  rosterRow('me', '林小明'),
  rosterRow('m2', '張志豪', [], 'doc-m2'),
  rosterRow('m3', '李建宏'),
  rosterRow('m4', '吳家瑋'),
];

function Legacy({ children }: { children: ComponentChildren }): JSX.Element {
  return (
    <div class="legacy-ui">
      <section class="page active td-v2-active" id="page-team-detail">
        <div class="detail-body" id="team-detail-body">
          <div class="td-v2-shell" data-team-id="club">{children}</div>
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
        <Legacy>
          <LegacyTeamMembersCard team={TEAM} roster={ROSTER} viewer={VIEWER} onTeamChanged={noop} onOpenProfile={noop} />
        </Legacy>
      </main>
      <ToastHost />
    </div>,
    root,
  );
  await new Promise((resolve) => setTimeout(resolve, 400));
  (window as unknown as { __CPS_READY: boolean }).__CPS_READY = true;
}
void start();
