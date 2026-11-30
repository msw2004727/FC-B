// 送出中轉圈截圖台（站長 11-30「俱樂部與賽事全補」；只給本機截圖，不參與正式 build）。
// 賽事：正式頁面＋記憶體假資料，要拍的那個動作換成永遠不結束，由截圖腳本點正式按鈕進入送出中。
// 俱樂部：正式元件直接給送出中 props（標頭、備註框、設定框），剔除走正式成員卡＋假動作（vite.spinner-sweep.config.ts 換模組）；
// 後台俱樂部列表（TeamManagePage）依賴 viewer／Firestore 讀取太多，改畫同 class 的最小按鈕列（見 ManageRowReplica）。
// ?screen= 與 ?theme=light|dark。畫完設 window.__SS_READY；錯誤寫 window.__SS_ERROR。
import { render } from 'preact';
import type { ComponentChildren, JSX } from 'preact';
import { LocationProvider } from 'preact-iso';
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
import '@/features/events/legacy/activity.css';
import { setLocale } from '@/i18n/i18n';
import { AppConfirmHost } from '@/ui/AppConfirm';
import { BusySpinner } from '@/ui/BusySpinner';
import { ToastHost } from '@/ui/ToastHost';
import type { CpActions } from '@/features/competitions/actions';
import { CpEnvProvider, type CpInjectedEnv } from '@/features/competitions/env';
import { loadCompetitionsDict } from '@/features/competitions/i18n';
import CompetitionDetailPage from '@/features/competitions/pages/CompetitionDetailPage';
import CompetitionManagePage from '@/features/competitions/pages/CompetitionManagePage';
import HostMatchesPage from '@/features/competitions/pages/HostMatchesPage';
import RosterPage from '@/features/competitions/pages/RosterPage';
import { idleActions, screenEnv } from '@/features/competitions/testing/screen-fixtures';
import { LegacyTeamMembersCard } from '@/features/clubs/components/legacy/LegacyTeamMembersCard';
import { TeamDetailV2Header } from '@/features/clubs/components/legacy/TeamDetailV2Header';
import { TeamMemberNoteDialog } from '@/features/clubs/components/legacy/TeamMemberNoteDialog';
import { TeamSettingsModal } from '@/features/clubs/components/legacy/TeamSettingsModal';
import type { ClubViewer, TeamDoc, TeamRosterRow } from '@/features/clubs/data/types';

const params = new URLSearchParams(location.search);
const screenName = params.get('screen') || 'club-header';
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.setAttribute('data-theme', theme);

const noop = (): void => undefined;
const hang = (): Promise<never> => new Promise<never>(() => undefined);

/** 只把要拍的那個動作換成永遠不結束。 */
function hanging(name: keyof CpActions): CpActions {
  return { ...idleActions(), [name]: hang } as CpActions;
}

const TEAM: TeamDoc = {
  id: 'club',
  name: '示範足球俱樂部',
  captainUid: 'manager',
  leaderUids: ['leader'],
  coachUids: ['coach'],
  sportTag: 'football',
  active: true,
};

function viewerOf(uid: string): ClubViewer {
  return { uid, teamIds: new Set(['club']), hasPermission: () => false };
}

function rosterRow(uid: string, name: string): TeamRosterRow {
  return {
    uid,
    name,
    isMember: true,
    roles: [],
    user: { uid, teamIds: ['club'] },
    labelKey: 'clubs.roster.member',
    isMissingName: false,
  };
}

const ROSTER = [rosterRow('manager', '王經理'), rosterRow('leader', '林領隊'), rosterRow('coach', '陳教練'), rosterRow('m1', '張成員'), rosterRow('m2', '李成員')];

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

