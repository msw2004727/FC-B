// 刪除帳號申請頁預覽（顧問 §3.1857 第一階段）：正式元件＋假資料。不連 Firebase、不登入、不呼叫 Callable。
// ?theme=light|dark；?screen=<見 SCREENS>。畫完設 window.__CPS_READY。只供 dev-harness，不進正式 build。
import { render } from 'preact';
import { useState } from 'preact/hooks';
import { ensureFeatureLocale, initLocale } from '@/i18n/i18n';
import '../styles/legacy-vars.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/legacy/base.css';
import '../styles/legacy/layout.css';
import '@/features/profile/legacy/profile.css';
import '@/features/profile/legacy/profile-glass.css';
import { ProfileQuickBar, type QuickItem } from '@/features/profile/components/legacy/ProfileQuickBar';
import {
  DeletionApplyView,
  DeletionLoadingView,
  DeletionLoginView,
  DeletionStatusView,
  ReauthDialog,
} from '@/features/account-deletion/components/DeletionScreens';
import { DeletionEntry } from '@/features/account-deletion/entry';
import DeletionBlockedOverlay from '@/features/account-deletion/components/BlockedOverlay';
import type { DeletionCaseView } from '@/features/account-deletion/model';

const params = new URLSearchParams(location.search);
document.documentElement.setAttribute('data-theme', params.get('theme') === 'dark' ? 'dark' : 'light');
const screen = params.get('screen') ?? 'entry';
const noop = (): void => undefined;

// 假時間：2026-12-15 21:05（台北）送出；截圖時把 now 定在送出後 10 分鐘。
const SUBMITTED = Date.UTC(2026, 11, 15, 13, 5);
const DAY = 86400000;
const NOW = SUBMITTED + 10 * 60000;
function caseOf(status: DeletionCaseView['status'], extra: Partial<DeletionCaseView> = {}): DeletionCaseView {
  return {
    caseId: 'DR-1215-7KQ3',
    status,
    // 對照後端 account-deletion-self.js canWithdraw（90–98 行）：cooling_off／pending_duties／awaiting_confirmation
    // 與「從 pending_duties 轉來的 manual_review」為 true；executing 與「從 executing 轉來的 manual_review」為 false。
    canWithdraw: status !== 'processing' && status !== 'withdrawn',
    submittedAt: SUBMITTED,
    withdrawableUntil: SUBMITTED + 7 * DAY,
    dueAt: SUBMITTED + 30 * DAY,
    holdReason: null,
    ...extra,
  };
}

function InfoTab(): preact.JSX.Element {
  return (
    <div class="profile-quick-body" id="profile-info-card">
      <div class="pfi">
        <section class="pfi-card">
          <div class="pfi-hd"><span class="pfi-title">基本資料</span></div>
          <div class="pfi-kv"><span>聯繫方式</span><span class="pfi-kv-v">0912-345-678</span></div>
          <div class="pfi-kv"><span>加入時間</span><span class="pfi-kv-v">2025/03/02</span></div>
        </section>
        <section class="pfi-card">
          <div class="pfi-hd"><span class="pfi-title">所屬俱樂部</span></div>
          <div class="pfi-clubs"><div class="pfi-club"><span class="pfi-logo" data-tone="0" aria-hidden="true">飛</span><span class="pfi-club-name">台北飛鷹</span></div></div>
        </section>
        {/* pending=true：harness 不讀 runtime-config 也照樣顯示（已申請的人一律看得到入口）。 */}
        <DeletionEntry pending onOpen={noop} />
      </div>
    </div>
  );
}

