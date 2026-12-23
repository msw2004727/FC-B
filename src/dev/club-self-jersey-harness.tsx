// 俱樂部成員自改背號預覽（站長 12-06）：正式成員卡＋假資料，不連 Firebase、不登入。
// ?theme=light|dark；?screen=list|self-form|self-taken|self-invalid（表單由截圖腳本點開、輸入）。畫完設 window.__CPS_READY。
// 用法：node node_modules/vite/bin/vite.js --config dev-harness/vite.harness.config.ts --port 5761 --strictPort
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
import '../features/clubs/legacy/team-detail-poster.css';
import '../features/clubs/legacy/team-theme.css';
import { buildTeamThemeVars } from '../features/clubs/data/team-theme-palette';
import { setLocale } from '@/i18n/i18n';
import { ToastHost } from '@/ui/ToastHost';
import { LegacyTeamMembersCard } from '@/features/clubs/components/legacy/LegacyTeamMembersCard';
import type { ClubViewer, TeamDoc, TeamRosterRow } from '@/features/clubs/data/types';

const params = new URLSearchParams(location.search);
// ?color=RRGGBB：看俱樂部主題色（站長 12-23）
const vars = buildTeamThemeVars(`#${params.get('color') ?? ''}`);
document.documentElement.setAttribute('data-theme', params.get('theme') === 'dark' ? 'dark' : 'light');
const noop = (): void => undefined;

const TEAM: TeamDoc = {
  id: 'club',
  name: '示範足球俱樂部',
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
  },
};

// 一般成員視角：不帶 teamIds，不讀小組（避免連 Firestore）。
const VIEWER: ClubViewer = { uid: 'me', teamIds: new Set(), hasPermission: () => false };

function rosterRow(uid: string, name: string, roles: string[] = []): TeamRosterRow {
  return {
    uid,
    name,
    isMember: true,
    roles,
    user: { uid, teamIds: ['club'] },
    labelKey: 'clubs.roster.member',
    isMissingName: false,
  };
}

const ROSTER = [
  rosterRow('manager', '王主席', ['clubs.role.captain']),
  rosterRow('coach', '陳教練', ['clubs.role.coach']),
  rosterRow('me', '林小明'),
  rosterRow('m2', '張志豪'),
  rosterRow('m3', '李建宏'),
];

function Legacy({ children }: { children: ComponentChildren }): JSX.Element {
  return (
    <div class="legacy-ui">
      <section class="page active td-v2-active" id="page-team-detail">
        <div class="detail-body" id="team-detail-body">
          <div class={`td-v2-shell${vars ? ' has-theme' : ''}`} data-cat={vars ? 'education' : undefined} style={vars ?? undefined}>{children}</div>
        </div>
      </section>
    </div>
  );
}

async function start(): Promise<void> {
  await setLocale('zh-TW');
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
  await new Promise((resolve) => setTimeout(resolve, 300));
  (window as unknown as { __CPS_READY: boolean }).__CPS_READY = true;
}
void start();
