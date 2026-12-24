// iOS App 登入框的控制邏輯（不含畫面）。按下 → 請 App 開始 LINE 登入 → App 走 bridge 的 begin／finish → 等 App 回覆。
// 訊息只有 {type:'line'}、{type:'cancel'}，以及另一個名稱的 {type:'apple'}，不含任何憑證；取消兩種登入共用。
// App 必須等這一次完全收尾才回覆。Apple 第一次登入會多一個分流頁（choosing），選完才往下走。

import { emit, on } from '@/core/events';
import { releaseFirebaseAuthHold } from '@/data/firebase';
import { suppressAutoLoginThisPage } from '@/data/login-redirect';

import { appleHandler, loadAppleFlag, pauseApple } from './apple-flag';
import { answerAppleChoice, onAppLogin, resetAppLogin, stopAppLogin, type AppLoginMethod } from './bridge';
import { IOS_CONSENT_VERSION } from './consent-version';

/** busy＝上一次還在收尾；network＝連不上；not_ready＝網站接點沒準備好；reload＝說明已更新；later＝暫時不行；failed＝其他。 */
export type IosLoginErrorKind =
  | 'busy' | 'network' | 'not_ready' | 'failed' | 'reload' | 'later'
  | 'lineExpired' | 'appleExpired' | 'applePaused' | 'appleFailed';

export type IosLoginView =
  /** 平常。 */
  | { phase: 'idle' }
  /** 舊版 App 沒有這個功能：不顯示登入鈕。 */
  | { phase: 'unsupported' }
  /** 進度環，可以取消（含等上一次收尾）。 */
  | { phase: 'waiting'; method: AppLoginMethod }
  /** 進度環，正在登入網站，不能取消。 */
  | { phase: 'finishing'; method: AppLoginMethod }
  /** 分流頁：等使用者選。 */
  | { phase: 'choosing' }
  /** 分流頁按了新會員：進度環，不能取消（帳號可能已建好）。 */
  | { phase: 'creating' }
  | { phase: 'error'; kind: IosLoginErrorKind; code: string };

/** 等 App 收尾上一次的上限。 */
export const CLEANUP_WAIT_MS = 10_000;

const ERROR_KINDS: Readonly<Record<string, IosLoginErrorKind>> = {
  L01: 'busy', L09: 'network', L13: 'not_ready',
  L18: 'reload', L19: 'reload', L21: 'applePaused', L22: 'later', L23: 'appleFailed', L25: 'later',
};
const INTERRUPTED: IosLoginView = { phase: 'error', kind: 'failed', code: 'L15' };

interface AppHandler { postMessage(message: { type: 'line' | 'cancel' }): Promise<unknown> }

let view: IosLoginView = { phase: 'idle' };
/** 登入框開著時的關閉函式。 */
let close: (() => void) | null = null;
/** 每次開始、取消、結束都換一號；晚到的舊結果不採用。 */
let attempt = 0;
/** 已送給 App、還沒回覆的那一次。 */
let pending: Promise<void> | null = null;
/** pending 屬於哪一號；等收尾的那次還沒送給 App，不必叫 App 停。 */
let sentAttempt = 0;
let reopenView: IosLoginView | null = null;
const listeners = new Set<() => void>();

function set(next: IosLoginView): void {
  view = next;
  for (const listener of listeners) listener();
}

function appHandler(): AppHandler | null {
  const handler = (window as { webkit?: { messageHandlers?: { toosterxLogin?: AppHandler } } })
    .webkit?.messageHandlers?.toosterxLogin;
  return typeof handler?.postMessage === 'function' ? handler : null;
}

/** 進行中：不能再按登入。 */
const running = (): boolean => ['waiting', 'finishing', 'choosing', 'creating'].includes(view.phase);

export const getIosLoginView = (): IosLoginView => view;

