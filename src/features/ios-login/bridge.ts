// iOS App 用 LINE SDK 登入後，把網站的登入憑證交進來的唯一入口。只在 iOS App 內載入（App.tsx）。
// App 只能從主頁框呼叫：begin 拿一次性票 → LINE 登入 → finish 交票、憑證與 LINE 暱稱頭像。
// interrupted：登入途中換了頁，App 請新的這一頁重開登入框；只開框，不收資料。
// 票只用來確認「同一頁、同一次登入」，不是安全邊界。憑證、票、暱稱與錯誤內容一律不記錄、不回傳。
// 舊版 App 不會跟著網站更新：既有函式、欄位與 reason 字串不可改名或刪除，只能新增。
// begin 只在登入框勾選同意後發起的那一次給票，並多回 consentVersion（App 要一起送到後端）。

import { APP_SIGN_IN_HOLD_MS, holdForAppSignIn } from '@/core/leaving';
import type { AppWindow } from '@/features/ios-app/types';

type Reason = 'unavailable' | 'signed_in' | 'busy' | 'bad_ticket' | 'expired' | 'failed';
type BeginResult = { ok: true; ticket: string; consentVersion: string } | { ok: false; reason: Reason };
type FinishResult = { ok: true } | { ok: false; reason: Reason };
export type AppLoginPhase = 'finishing' | 'ok' | 'failed';

const SITE_ORIGIN = 'https://toosterx.com';
export const TICKET_TTL_MS = APP_SIGN_IN_HOLD_MS;

let current: { ticket: string; generation: number; expiresAt: number; release: () => void } | null = null;
let beginning = 0;
let finishing = 0;
/** 使用者取消後、App 收尾完成前：晚到的 begin 不給票。 */
let stopped = false;
let stops = 0;
/** 這一次登入勾選同意的版本；null＝沒有勾，不給票。 */
let consented: string | null = null;
const listeners = new Set<(phase: AppLoginPhase) => void>();

const inPlace = (): boolean => window.top === window && location.origin === SITE_ORIGIN;

function newTicket(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
}

function voidTicket(): void {
  current?.release();
  current = null;
}

function notify(phase: AppLoginPhase): void {
  for (const listener of listeners) listener(phase);
}

/** 登入框用：finish 開始與結束時通知。 */
export function onAppLogin(listener: (phase: AppLoginPhase) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** 使用者取消：作廢票，並擋住還沒送到的 begin。finish 已開始就不能取消，回 false。 */
export function stopAppLogin(): boolean {
  if (finishing > 0) return false;
  stopped = true;
  stops += 1;
  consented = null;
  voidTicket();
  return true;
}

/** App 那一次已結束（不帶參數）或要開始新的一次（帶勾選同意的版本）：清掉可能留下的票，恢復接受 begin。 */
export function resetAppLogin(consentVersion?: string): void {
  stopped = false;
  consented = consentVersion ?? null;
  voidTicket();
}

async function begin(): Promise<BeginResult> {
  voidTicket();
  if (!inPlace()) return { ok: false, reason: 'unavailable' };
  if (stopped) return { ok: false, reason: 'busy' };
  const consentVersion = consented;
  if (consentVersion === null) return { ok: false, reason: 'unavailable' };
  const stopsBefore = stops;
  beginning += 1;
  try {
    const auth = await import('@/data/auth');
    const start = await auth.prepareAppSignIn();
    if (!start.ok) return start;
    if (stops !== stopsBefore || consented !== consentVersion) return { ok: false, reason: 'busy' };
    voidTicket();
    // 用時間戳比對到期：切到 LINE 時網頁會暫停，計時器不可靠
    current = {
      ticket: newTicket(),
      generation: start.generation,
      expiresAt: Date.now() + TICKET_TTL_MS,
      release: holdForAppSignIn(),
    };
    return { ok: true, ticket: current.ticket, consentVersion };
  } catch {
    return { ok: false, reason: 'unavailable' };
  } finally {
    beginning -= 1;
  }
}

async function finish(ticket: unknown, token: unknown, profile?: unknown): Promise<FinishResult> {
  // 任何等待之前先作廢票，不論成敗
  const held = current;
  current = null;
  if (!held) return { ok: false, reason: 'bad_ticket' };
  let result: FinishResult = { ok: false, reason: 'failed' };
  let sent = false;
  try {
    if (ticket !== held.ticket) return (result = { ok: false, reason: 'bad_ticket' });
    if (Date.now() >= held.expiresAt) return (result = { ok: false, reason: 'expired' });
    if (!inPlace()) return (result = { ok: false, reason: 'unavailable' });
    if (typeof token !== 'string' || token === '') return result;
    sent = true;
    finishing += 1;
    notify('finishing');
    const auth = await import('@/data/auth');
    // 舊版 App 不帶 profile
    if (profile == null) await auth.signInWithAppToken(token, held.generation);
    else await auth.signInWithAppToken(token, held.generation, profile);
    return (result = { ok: true });
  } catch {
    return result;
  } finally {
    held.release();
    if (sent) {
      finishing -= 1;
      notify(result.ok ? 'ok' : 'failed');
    }
  }
}

async function interrupted(): Promise<FinishResult> {
  if (!inPlace()) return { ok: false, reason: 'unavailable' };
  const busy = (): boolean => current !== null || beginning > 0 || finishing > 0;
  if (busy()) return { ok: false, reason: 'busy' };
  try {
    const [auth, { releaseFirebaseAuthHold }, { showInterrupted }] = await Promise.all([
      import('@/data/auth'), import('@/data/firebase'), import('./controller'),
    ]);
    // 首頁會暫緩登入元件，不放行會等到上限
    releaseFirebaseAuthHold();
    const reason = await auth.checkAppSignIn();
    if (reason) return { ok: false, reason };
    return !busy() && showInterrupted() ? { ok: true } : { ok: false, reason: 'busy' };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}

export function installIosLogin(): void {
  Object.defineProperty(window, 'fcbIosLogin', { value: Object.freeze({ begin, finish, interrupted }), configurable: true });
  // App 的其他功能另走 toosterxApp 通道；有這個通道才下載（舊版 App 沒有）。
  if ((window as AppWindow).webkit?.messageHandlers?.toosterxApp) {
    void import('@/features/ios-app/bridge').then((m) => m.installIosApp(), () => undefined);
  }
}
