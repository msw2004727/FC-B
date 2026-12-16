// 刪除帳號申請頁（/account/delete，需登入）。顧問 §3.1857 接線：status／submit／withdraw 三個動作、
// 重新登入（REAUTH_REQUIRED）、錯誤碼對應文字、審查模式示範（伺服器呼叫 0 次）。
import type { JSX } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { useT } from '@/i18n/i18n';
import { useViewer } from '@/features/profile/data/viewer';
import { isLoginRedirectingError, signIn } from '@/data/auth';
import { readReauthFlag, REAUTH_FLAG_KEY } from '@/data/login-redirect';
import { isReviewerExpectedDenial, isReviewerMode, showReviewerDemo } from '@/data/reviewer-mode';
import { appConfirm } from '@/ui/AppConfirm';
import { toast } from '@/ui/Toast';
import {
  DeletionApplyView,
  DeletionLoadingView,
  DeletionLoginView,
  DeletionStatusView,
  ReauthDialog,
} from '../components/DeletionScreens';
import { errorActionOf, statusKindOf, type DeletionCaseView } from '../model';
import {
  DeletionCallError,
  fetchDeletionStatus,
  isRecentLogin,
  REVIEWER_DEMO_CODE,
  submitDeletion,
  withdrawDeletion,
} from '../data';

type Phase =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'apply' }
  | { kind: 'status'; view: DeletionCaseView };

/** 重新登入可能整頁導去 LINE 再回來：勾選先存這裡，回到本頁時還原並清掉（只存勾選，不存其他資料）。 */
export const AGREED_KEY = 'fcb:accountDeletion:agreed';

function takeSavedAgreed(): boolean {
  try {
    const saved = sessionStorage.getItem(AGREED_KEY) === '1';
    sessionStorage.removeItem(AGREED_KEY);
    return saved;
  } catch {
    return false;
  }
}

function saveAgreed(on: boolean): void {
  try {
    if (on) sessionStorage.setItem(AGREED_KEY, '1');
    else sessionStorage.removeItem(AGREED_KEY);
  } catch {
    /* 儲存空間不可用就略過：回來後重勾一次 */
  }
}

/** 伺服器回 reviewerDemo，或審查帳號被拒（REVIEWER_DENIED）。 */
function isReviewerDemoError(err: unknown): boolean {
  return err instanceof DeletionCallError && (err.code === REVIEWER_DEMO_CODE || isReviewerExpectedDenial(err.cause));
}

function goBack(): void {
  if (typeof history !== 'undefined') history.back();
}

export default function AccountDeletionPage(): JSX.Element {
  const t = useT();
  const at = (key: string): string => t(`account-deletion.${key}`);
  const viewer = useViewer();
  const uid = viewer.uid;
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [agreed, setAgreed] = useState(takeSavedAgreed);
  const [submitting, setSubmitting] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [reauthOpen, setReauthOpen] = useState(false);
  // 審查帳號（FC §3.1924）：申請頁頂端顯示示範說明；demoSeq 每次按送出加 1，讓畫面捲回說明。
  const [reviewerDemo, setReviewerDemo] = useState(false);
  const [demoSeq, setDemoSeq] = useState(0);
  // 從 LINE 重新登入回來（開頁時旗標還有效，design §23）：確認完登入時間前停在載入畫面，送出鈕不能按。
  const [reauthChecking, setReauthChecking] = useState(() => readReauthFlag());
  const reauthRanRef = useRef(false);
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

  // 重新登入回來：已有登入者時開機流程不一定會換發，這裡明確換發一次（顧問 §3.1886 第 1 點），
  // 再用換發後的 authTime 判斷；旗標不論成敗都刪。失敗不登出、原登入保留，只顯示 err.reauth。
  useEffect(() => {
    if (!uid || !reauthChecking || reauthRanRef.current) return;
    reauthRanRef.current = true;
    void (async () => {
      let recent: boolean | null = null;
      try {
        await signIn({ interactive: false });
        recent = await isRecentLogin();
      } catch {
        recent = null;
      }
      readReauthFlag(true);
      if (!aliveRef.current) return;
      setReauthChecking(false);
      if (recent === null) setErrorKey('err.reauth');
      else if (!recent) setReauthOpen(true);
    })();
  }, [uid, reauthChecking]);

  // 回來後確定沒有登入者：旗標沒用了，刪掉並結束確認（不卡在載入畫面，顧問 §3.1889 第 1 點）。
  useEffect(() => {
    if (uid || viewer.authPending || !reauthChecking) return;
    readReauthFlag(true);
    setReauthChecking(false);
  }, [uid, viewer.authPending, reauthChecking]);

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
      case 'reauth':
        setReauthOpen(true);
        return;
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

  async function onSubmit(): Promise<void> {
    if (busyRef.current || !agreed) return;
    setErrorKey(null);
    if (isReviewerMode() || reviewerDemo) {
      showDemoNote();
      return;
    }
    busyRef.current = true;
    setSubmitting(true);
    try {
      // 伺服器要求 5 分鐘內登入；先在本機判斷，少一次被拒（伺服器仍會再擋）。
      if (!(await isRecentLogin())) {
        if (aliveRef.current) setReauthOpen(true);
        return;
      }
      const { created, view } = await submitDeletion();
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

  async function onReauth(): Promise<void> {
    setReauthOpen(false);
    saveAgreed(agreed);
    // 重新登入意圖旗標只在這裡設（使用者按下對話框按鈕，顧問 §3.1886 第 3 點）；寫不進就維持原本不導頁的行為。
    try {
      sessionStorage.setItem(REAUTH_FLAG_KEY, String(Date.now()));
    } catch {
      /* 儲存空間不可用 */
    }
    try {
      await signIn();
      // 沒有離開本頁（LIFF 內直接換發）：勾選還在畫面上，暫存與旗標清掉。
      saveAgreed(false);
      readReauthFlag(true);
    } catch (err) {
      if (!isLoginRedirectingError(err)) {
        // 導頁失敗（liff.login 丟錯等）：不登出，原登入保留；旗標用過即刪。
        saveAgreed(false);
        readReauthFlag(true);
        if (aliveRef.current) setErrorKey('err.reauth');
      }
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
      : <DeletionLoginView onLogin={() => { void signIn().catch(() => undefined); }} onBack={goBack} />;
  }
  if (reauthChecking || phase.kind === 'loading' || phase.kind === 'failed') {
    return <DeletionLoadingView failed={phase.kind === 'failed'} onRetry={() => { void load(); }} onBack={goBack} />;
  }
  if (phase.kind === 'status') {
    return (
      <DeletionStatusView
        view={phase.view}
        nowMs={Date.now()}
        onWithdraw={() => { void onWithdraw(); }}
        onReapply={onReapply}
        onBack={goBack}
        withdrawing={withdrawing}
        errorKey={errorKey}
      />
    );
  }
  return (
    <>
      <DeletionApplyView
        agreed={agreed}
        onAgree={setAgreed}
        onSubmit={() => { void onSubmit(); }}
        onBack={goBack}
        submitting={submitting}
        errorKey={errorKey}
        paused={paused}
        reviewerDemo={reviewerDemo}
        demoSeq={demoSeq}
      />
      <ReauthDialog open={reauthOpen} onGo={() => { void onReauth(); }} onClose={() => setReauthOpen(false)} />
    </>
  );
}
