// 刪除帳號申請頁（/account/delete，需登入）。顧問 §3.1857 接線：status／submit／withdraw 三個動作、
// 錯誤碼對應文字（REAUTH_REQUIRED 過渡期只顯示一行錯誤）、審查模式示範（伺服器呼叫 0 次）。
// 2026-12 §3.1988：取消送出前重新登入（預檢、對話框、旗標與勾選暫存），已登入就能送出。
import type { JSX } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { useT } from '@/i18n/i18n';
import { useViewer } from '@/features/profile/data/viewer';
import { signIn } from '@/data/auth';
import { isReviewerExpectedDenial, isReviewerMode, showReviewerDemo } from '@/data/reviewer-mode';
import { appConfirm } from '@/ui/AppConfirm';
import { toast } from '@/ui/Toast';
import {
  DeletionApplyView,
  DeletionLoadingView,
  DeletionLoginView,
  DeletionStatusView,
} from '../components/DeletionScreens';
import { DeletionLookup } from '../components/DeletionLookup';
import { forgetWithdrawn, rememberCase } from '../lookup';
import { errorActionOf, statusKindOf, type DeletionCaseView } from '../model';
import { noticeVersionAt, type NoticeVersion } from '../notice';
import {
  DeletionCallError,
  fetchDeletionStatus,
  REVIEWER_DEMO_CODE,
  submitDeletion,
  withdrawDeletion,
} from '../data';

type Phase =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'apply' }
  | { kind: 'status'; view: DeletionCaseView };

/** 伺服器回 reviewerDemo，或審查帳號被拒（REVIEWER_DENIED）。 */
function isReviewerDemoError(err: unknown): boolean {
  return err instanceof DeletionCallError && (err.code === REVIEWER_DEMO_CODE || isReviewerExpectedDenial(err.cause));
}

function goBack(): void {
  if (typeof history !== 'undefined') history.back();
}

