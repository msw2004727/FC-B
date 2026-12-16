// 刪除帳號申請頁畫面（純顯示元件，狀態由 pages/AccountDeletionPage 給）。
import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { useT } from '@/i18n/i18n';
import { Button } from '@/ui/Button';
import { Checkbox } from '@/ui/Checkbox';
import { Badge, type BadgeTone } from '@/ui/Badge';
import { Skeleton } from '@/ui/Skeleton';
import { Modal } from '@/ui/Modal';
import type { DeletionCaseView, StatusKind } from '../model';
import { showEarliestStart, showWithdraw, statusKindOf } from '../model';
import './account-deletion.css';

const K = 'account-deletion.';
type T = (key: string, params?: Record<string, string | number>) => string;
function useAdT(): T {
  const t = useT();
  return (key, params) => t(K + key, params);
}

function BackHeader({ title, onBack }: { title: string; onBack: () => void }): JSX.Element {
  return (
    <div class="page-header">
      <button class="back-btn" type="button" aria-label="返回" onClick={onBack}>
        <svg class="back-btn-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
      <h2 class="page-header-title">{title}</h2>
    </div>
  );
}

function ListBlock({ title, keys, tone }: { title: string; keys: string[]; tone: 'del' | 'keep' }): JSX.Element {
  const t = useAdT();
  return (
    <section class={`ad-block ad-block--${tone}`}>
      <h3 class="ad-block-title">{title}</h3>
      {/* 字典裡的 \n 是刻意斷行（中文長句在 360 寬照語意斷，不被動斷字）。 */}
      <ul class="ad-list">{keys.map((k) => <li key={k} class="ad-pre">{t(k)}</li>)}</ul>
    </section>
  );
}

const DEL_KEYS = ['del.profile', 'del.regs', 'del.social', 'del.records'];
const KEEP_KEYS = ['keep.attend', 'keep.comments', 'keep.cp', 'keep.pmAudit', 'keep.receipt', 'keep.backup'];
const STEPS: Array<[string, string]> = [
  ['steps.coolK', 'steps.coolV'],
  ['steps.withdrawK', 'steps.withdrawV'],
  ['steps.dutyK', 'steps.dutyV'],
  ['steps.doneK', 'steps.doneV'],
];