export function subscribeIosLogin(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** 停掉進行中的這一次：先作廢票，再請 App 停止。finish 已開始或已按新會員回 false。 */
function stopAttempt(choice: 'line' | 'leave' = 'leave'): boolean {
  if (view.phase === 'finishing' || view.phase === 'creating') return false;
  if (view.phase === 'choosing') {
    // App 正在等答案：只回答，不另外送取消，免得兩條路同時收尾
    answerAppleChoice(choice);
    attempt += 1;
    return true;
  }
  if (view.phase !== 'waiting') return true;
  if (!pending || sentAttempt !== attempt) {
    attempt += 1;
    return true;
  }
  if (!stopAppLogin()) return false;
  attempt += 1;
  void (async () => {
    try {
      await appHandler()?.postMessage({ type: 'cancel' });
    } catch {
      /* 票已作廢；App 停不下來也登入不了 */
    }
  })();
  return true;
}

/** 結束這一次並關框。 */
function done(): void {
  attempt += 1;
  set({ phase: 'idle' });
  close?.();
}

/** 登入框打開時呼叫；回傳的函式在登入框卸載時呼叫。 */
export function openIosLogin(onClose: () => void): () => void {
  // 首頁會暫緩登入元件；框一開就放行，不等按下按鈕
  releaseFirebaseAuthHold();
  void loadAppleFlag();
  close = onClose;
  set(appHandler() ? reopenView ?? { phase: 'idle' } : { phase: 'unsupported' });
  reopenView = null;
  const stopBridge = onAppLogin((phase) => {
    if (phase === 'ok') done();
    else if (phase === 'choosing') {
      if (view.phase === 'waiting' && view.method === 'apple') set({ phase: 'choosing' });
      else answerAppleChoice('leave');
    } else if (phase === 'finishing' && view.phase === 'waiting') set({ phase: 'finishing', method: view.method });
    // 失敗的原因等 App 回覆代號
    else if (phase === 'failed' && view.phase === 'finishing') set({ phase: 'waiting', method: view.method });
    else if (phase === 'failed' && view.phase === 'creating') set({ phase: 'waiting', method: 'apple' });
  });
  // 從別的入口登入了（finish 進行中由上面判斷，可能還會作廢）
  const stopAuth = on('auth:changed', ({ uid }) => {
    if (uid !== null && stopAttempt()) done();
  });
  return () => {
    stopBridge();
    stopAuth();
    if (stopAttempt()) set({ phase: 'idle' });
    if (close === onClose) close = null;
  };
}

function settledWithin(work: Promise<void>, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    void work.then(() => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

/** 按登入。沒勾同意不做任何事；進行中再按沒有作用；上一次還在收尾就等它做完自動開始。 */
export async function startIosLogin(agreed: boolean, method: AppLoginMethod = 'line'): Promise<void> {
  if (!agreed || !close || running()) return;
  const app = appHandler();
  const apple = appleHandler();
  if (method === 'apple' && !apple) return;
  if (!app) {
    set({ phase: 'unsupported' });
    return;
  }
  const mine = ++attempt;
  set({ phase: 'waiting', method });
  if (pending) {
    const cleared = await settledWithin(pending, CLEANUP_WAIT_MS);
    if (mine !== attempt) return;
    if (!cleared) {
      // 不再等那一次；下次按直接問 App，還沒收尾好由 App 回 L01
      pending = null;
      set({ phase: 'error', kind: 'busy', code: 'L01' });
      return;
    }
  }
  resetAppLogin(IOS_CONSENT_VERSION, method);
  sentAttempt = mine;
  const reply = (async () => {
    try {
      return await (method === 'apple' ? apple!.postMessage({ type: 'apple' }) : app.postMessage({ type: 'line' }));
    } catch {
      return null;
    }
  })();
  const settled: Promise<void> = reply.then(() => {
    if (pending !== settled) return;
    pending = null;
    resetAppLogin();
  });
  pending = settled;
  const result = await reply;
  if (mine === attempt) await applyReply(result, method);
}

/** 分流頁「我是新會員」。 */
export function chooseNewMember(): void {
  if (view.phase !== 'choosing') return;
  // 已經過期就回登入框，等 App 回覆代號
  set(answerAppleChoice('new') ? { phase: 'creating' } : { phase: 'waiting', method: 'apple' });
}

/** 分流頁「我有 LINE 會員」：App 收尾後自動開始 LINE 登入（剛才已勾過同意）。 */
export function chooseLineMember(): void {
  if (view.phase !== 'choosing' || !stopAttempt('line')) return;
  view = { phase: 'idle' };
  void startIosLogin(true);
}

async function applyReply(reply: unknown, method: AppLoginMethod): Promise<void> {
  const { ok, code: raw } = (reply && typeof reply === 'object' ? reply : {}) as { ok?: unknown; code?: unknown };
  if (ok === true) return done();
  const code = typeof raw === 'string' && /^L\d\d$/.test(raw) ? raw : 'L00';
  if (code === 'L02') return set({ phase: 'idle' });
  if (code === 'L14') {
    done();
    return refreshSignedIn();
  }
  if (code === 'L17') {
    const mine = attempt;
    try {
      const { mountDeletionBlocked } = await import('@/features/account-deletion/blocked-mount');
      if (mine !== attempt) return;
      done();
      mountDeletionBlocked();
      return;
    } catch {
      if (mine !== attempt) return;
    }
  }
  if (code === 'L21') pauseApple();
  const kind = code === 'L20' ? `${method}Expired` as const : ERROR_KINDS[code] ?? 'failed';
  set({ phase: 'error', kind, code });
}

/** App 說其實已登入：重新讀一次登入狀態，讓畫面跟上。 */
async function refreshSignedIn(): Promise<void> {
  try {
    const user = await (await import('@/data/auth')).getCurrentUser();
    if (user) emit('auth:changed', { uid: user.uid });
  } catch {
    /* 讀不到就維持現狀 */
  }
}

/** 取消、✕、返回鍵、改用審查登入。這一頁之後不再自動要求登入，手動按不受影響。正在登入網站時不能取消，回 false。 */
export function cancelIosLogin(): boolean {
  if (!stopAttempt()) return false;
  suppressAutoLoginThisPage();
  done();
  return true;
}

/** 登入途中換了頁：重開登入框並顯示沒有完成。進行中回 false。 */
export function showInterrupted(): boolean {
  if (running()) return false;
  if (close) {
    if (view.phase !== 'unsupported') set(INTERRUPTED);
    return true;
  }
  reopenView = INTERRUPTED;
  emit('auth:mobile-login-hint', {});
  return true;
}