function EntryScreen(): preact.JSX.Element {
  const items: QuickItem[] = [
    { key: 'reg', icon: 'reg', label: '報名', ariaLabel: '我的報名', render: () => null },
    { key: 'info', icon: 'info', label: '資料', ariaLabel: '我的資料', render: () => <InfoTab /> },
    { key: 'line', icon: 'bell', label: '推播', ariaLabel: 'LINE 推播', render: () => null },
    { key: 'host', icon: 'host', label: '主辦', ariaLabel: '我主辦的活動', render: () => null },
    { key: 'mate', icon: 'mate', label: '夥伴', ariaLabel: '同行夥伴', render: () => null },
  ];
  return (
    <div class="legacy-ui">
      <section class="page active" id="page-profile">
        <div id="profile-content">
          <ProfileQuickBar items={items} groupLabel="個人頁" initialOpenKey="info" />
        </div>
      </section>
    </div>
  );
}

function Apply(props: { checked?: boolean; errorKey?: string; paused?: boolean; chairClub?: string; dialog?: 'reauth'; submitting?: boolean }): preact.JSX.Element {
  const [agreed, setAgreed] = useState(props.checked ?? false);
  return (
    <>
      <DeletionApplyView
        agreed={agreed}
        onAgree={setAgreed}
        onSubmit={noop}
        onBack={noop}
        errorKey={props.errorKey ?? null}
        paused={props.paused}
        chairClub={props.chairClub ?? null}
        onGoClub={noop}
        submitting={props.submitting}
      />
      <ReauthDialog open={props.dialog === 'reauth'} onGo={noop} onClose={noop} />
    </>
  );
}

function Status({ view }: { view: DeletionCaseView }): preact.JSX.Element {
  return <DeletionStatusView view={view} nowMs={NOW} onWithdraw={noop} onReapply={noop} onBack={noop} />;
}

function Page(): preact.JSX.Element {
  switch (screen) {
    case 'apply': return <Apply />;
    case 'apply-duty': return <Apply chairClub="台北飛鷹" checked />;
    case 'apply-paused': return <Apply checked paused errorKey="err.disabled" />;
    case 'apply-ratelimit': return <Apply checked errorKey="err.rateLimited" />;
    case 'reauth': return <Apply checked dialog="reauth" />;
    case 'login': return <DeletionLoginView onLogin={noop} onBack={noop} />;
    case 'submitted': return <Status view={caseOf('submitted')} />;
    case 'reviewing': return <Status view={caseOf('reviewing')} />;
    case 'duties': return <Status view={caseOf('on_hold', { holdReason: 'duties_outstanding' })} />;
    // 人工確認，從 pending_duties 轉來：後端 status on_hold＋manual_review、canWithdraw true（71–76、97、151 行）。
    case 'manual': return <Status view={caseOf('on_hold', { holdReason: 'manual_review', canWithdraw: true })} />;
    // 人工確認，從 executing 轉來：後端 status processing、holdReason null、canWithdraw false（77、97 行）。
    case 'manual-exec': return <Status view={caseOf('processing', { canWithdraw: false })} />;
    case 'processing': return <Status view={caseOf('processing')} />;
    case 'withdrawn': return <Status view={caseOf('withdrawn', { submittedAt: null, withdrawableUntil: null, dueAt: null })} />;
    case 'loading': return <DeletionLoadingView onRetry={noop} onBack={noop} />;
    case 'loadfail': return <DeletionLoadingView failed onRetry={noop} onBack={noop} />;
    // 登入被擋：正式是 App 收到 auth:account-deletion-blocked 後蓋在全站上的 BlockedOverlay。
    case 'blocked': return <><EntryScreen /><DeletionBlockedOverlay onClose={noop} /></>;
    default: return <EntryScreen />;
  }
}

async function boot(): Promise<void> {
  try {
    await initLocale();
    await ensureFeatureLocale('account-deletion');
    render(<Page />, document.getElementById('app')!);
    await new Promise((r) => setTimeout(r, 500));
    (window as unknown as { __CPS_READY: boolean }).__CPS_READY = true;
  } catch (err) {
    (window as unknown as { __CPS_ERROR: string }).__CPS_ERROR = String(err);
  }
}
void boot();