export default function AccountDeletionPage({ now = Date.now }: { now?: () => number }): JSX.Element {
  const t = useT();
  const at = (key: string): string => t(`account-deletion.${key}`);
  const viewer = useViewer();
  const uid = viewer.uid;
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [agreed, setAgreed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  // 審查帳號（FC §3.1924）：申請頁頂端顯示示範說明；demoSeq 每次按送出加 1，讓畫面捲回說明。
  const [reviewerDemo, setReviewerDemo] = useState(false);
  const [demoSeq, setDemoSeq] = useState(0);
  const busyRef = useRef(false);
  const aliveRef = useRef(true);
  useEffect(() => () => { aliveRef.current = false; }, []);

  const load = useCallback(async (): Promise<void> => {
    // 審查帳號：不查狀態（伺服器呼叫 0 次，顧問 §3.1857 第 5 點），直接顯示申請頁與示範說明（FC §3.1924）。
    if (isReviewerMode()) {
      setReviewerDemo(true);
      setPhase({ kind: 'apply' });
      return;
    }
    setPhase({ kind: 'loading' });
    try {
      const view = await fetchDeletionStatus();
      if (view.status === 'withdrawn') forgetWithdrawn(view.caseId, Date.now());
      else rememberCase(view, Date.now());
      if (!aliveRef.current) return;
      setPhase(statusKindOf(view) === null ? { kind: 'apply' } : { kind: 'status', view });
    } catch (err) {
      if (!aliveRef.current) return;
      if (isReviewerDemoError(err)) {
        setReviewerDemo(true);
        setPhase({ kind: 'apply' });
        return;
      }
      if (err instanceof DeletionCallError && err.code === 'ACCOUNT_NOT_ELIGIBLE') {
        // 保留帳號（QA 等）：當成沒有申請，送出時給示範回應。
        setPhase({ kind: 'apply' });
        return;
      }
      setPhase({ kind: 'failed' });
    }
  }, []);

  useEffect(() => {
    if (!uid) return;
    void load();
  }, [uid, load]);

  // 審查帳號：回申請頁並捲到示範說明，不顯示錯誤、不進已送出畫面（FC §3.1924）。
  function showDemoNote(): void {
    setErrorKey(null);
    setReviewerDemo(true);
    setPhase({ kind: 'apply' });
    setDemoSeq((n) => n + 1);
  }

  async function handleError(err: unknown): Promise<void> {
    const code = err instanceof DeletionCallError ? err.code : null;
    if (isReviewerDemoError(err)) {
      showDemoNote();
      return;
    }
    const action = errorActionOf(code);
    switch (action.kind) {
      case 'demo':
        await showReviewerDemo('delete');
        return;
      case 'refresh':
        await load();
        if (aliveRef.current) setErrorKey(action.key);
        return;
      default:
        setErrorKey(action.key);
        if (code === 'DISABLED') setPaused(true);
    }
  }

  // noticeVersion 由呼叫端帶畫面上那一版：頁面開著跨過切換時刻，也不會顯示舊文字卻送新版。
  async function onSubmit(noticeVersion: NoticeVersion): Promise<void> {
    if (busyRef.current || !agreed) return;
    setErrorKey(null);
    if (isReviewerMode() || reviewerDemo) {
      showDemoNote();
      return;
    }
    busyRef.current = true;
    setSubmitting(true);
    try {
      const { created, view } = await submitDeletion(noticeVersion);
      rememberCase(view, Date.now());
      if (!aliveRef.current) return;
      setPhase({ kind: 'status', view });
      if (!created) toast.show({ message: at('err.existing') });
    } catch (err) {
      if (aliveRef.current) await handleError(err);
    } finally {
      busyRef.current = false;
      if (aliveRef.current) setSubmitting(false);
    }
  }

  async function onWithdraw(): Promise<void> {
    if (busyRef.current) return;
    const ok = await appConfirm(at('withdrawConfirm'), { okText: at('withdrawOk'), danger: true });
    if (!ok || !aliveRef.current) return;
    busyRef.current = true;
    setErrorKey(null);
    setWithdrawing(true);
    try {
      const view = await withdrawDeletion();
      forgetWithdrawn(view.caseId, Date.now());
      if (!aliveRef.current) return;
      setPhase({ kind: 'status', view });
      toast.show({ message: at('withdrawDone'), tone: 'success' });
    } catch (err) {
      if (aliveRef.current) await handleError(err);
    } finally {
      busyRef.current = false;
      if (aliveRef.current) setWithdrawing(false);
    }
  }

  function onReapply(): void {
    setErrorKey(null);
    setPaused(false);
    setAgreed(false);
    setPhase({ kind: 'apply' });
  }

  if (!uid) {
    return viewer.authPending
      ? <DeletionLoadingView onRetry={() => undefined} onBack={goBack} />
      : (
        <DeletionLoginView onLogin={() => { void signIn().catch(() => undefined); }} onBack={goBack}>
          <DeletionLookup />
        </DeletionLoginView>
      );
  }
  if (phase.kind === 'loading' || phase.kind === 'failed') {
    return <DeletionLoadingView failed={phase.kind === 'failed'} onRetry={() => { void load(); }} onBack={goBack} />;
  }
  if (phase.kind === 'status') {
    return (
      <DeletionStatusView
        view={phase.view}
        nowMs={now()}
        onWithdraw={() => { void onWithdraw(); }}
        onReapply={onReapply}
        onBack={goBack}
        withdrawing={withdrawing}
        errorKey={errorKey}
      />
    );
  }
  const noticeVersion = noticeVersionAt(now());
  return (
    <DeletionApplyView
      noticeVersion={noticeVersion}
      agreed={agreed}
      onAgree={setAgreed}
      onSubmit={() => { void onSubmit(noticeVersion); }}
      onBack={goBack}
      submitting={submitting}
      errorKey={errorKey}
      paused={paused}
      reviewerDemo={reviewerDemo}
      demoSeq={demoSeq}
    />
  );
}
