// iPhone App 補充說明的同意狀態。只在 iOS App 內載入。
// 給會員 QR、小工具、推播等功能的唯一判斷：confirmedIosConsentUid()（只有「確定已同意」才回代號）。
// 讀不到（斷網、後端錯誤）一律算未確定：不擋瀏覽，但不當成已同意。
// 本機記錄只用來少問一次，不是權限。任何紀錄與錯誤都不含會員代號。

import { on } from '@/core/events';
import { callFn } from '@/data/callables';
import { getFirebase } from '@/data/firebase';
import type { IosAppConsentRequest, IosAppConsentResponse } from '@/data/contract/callables';

import { IOS_CONSENT_VERSION } from './consent-version';

export const IOS_CONSENT_STORAGE_KEY = 'toosterx:auth:ios-consent';
export const IOS_CONSENT_TIMEOUT_MS = 20_000;

/** none＝沒有登入者；unknown＝讀不到。 */
export type IosConsentStatus = 'none' | 'checking' | 'accepted' | 'required' | 'unknown';

export type IosConsentErrorKind = 'network' | 'later' | 'limit' | 'account' | 'version' | 'auth' | 'other';

export class IosConsentError extends Error {
  constructor(readonly kind: IosConsentErrorKind) {
    super(kind);
    this.name = 'IosConsentError';
  }
}

let account: string | null = null;
let status: IosConsentStatus = 'none';
/** 最新版說明：yes＝已同意、不必問或推播還沒開；no＝還沒回答；later＝選過「先不要」。只影響新種類的手機通知，不影響登入。 */
export type IosConsentLatest = 'yes' | 'no' | 'later';
let latest: IosConsentLatest = 'yes';
/** 新版詢問要不要提私訊；後端依私訊推播有沒有開決定。 */
let withChats = false;
/** 使用者自己從推播設定要求同意新版。 */
let asking = false;
/** 每換一次帳號加一號；晚到的舊結果不採用。 */
let generation = 0;
const listeners = new Set<() => void>();

function set(next: IosConsentStatus): void {
  status = next;
  for (const listener of listeners) listener();
}

export const getIosConsentStatus = (): IosConsentStatus => status;
export const getIosConsentAccount = (): string | null => account;
export const getIosConsentLatest = (): IosConsentLatest => latest;
export const isIosLatestWithChats = (): boolean => withChats;
export const isIosLatestAsking = (): boolean => asking;

/** 從推播設定打開新版說明的同意框（選過「先不要」也能再開）。 */
export function askIosLatest(open = true): void {
  asking = open;
  set(status);
}

const latestOf = (reply: IosAppConsentResponse): IosConsentLatest => {
  // 站內信推播還沒開（或後端沒說）：不問
  if (reply.latestAccepted !== false || (reply.latestAsk !== 'inbox' && reply.latestAsk !== 'pm')) return 'yes';
  return reply.latestDeferred === true ? 'later' : 'no';
};

/** 確定已同意目前版本的會員代號；其他情況（含讀不到）回 null。 */
export const confirmedIosConsentUid = (): string | null => (status === 'accepted' ? account : null);