/** 後台俱樂部列表的按鈕列（同 TeamManagePage renderCard 的 class 與行內樣式），第一列「置頂」送出中。 */
function ManageRowReplica(): JSX.Element {
  const rows = [
    { id: 'a', name: '示範足球俱樂部', busy: true },
    { id: 'b', name: '晨跑同好會', busy: false },
  ];
  return (
    <div class="legacy-ui">
      <div class="card-list" id="team-manage-list">
        {rows.map((row) => (
          <div key={row.id} class="event-card" data-team-id={row.id}>
            <div class="event-card-body">
              <div style="display:flex;justify-content:space-between;align-items:center">
                <div class="event-card-title team-manage-title"><span class="team-manage-title-main">{row.name}</span></div>
                <div style="display:flex;gap:.4rem;align-items:center">
                  <span style="font-size:.72rem;color:var(--success)">上架中</span>
                </div>
              </div>
              <div style="display:flex;gap:.3rem;flex-wrap:wrap;margin-top:.5rem">
                <button type="button" class="primary-btn small">編輯</button>
                <button type="button" class="outline-btn team-pin-btn" disabled={row.busy} aria-busy={row.busy ? 'true' : undefined}>
                  {row.busy ? <BusySpinner tone="current" class="busy-spinner--gap" /> : null}
                  置頂
                </button>
                <button type="button" class="outline-btn" style="font-size:.75rem;padding:.3rem .6rem" disabled={row.busy}>下架</button>
                <button type="button" class="outline-btn" style="font-size:.75rem;padding:.3rem .6rem;color:var(--danger)" disabled={row.busy}>刪除</button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function cp(env: CpInjectedEnv, Page: () => JSX.Element): JSX.Element {
  return (
    <CpEnvProvider value={env}>
      <Page />
    </CpEnvProvider>
  );
}

const SCREENS: Record<string, () => JSX.Element> = {
  'club-header': () => (
    <Legacy>
      <TeamDetailV2Header
        team={TEAM}
        viewer={viewerOf('m1')}
        canEdit
        primaryAction="leave"
        busy
        memberCount={5}
        courseCount={0}
        eventCount={2}
        totalGames={0}
        winRate={0}
        tabs={[{ key: 'overview', label: '總覽' }, { key: 'members', label: '成員' }]}
        activeTab="overview"
        onBack={noop}
        onMore={noop}
        onContact={noop}
        onInvite={noop}
        onCopyLink={noop}
        onEditAvatar={noop}
        onEditCover={noop}
        imageBusyKind="cover"
        onJoin={noop}
        onJoined={noop}
        onJoinPending={noop}
        leaving
        onLeave={noop}
        onSelectTab={noop}
      />
    </Legacy>
  ),
  'club-kick': () => (
    <Legacy>
      <LegacyTeamMembersCard
        team={TEAM}
        roster={ROSTER}
        viewer={viewerOf('manager')}
        onTeamChanged={async () => undefined}
        onOpenProfile={noop}
      />
    </Legacy>
  ),
  'club-note': () => (
    <TeamMemberNoteDialog memberName="張成員" initialNote="週三固定出席" busy onSave={noop} onCancel={noop} />
  ),
  'club-delete': () => (
    <TeamSettingsModal
      team={{ ...TEAM, createdVia: 'user_capability' }}
      viewer={viewerOf('manager')}
      onClose={noop}
      onSaved={noop}
      onEditBasic={noop}
      onDeleteTeam={noop}
      deleting
    />
  ),
  'club-manage': () => <ManageRowReplica />,
  'cp-approve': () => cp(screenEnv('host-pending', hanging('review')), CompetitionManagePage),
  'cp-paid': () => cp(screenEnv('host-approved', hanging('setPaymentStatus')), CompetitionManagePage),
  'cp-lock': () => cp(screenEnv('host-approved', hanging('lockRosters')), CompetitionManagePage),
  'cp-remove': () => cp(screenEnv('roster-rep-self', hanging('leaveRoster')), RosterPage),
  'cp-confirm': () => cp(screenEnv('roster-ready', hanging('confirmRoster')), RosterPage),
  'cp-unconfirm': () => cp(screenEnv('roster-confirmed', hanging('unconfirmRoster')), RosterPage),
  'cp-match': () => cp(screenEnv('real-host-matches', hanging('confirmMatchResult')), HostMatchesPage),
  'cp-notice': () => cp({ ...screenEnv('real-notices-host'), actions: hanging('deleteNotice') }, CompetitionDetailPage),
};

void start();

async function start(): Promise<void> {
  const win = window as unknown as { __SS_READY?: boolean; __SS_ERROR?: string };
  try {
    const Screen = SCREENS[screenName];
    if (!Screen) throw new Error(`沒有這個 screen：${screenName}`);
    await setLocale('zh-TW');
    await loadCompetitionsDict('zh-TW');
    const root = document.getElementById('app');
    if (!root) return;
    render(
      <LocationProvider>
        <div class="app-shell ui-app-shell">
          <main class="app-main">
            <Screen />
          </main>
        </div>
        <ToastHost />
        <AppConfirmHost />
      </LocationProvider>,
      root,
    );
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    win.__SS_READY = true;
  } catch (err) {
    win.__SS_ERROR = err instanceof Error ? err.message : String(err);
  }
}
