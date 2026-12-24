// iPhone App 功能通道的網頁端。只有 App 有 toosterxApp 時才載入（ios-login/bridge.ts），
// 舊版 App、瀏覽器、LINE、Android 都不會下載。App 沒回報的功能一律走原本的網頁做法。
// 識別碼只送進 App，不記錄；App 不會經這個通道把資料交回網頁。

import { on } from '@/core/events';
import { getLastKnownAuthUid } from '@/data/auth';

import { accountGate, type AccountGate } from './account-gate';
import type { AppReply, AppWindow } from './types';
import './hit-area.css';

const REPLY_TIMEOUT_MS = 2000;

const handler = () => (window as AppWindow).webkit?.messageHandlers?.toosterxApp;

/** 送一則訊息；沒有通道、被拒或逾時回 null。訊息在呼叫當下就送出（登出後馬上重整也送得到）。 */
export async function postApp(message: Record<string, unknown>, timeoutMs?: number): Promise<AppReply | null> {
  const channel = handler();
  if (!channel) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const sent = channel.postMessage({ v: 1, ...message });
    const reply = await (timeoutMs === undefined ? sent : Promise.race([
      sent,
      new Promise<null>((done) => { timer = setTimeout(() => done(null), timeoutMs); }),
    ]));
    return reply && typeof reply === 'object' ? (reply as AppReply) : null;
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

let hello: Promise<ReadonlySet<string>> | null = null;

function features(): Promise<ReadonlySet<string>> {
  hello ??= postApp({ type: 'hello' }, REPLY_TIMEOUT_MS).then((reply) =>
    new Set(reply?.ok === true && Array.isArray(reply.features)
      ? reply.features.filter((name): name is string => typeof name === 'string')
      : []));
  return hello;
}

export async function appHas(feature: string): Promise<boolean> {
  return Boolean(handler()) && (await features()).has(feature);
}

let installed = false;
let gate: AccountGate = accountGate;
let canAccount = false;
/** 目前登入者；undefined＝還沒判斷完，什麼都不送。 */
let current: string | null | undefined;
/** 最後一次告訴 App 的帳號（null＝已要求清掉；undefined＝不確定）。 */
let told: string | null | undefined;
/** App 確認存好的帳號。 */
let stored: string | null = null;

const watchers = new Set<() => void>();
const notify = (): void => { for (const changed of watchers) changed(); };

/** 目前登入者或 App 存好的帳號有變時通知（小工具用）。 */
export function onAccount(changed: () => void): void {
  watchers.add(changed);
}

export const currentAccount = (): string | null | undefined => current;

/** 可以替這個帳號送資料：是目前登入者、同意已確定、而且 App 回報 account.set 成功。 */
export const accountReady = (uid: string): boolean => current === uid && stored === uid && gate.settled(uid);

function clear(): void {
  if (told === null) return;
  told = null;
  stored = null;
  void postApp({ type: 'account.clear' }).then((reply) => {
    if (reply?.ok !== true && told === null) told = undefined;
  });
}

function sync(): void {
  const uid = current;
  if (!uid || !canAccount || told === uid || !gate.settled(uid)) return;
  if (told) clear();
  told = uid;
  stored = null;
  void postApp({ type: 'account.set', uid }).then((reply) => {
    if (told !== uid) return;
    if (reply?.ok !== true) {
      told = undefined;
      return;
    }
    stored = uid;
    notify();
  });
}

function setAccount(uid: string | null): void {
  const previous = current;
  current = uid;
  // 換帳號一定先清：新帳號不一定會送 set
  if (uid === null || (previous && previous !== uid)) clear();
  sync();
  notify();
}

/** 一開始登出就請 App 清掉，不等登出完成。登出失敗時不補送，下次開頁才再交帳號。 */
function signingOut(): void {
  current = undefined;
  clear();
  notify();
}

/** 開原生會員 QR；App 存的不是這個帳號就回 false（走網頁彈窗）。 */
export async function showNativeQr(uid: string): Promise<boolean> {
  if (!(await appHas('qr')) || stored !== uid) return false;
  return (await postApp({ type: 'qr.show' }, REPLY_TIMEOUT_MS))?.ok === true;
}

/** 只收站內路徑；不合的回 null。 */
function sitePath(path: unknown): string | null {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return null;
  // eslint-disable-next-line no-control-regex
  if (path.length > 2048 || /[\\\s\u0000-\u001f\u007f]/.test(path)) return null;
  const pathname = path.split(/[?#]/)[0] ?? '';
  if (/%2e|%2f|%5c/i.test(pathname) || pathname.split('/').some((part) => part === '.' || part === '..')) return null;
  const url = new URL(path, location.origin);
  return url.origin === location.origin ? url.pathname + url.search + url.hash : null;
}

/** 用點連結的方式換頁，路由照常接手（不整頁重載）。 */
function open(path: unknown): boolean {
  const target = sitePath(path);
  if (target === null) return false;
  const link = document.createElement('a');
  link.href = target;
  document.body.appendChild(link);
  link.click();
  link.remove();
  return true;
}

export function installIosApp(accountState: AccountGate = accountGate): void {
  if (installed || !handler()) return;
  installed = true;
  gate = accountState;
  // 掃碼與點通知的呼叫轉給延後檔；App 叫到才下載。
  Object.defineProperty(window, 'fcbIosApp', {
    value: Object.freeze({
      open,
      openNotification: async (path: unknown, hold: unknown) =>
        (await import('@/features/ios-push/open-notification')).openNotification(path, hold, open),
      scanCode: async (text: unknown, mode: unknown) => (await import('./scan')).scanCode(text, mode),
      scanConfirm: async (ids: unknown, mode: unknown) => (await import('./scan')).scanConfirm(ids, mode),
      scanMode: async (mode: unknown) => (await import('./scan')).scanMode(mode),
      scanClosed: async () => (await import('./scan')).scanClosed(),
    }),
    configurable: true,
  });
  void features().then((list) => {
    canAccount = list.has('account');
    sync();
    // 小工具：先開始聽報名／取消（首頁還沒交資料也要能清）
    if (list.has('widget')) void import('./widget').then((m) => m.startWidget(), () => undefined);
    if (list.has('push')) void import('@/features/ios-push/state').then((m) => m.startIosPush(), () => undefined);
  });
  // 先訂閱再讀目前值：載入可能晚於登入狀態確定
  on('auth:changed', ({ uid }) => setAccount(uid));
  on('auth:signing-out', signingOut);
  gate.watch(sync);
  const known = getLastKnownAuthUid();
  if (known !== undefined) setAccount(known);
}