function Alert({ tone, text }: { tone: 'danger' | 'warning' | 'info'; text: string }): JSX.Element {
  return <div class={`ad-alert ad-alert--${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>{text}</div>;
}

export interface ApplyViewProps {
  agreed: boolean;
  onAgree: (v: boolean) => void;
  onSubmit: () => void;
  onBack: () => void;
  submitting?: boolean;
  /** 送出失敗的錯誤字典 key（例：err.disabled） */
  errorKey?: string | null;
  /** 暫停受理：送出鈕停用 */
  paused?: boolean;
  /** 已知身為主席的俱樂部名稱（有才顯示提示，第 2 點） */
  chairClub?: string | null;
  onGoClub?: () => void;
  /** 撤回後再申請：頂端顯示上一案 */
  withdrawnCaseId?: string | null;
  /** 審查帳號（伺服器回 reviewerDemo，FC §3.1924）：頂端顯示示範說明 */
  reviewerDemo?: boolean;
  /** 每次按送出時加 1：捲回示範說明 */
  demoSeq?: number;
}

/** 申請頁（第 2 點）：會刪除／會保留／時程／勾選／送出。 */
export function DeletionApplyView(p: ApplyViewProps): JSX.Element {
  const t = useAdT();
  const demoRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!p.demoSeq) return;
    const el = demoRef.current;
    el?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    el?.focus({ preventScroll: true });
  }, [p.demoSeq]);
  return (
    <div class="legacy-ui">
      <section class="page active ad-page">
        <BackHeader title={t('title')} onBack={p.onBack} />
        <div class="ad-body">
          {p.reviewerDemo ? (
            <div ref={demoRef} class="ad-alert ad-alert--info ad-demo" role="status" tabIndex={-1}>
              <strong class="ad-demo-title">{t('reviewerDemo.title')}</strong>
              <span class="ad-pre">{t('reviewerDemo.body')}</span>
            </div>
          ) : null}
          {p.chairClub ? (
            <div class="ad-callout">
              <div class="ad-callout-text">
                <strong>{t('dutyCallout', { club: p.chairClub })}</strong>
                <span>{t('dutyCalloutHint')}</span>
              </div>
              <button type="button" class="ad-link" onClick={p.onGoClub}>{t('dutyGo')}</button>
            </div>
          ) : null}
          <p class="ad-lead">{t('lead')}</p>
          <ListBlock title={t('delTitle')} keys={DEL_KEYS} tone="del" />
          <ListBlock title={t('keepTitle')} keys={KEEP_KEYS} tone="keep" />
          {/* 顧問 §3.1870：對方的私訊副本仍保留對話編號與連結（位置表 main.pm-threads.conversation-id），不能放在「不再連到你」。 */}
          <ListBlock title={t('othersTitle')} keys={['others.pm']} tone="keep" />
          <section class="ad-block">
            <h3 class="ad-block-title">{t('stepsTitle')}</h3>
            <dl class="ad-steps">
              {STEPS.map(([k, v]) => <div key={k}><dt>{t(k)}</dt><dd>{t(v)}</dd></div>)}
            </dl>
          </section>
          <p class="ad-note">{t('commentsNote')}</p>
          <div class="ad-actions">
            {p.errorKey ? <Alert tone={p.paused ? 'warning' : 'danger'} text={t(p.errorKey)} /> : null}
            <Checkbox label={t('agree')} checked={p.agreed} onCheckedChange={p.onAgree} disabled={p.paused || p.submitting} />
            <Button
              variant="danger"
              class="ad-full"
              disabled={!p.agreed || p.paused}
              loading={p.submitting}
              loadingText={t('submitting')}
              onClick={p.onSubmit}
            >
              {t('submit')}
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}

function fmtDateTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fmtDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

// 標籤與撤回鈕同一個依據：只看後端 canWithdraw（A13）；不用狀態名稱推斷。
function badgeOf(kind: StatusKind, view: DeletionCaseView): { key: string; tone: BadgeTone } {
  if (kind === 'withdrawn') return { key: 'badge.withdrawn', tone: 'neutral' };
  return showWithdraw(view) ? { key: 'badge.withdrawable', tone: 'info' } : { key: 'badge.locked', tone: 'warning' };
}

export interface StatusViewProps {
  view: DeletionCaseView;
  nowMs: number;
  onWithdraw: () => void;
  onReapply: () => void;
  onBack: () => void;
  withdrawing?: boolean;
  errorKey?: string | null;
}

/** 申請後狀態頁（第 3 點）。撤回鈕只看 canWithdraw（A13）。 */
export function DeletionStatusView({ view, nowMs, onWithdraw, onReapply, onBack, withdrawing, errorKey }: StatusViewProps): JSX.Element {
  const t = useAdT();
  const kind = statusKindOf(view) ?? 'submitted';
  const badge = badgeOf(kind, view);
  return (
    <div class="legacy-ui">
      <section class="page active ad-page">
        <BackHeader title={t('title')} onBack={onBack} />
        <div class="ad-body">
          <section class={`ad-status ad-status--${kind}`}>
            <div class="ad-status-hd">
              <span class="ad-status-title">{t(`status.${kind}`)}</span>
              <Badge label={t(badge.key)} tone={badge.tone} variant="soft" />
            </div>
            <dl class="ad-kv">
              {view.caseId ? <div><dt>{t('kv.caseId')}</dt><dd class="ad-mono">{view.caseId}</dd></div> : null}
              {kind !== 'withdrawn' && view.submittedAt ? <div><dt>{t('kv.submittedAt')}</dt><dd>{fmtDateTime(view.submittedAt)}</dd></div> : null}
              {showEarliestStart(view, nowMs) && view.withdrawableUntil ? (
                <div><dt>{t('kv.earliestStart')}</dt><dd>{fmtDateTime(view.withdrawableUntil)}</dd></div>
              ) : null}
              {kind !== 'withdrawn' && view.dueAt ? <div><dt>{t('kv.dueAt')}</dt><dd>{t('kv.dueValue', { date: fmtDate(view.dueAt) })}</dd></div> : null}
            </dl>
            {kind === 'dutiesHold' ? (
              <ul class="ad-duty-list">
                <li>{t('dutyList.chair')}</li>
                <li>{t('dutyList.cpHost')}</li>
              </ul>
            ) : null}
          </section>
          <p class="ad-note">{t(`note.${kind}`)}</p>
          {/* 站長 12-16 第 2 題：只在送出後畫面加 LINE 通知預告。 */}
          {kind === 'submitted' ? <p class="ad-note">{t('note.lineNotice')}</p> : null}
          {/* 顧問 §3.1868：撤回紀錄留在 accountDeletionRequests/{uid}，再申請時覆寫、刪除完成時整份刪除，所以不列在「刪除後會保留」。 */}
          {kind === 'withdrawn' ? <p class="ad-note">{t('note.withdrawnRecord')}</p> : null}
          {errorKey ? <Alert tone="danger" text={t(errorKey)} /> : null}
          {showWithdraw(view) ? (
            <div class="ad-actions">
              <Button variant="secondary" class="ad-full" loading={withdrawing} onClick={onWithdraw}>{t('withdraw')}</Button>
            </div>
          ) : null}
          {kind === 'withdrawn' ? (
            <div class="ad-actions">
              <Button variant="ghost" class="ad-full" onClick={onReapply}>{t('reapply')}</Button>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}

/** 送出前重新登入（伺服器要求 5 分鐘內登入，REAUTH_REQUIRED）。 */
export function ReauthDialog({ open, onGo, onClose }: { open: boolean; onGo: () => void; onClose: () => void }): JSX.Element {
  const t = useAdT();
  return (
    <Modal
      open={open}
      size="sm"
      title={t('reauth.title')}
      onClose={onClose}
      footer={(
        <div class="ad-dialog-actions">
          <Button variant="primary" class="ad-full" onClick={onGo}>{t('reauth.go')}</Button>
          <Button variant="ghost" class="ad-full" onClick={onClose}>{t('reauth.cancel')}</Button>
        </div>
      )}
    >
      <p class="ad-dialog-body">{t('reauth.body')}</p>
    </Modal>
  );
}

/** 讀狀態中／讀取失敗。 */
export function DeletionLoadingView({ failed, onRetry, onBack }: { failed?: boolean; onRetry: () => void; onBack: () => void }): JSX.Element {
  const t = useAdT();
  return (
    <div class="legacy-ui">
      <section class="page active ad-page">
        <BackHeader title={t('title')} onBack={onBack} />
        <div class="ad-body">
          {failed ? (
            <div class="ad-empty">
              <p class="ad-empty-title">{t('loadFailed')}</p>
              <Button variant="secondary" onClick={onRetry}>{t('retry')}</Button>
            </div>
          ) : (
            <div class="ad-skel" aria-busy="true">
              <Skeleton shape="rect" height={92} />
              <Skeleton shape="rect" height={148} />
              <Skeleton shape="rect" height={44} />
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

/** 未登入：請他先登入（申請、查狀態、撤回都要本人登入）。 */
export function DeletionLoginView({ onLogin, onBack }: { onLogin: () => void; onBack: () => void }): JSX.Element {
  const t = useAdT();
  return (
    <div class="legacy-ui">
      <section class="page active ad-page">
        <BackHeader title={t('title')} onBack={onBack} />
        <div class="ad-body">
          <div class="ad-empty">
            <p class="ad-empty-title">{t('loginRequired')}</p>
            <Button variant="primary" onClick={onLogin}>{t('login')}</Button>
          </div>
        </div>
      </section>
    </div>
  );
}

/** 執行中被登出後再登入被拒（ACCOUNT_DELETION_IN_PROGRESS）的整頁說明。 */
export function DeletionBlockedView({ onHome }: { onHome: () => void }): JSX.Element {
  const t = useAdT();
  return (
    <div class="legacy-ui">
      <section class="page active ad-page">
        <div class="ad-blocked">
          <svg class="ad-blocked-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8" />
            <path d="M12 7.5V12l3 2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
          </svg>
          <h2 class="ad-blocked-title">{t('blocked.title')}</h2>
          <p class="ad-blocked-line">{t('blocked.body')}</p>
          <p class="ad-blocked-line ad-muted">{t('blocked.help')}</p>
          <Button variant="secondary" onClick={onHome}>{t('blocked.home')}</Button>
        </div>
      </section>
    </div>
  );
}