/** 狀態或帳號改變時通知。 */
export function subscribeIosConsent(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function recorded(uid: string): boolean {
  try {
    const value = JSON.parse(localStorage.getItem(IOS_CONSENT_STORAGE_KEY) ?? 'null') as
      { uid?: unknown; version?: unknown } | null;
    return value?.uid === uid && value.version === IOS_CONSENT_VERSION;
  } catch {
    return false;
  }
}

function record(uid: string): void {
  try {
    localStorage.setItem(IOS_CONSENT_STORAGE_KEY, JSON.stringify({ uid, version: IOS_CONSENT_VERSION }));
  } catch {
    /* 存不了就下次再問 */
  }
}

export const IOS_LATEST_SNOOZE_KEY = 'toosterx:auth:ios-consent-snooze';
const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

/** 沒回答就關掉新版詢問：這支手機 7 天內不再主動問。 */
export function snoozeIosLatest(): void {
  try {
    localStorage.setItem(IOS_LATEST_SNOOZE_KEY, JSON.stringify({ uid: account, version: IOS_CONSENT_VERSION, at: Date.now() }));
  } catch {
    /* 存不了：這次開著的期間仍由畫面記住 */
  }
}

export function isIosLatestSnoozed(): boolean {
  try {
    const value = JSON.parse(localStorage.getItem(IOS_LATEST_SNOOZE_KEY) ?? 'null') as
      { uid?: unknown; version?: unknown; at?: unknown } | null;
    if (value?.uid !== account || value.version !== IOS_CONSENT_VERSION || typeof value.at !== 'number') return false;
    const age = Date.now() - value.at;
    return age >= 0 && age < SNOOZE_MS;
  } catch {
    return false;
  }
}

function forgetRecord(): void {
  try {
    localStorage.removeItem(IOS_CONSENT_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

const KINDS: Readonly<Record<string, IosConsentErrorKind>> = {
  TRY_LATER: 'later',
  RATE_LIMITED: 'limit',
  ACCOUNT_NOT_ELIGIBLE: 'account',
  APP_CONSENT_REQUIRED: 'version',
  UNAUTHENTICATED: 'auth',
};
/** 沒有伺服器代號時，這些多半是連線問題。 */
const NETWORK_CODES = /(?:^|\/)(?:unavailable|deadline-exceeded|internal)$/;

function toError(err: unknown): IosConsentError {
  if (err instanceof IosConsentError) return err;
  const { code, message } = (err && typeof err === 'object' ? err : {}) as { code?: unknown; message?: unknown };
  const known = typeof message === 'string' && Object.prototype.hasOwnProperty.call(KINDS, message) ? KINDS[message] : undefined;
  if (known) return new IosConsentError(known);
  return new IosConsentError(typeof code === 'string' && NETWORK_CODES.test(code) ? 'network' : 'other');
}

/** 送出前後都確認登入者還是同一人，避免把甲的回覆套到乙身上。 */
async function call(uid: string, request: IosAppConsentRequest): Promise<IosAppConsentResponse> {
  const same = async (): Promise<boolean> => {
    const { auth } = await getFirebase();
    return account === uid && auth.currentUser?.uid === uid;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      (async () => {
        if (!(await same())) throw new IosConsentError('auth');
        const reply = await callFn('iosAppConsent', request, { timeout: IOS_CONSENT_TIMEOUT_MS });
        if (!(await same())) throw new IosConsentError('auth');
        if (typeof reply?.accepted !== 'boolean') throw new IosConsentError('other');
        return reply;
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new IosConsentError('network')), IOS_CONSENT_TIMEOUT_MS);
      }),
    ]);
  } catch (err) {
    throw toError(err);
  } finally {
    clearTimeout(timer);
  }
}

async function check(): Promise<void> {
  const mine = generation;
  const uid = account!;
  set('checking');
  try {
    const reply = await call(uid, { action: 'status' });
    if (mine !== generation) return;
    latest = latestOf(reply);
    withChats = reply.latestAsk === 'pm';
    if (reply.accepted && reply.latestAccepted === true && reply.latestVersion === IOS_CONSENT_VERSION) record(uid);
    set(reply.accepted ? 'accepted' : 'required');
  } catch {
    if (mine === generation) set('unknown');
  }
}

/** 目前登入者（null＝沒有）。同一人重複呼叫沒有作用。 */
export function setIosConsentAccount(uid: string | null): void {
  if (uid === account) return;
  account = uid;
  generation += 1;
  latest = 'yes';
  asking = false;
  if (uid === null) set('none');
  else if (recorded(uid)) set('accepted');
  else void check();
}

// 換帳號或登出的當下就收回「已同意」，不等畫面重繪。
on('auth:changed', ({ uid }) => setIosConsentAccount(uid));

/** 上次讀不到時再問一次（恢復連線、回到前景、換頁）。 */
export function retryIosConsent(): void {
  if (status === 'unknown' && account !== null) void check();
}

/** 按「同意並繼續」。成功回傳套用函式（讓按鈕先打勾再關框）；失敗丟 IosConsentError。 */
export async function acceptIosConsent(): Promise<() => void> {
  const mine = generation;
  const uid = account;
  if (uid === null) throw new IosConsentError('auth');
  const reply = await call(uid, { action: 'accept', version: IOS_CONSENT_VERSION });
  // 後端現在要的版本比這一頁新：重新載入才拿得到新版
  if (!reply.accepted) throw new IosConsentError('version');
  return () => {
    if (mine !== generation) return;
    record(uid);
    latest = 'yes';
    asking = false;
    set('accepted');
  };
}

/** 新版說明按「先不要」。先收起畫面；沒存到只是下次再問一次。 */
export async function deferIosLatest(): Promise<void> {
  const uid = account;
  const first = latest === 'no';
  latest = 'later';
  askIosLatest(false);
  if (uid === null || !first) return;
  try {
    await call(uid, { action: 'later', version: IOS_CONSENT_VERSION });
  } catch {
    /* 下次打開再問 */
  }
}

/** 撤回同意；成功後本機記錄一起清掉，之後由呼叫端登出。失敗丟 IosConsentError。 */
export async function withdrawIosConsent(): Promise<void> {
  const mine = generation;
  const uid = account;
  if (uid === null) throw new IosConsentError('auth');
  await call(uid, { action: 'withdraw' });
  forgetRecord();
  if (mine === generation) set('required');
}

/** 只給測試用。 */
export function _resetIosConsentForTest(): void {
  account = null;
  generation += 1;
  status = 'none';
  latest = 'yes';
  asking = false;
}
