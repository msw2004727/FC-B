// iPhone App 推播的網站端：狀態、登記、關閉。只在 App 回報有 push 功能時載入（ios-app/bridge.ts）。
// 格式以 App 端的橋接契約為準。解除登記由 App 做；登出與換帳號由 bridge.ts 的 account.clear／account.set 通知 App。
// 只有「目前登入者、確定已同意、App 已收下這個帳號」（accountReady）才動作，每次等待之後都重新確認。
// 裝置代號與解除碼雜湊只從 App 轉交後端：不存、不放進狀態、不寫紀錄；錯誤一律只轉成固定結果。

import { callFn } from '@/data/callables';
import type { IosPushDeviceRequest, IosPushDeviceResponse } from '@/data/contract/callables';
import { getFirebase } from '@/data/firebase';
import { accountReady, appHas, currentAccount, onAccount, postApp } from '@/features/ios-app/bridge';

const LOCAL_TIMEOUT_MS = 5_000;
const CALL_TIMEOUT_MS = 20_000;

/** hidden＝不顯示（還不確定、總開關沒開、讀不到都算）。 */
export type IosPushView = 'hidden' | 'off' | 'on' | 'blocked';
export type IosPushResult = 'on' | 'off' | 'blocked' | 'failed' | 'stale';

interface Device {
  uid: string;
  permission: 'authorized' | 'denied' | 'undetermined';
  enabled: boolean;
}

let started = false;
/** 畫面用到了才問後端有沒有開放。 */
let wanted = false;
let device: Device | null = null;
/** 後端回答過的開放狀態，只留在記憶體。 */
let gate: { uid: string; open: boolean } | null = null;
let busy = false;
/** 所有動作排隊做，靜默登記和使用者按的不會交錯。 */
let tail: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();

const publish = (): void => { for (const listener of listeners) listener(); };

function queue<T>(job: () => Promise<T>): Promise<T> {
  const run = tail.then(job);
  tail = run.catch(() => undefined);
  return run;
}

export function subscribeIosPush(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function iosPushView(uid: string): IosPushView {
  if (!accountReady(uid) || device?.uid !== uid || gate?.uid !== uid || !gate.open) return 'hidden';
  if (device.enabled) return 'on';
  return device.permission === 'denied' ? 'blocked' : 'off';
}

export const iosPushBusy = (): boolean => busy;

/** 活動頁那一列：系統還沒問過這個人才出現；開過或拒絕過之後都從個人頁處理。 */
export const iosPushAskable = (uid: string): boolean =>
  iosPushView(uid) === 'off' && device?.permission === 'undetermined';

/** 送出前後都確認登入者還是同一人，避免登記到別人名下。 */
async function send(uid: string, request: IosPushDeviceRequest): Promise<IosPushDeviceResponse | null> {
  const { auth } = await getFirebase();
  const same = (): boolean => accountReady(uid) && auth.currentUser?.uid === uid;
  if (!same()) return null;
  const reply = await callFn('iosPushDevice', request, { timeout: CALL_TIMEOUT_MS });
  return same() ? reply : null;
}

async function isOpen(uid: string): Promise<boolean> {
  if (gate?.uid === uid) return gate.open;
  try {
    const reply = await send(uid, { action: 'status' });
    if (!reply) return false;
    gate = { uid, open: reply.open === true };
    return gate.open;
  } catch {
    // 讀不到：不顯示，下次再問
    return false;
  }
}

async function readDevice(uid: string): Promise<boolean> {
  const reply = await postApp({ type: 'push.status', uid }, LOCAL_TIMEOUT_MS);
  const permission = reply?.ok === true ? reply.permission : undefined;
  const known = permission === 'authorized' || permission === 'denied' || permission === 'undetermined';
  device = known && accountReady(uid) ? { uid, permission, enabled: reply?.enabled === true } : null;
  return device !== null && reply?.refresh === true;
}

/** App 交代號 → 後端登記 → 回報 App。後端沒成功就不回報，App 不會當成已開啟。 */
async function register(uid: string): Promise<IosPushResult> {
  try {
    const given = await postApp({ type: 'push.enable', uid });
    if (!accountReady(uid)) return 'stale';
    if (given?.ok !== true) return given?.reason === 'denied' ? 'blocked' : 'failed';
    const { token, releaseHash, appVersion } = given;
    if (typeof token !== 'string' || typeof releaseHash !== 'string') return 'failed';
    const saved = await send(uid, {
      action: 'register', token, releaseHash, ...(typeof appVersion === 'string' ? { appVersion } : {}),
    });
    if (!saved) return 'stale';
    if (saved.ok !== true) return 'failed';
    const confirmed = await postApp({ type: 'push.confirm', uid, releaseHash }, LOCAL_TIMEOUT_MS);
    return confirmed?.ok === true ? 'on' : 'failed';
  } catch (err) {
    if ((err as { message?: unknown } | null)?.message === 'IOS_PUSH_NOT_OPEN') gate = { uid, open: false };
    return 'failed';
  }
}

async function check(): Promise<void> {
  const uid = currentAccount();
  if (!uid || !accountReady(uid) || !(await appHas('push'))) {
    device = null;
    publish();
    return;
  }
  const refresh = await readDevice(uid);
  if (device && (wanted || refresh) && (await isOpen(uid)) && refresh) {
    await register(uid);
    await readDevice(uid);
  }
  publish();
}

const recheck = (): void => { void queue(check); };

/** 每頁一次：帳號交給 App 之後核對一次，之後換帳號、回到前景再核對。 */
export function startIosPush(): void {
  if (started) return;
  started = true;
  onAccount(() => {
    // 帳號變了：畫面先收起，再重新核對
    publish();
    recheck();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') recheck();
  });
  recheck();
}

/** 畫面要顯示時呼叫；已經有答案就不再問。 */
export async function wantIosPush(uid: string): Promise<void> {
  startIosPush();
  const first = !wanted;
  wanted = true;
  if (first || gate?.uid !== uid || device?.uid !== uid) recheck();
  await tail;
}

async function act(uid: string, job: () => Promise<IosPushResult>): Promise<IosPushResult> {
  busy = true;
  publish();
  try {
    return await queue(async () => {
      if (iosPushView(uid) === 'hidden') return 'stale';
      const result = await job();
      if (accountReady(uid)) await readDevice(uid);
      return result;
    });
  } finally {
    busy = false;
    publish();
  }
}

export function enableIosPush(uid: string): Promise<IosPushResult> {
  return act(uid, async () => (iosPushView(uid) === 'on' ? 'on' : register(uid)));
}

export function disableIosPush(uid: string): Promise<IosPushResult> {
  return act(uid, async () => ((await postApp({ type: 'push.disable' }))?.ok === true ? 'off' : 'failed'));
}

/** 打開系統的通知設定；回來時由回到前景的核對更新畫面。 */
export async function openIosPushSettings(uid: string): Promise<boolean> {
  return accountReady(uid) && (await postApp({ type: 'push.settings' }))?.ok === true;
}
