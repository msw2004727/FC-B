// iOS App 登入框的控制邏輯（不含畫面）。按下 → 請 App 開始 LINE 登入 → App 走 bridge 的 begin／finish → 等 App 回覆。
// 訊息只有 {type:'line'} 與 {type:'cancel'}，不含任何憑證。App 必須等這一次完全收尾（含清掉 LINE 權杖）才回覆 'line'。

import { emit, on } from '@/core/events';
import { releaseFirebaseAuthHold } from '@/data/firebase';
import { suppressAutoLoginThisPage } from '@/data/login-redirect';

import { onAppLogin, resetAppLogin, stopAppLogin } from './bridge';
import { IOS_CONSENT_VERSION } from './consent-version';

/** busy＝上一次還在收尾；network＝連不上；not_ready＝網站接點沒準備好；failed＝其他。 */
export type IosLoginErrorKind = 'busy' | 'network' | 'not_ready' | 'failed';

export type IosLoginView =
  /** 平常。 */
  | { phase: 'idle' }
  /** 舊版 App 沒有這個功能：不顯示登入鈕。 */
  | { phase: 'unsupported' }
  /** 進度環，可以取消（含等上一次收尾）。 */
  | { phase: 'waiting' }
  /** 進度環，正在登入網站，不能取消。 */
  | { phase: 'finishing' }
  | { phase: 'error'; kind: IosLoginErrorKind; code: string };

/** 等 App 收尾上一次的上限。 */
export const CLEANUP_WAIT_MS = 10_000;

const ERROR_KINDS: Readonly<Record<string, IosLoginErrorKind>> = { L01: 'busy', L09: 'network', L13: 'not_ready' };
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

export const getIosLoginView = (): IosLoginView => view;

export function subscribeIosLogin(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** 停掉進行中的這一次：先作廢票，再請 App 停止。finish 已開始回 false。 */
function stopAttempt(): boolean {
  if (view.phase === 'finishing') return false;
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
  close = onClose;
  set(appHandler() ? reopenView ?? { phase: 'idle' } : { phase: 'unsupported' });
  reopenView = null;
  const stopBridge = onAppLogin((phase) => {
    if (phase === 'ok') done();
    else if (phase === 'finishing' && view.phase === 'waiting') set({ phase: 'finishing' });
    // 失敗的原因等 App 回覆代號
    else if (phase === 'failed' && view.phase === 'finishing') set({ phase: 'waiting' });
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

/** 按「用 LINE 登入」。沒勾同意不做任何事；進行中再按沒有作用；上一次還在收尾就等它做完自動開始。 */
export async function startIosLogin(agreed: boolean): Promise<void> {
  if (!agreed || !close || view.phase === 'waiting' || view.phase === 'finishing') return;
  const app = appHandler();
  if (!app) {
    set({ phase: 'unsupported' });
    return;
  }
  const mine = ++attempt;
  set({ phase: 'waiting' });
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
  resetAppLogin(IOS_CONSENT_VERSION);
  sentAttempt = mine;
  const reply = (async () => {
    try {
      return await app.postMessage({ type: 'line' });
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
  if (mine === attempt) await applyReply(result);
}

async function applyReply(reply: unknown): Promise<void> {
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
  set({ phase: 'error', kind: ERROR_KINDS[code] ?? 'failed', code });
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
  if (view.phase === 'waiting' || view.phase === 'finishing') return false;
  if (close) {
    if (view.phase !== 'unsupported') set(INTERRUPTED);
    return true;
  }
  reopenView = INTERRUPTED;
  emit('auth:mobile-login-hint', {});
  return true;
}
