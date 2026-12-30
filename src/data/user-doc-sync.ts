// 登入後同步 users/{uid} 會員文件（照 A `FirebaseService.createOrUpdateUser`，js/firebase-crud.js）。
//
// 2026-11-09 P1：B 登入流程原本不建會員文件，換站後的新會員報名名字變「用戶」、個人頁「找不到用戶資料」。
// - 不存在：先找 legacy（where lineUserId == uid limit 1），沒有就照 A 新建欄位建立；有就照 A 合併遷移。
// - 已存在：只更新 A 會更新的 displayName／pictureUrl（只用真的 getProfile 結果，見 buildExistingLoginUpdate），
//   lastLogin 超過 10 分鐘才更新（Rules isSafeLoginUpdate）。
//   role、exp、level、lineNotify 等其他欄位一律不寫。
// - auth uid 與 LINE userId 不一致：照 A 拒絕寫入。
// - 只是 Auth 還原的進站（沒有 LINE profile）：文件存在只補 lastLogin（超過 10 分鐘，同 A）；文件不存在才初始化 LIFF 取 profile 建檔。
// - iOS App 內沒有 LIFF：名稱頭像來自 App 登入時存的那份（app-profile.ts），同步成功後刪除；沒有那份也不載入 LIFF。
//   這時只有登入憑證標記為 Apple 的會員會建檔（預設暱稱，沒有 LINE 欄位）；標記不是或讀不到就不建檔。
// - 失敗不阻斷登入：宿主（InboxStoreHost，登入後才載入的延遲 chunk）只記錄結構化警告；成功才寫本機記號，
//   沒寫記號的下次進站會再試一次（不做批次回填，受影響的人下次登入／進站自動建檔）；
//   確定會失敗的（帳號不符、legacy 不可遷移）寫 uid 專屬失敗記號，24 小時內不自動重試；
//   剛重新 LINE 登入（有新鮮 profile）或登出後再登入則照常重試。
// - 本檔只能被延遲 chunk 靜態引用，不得進首頁靜態圖（entry-graph.test.ts 管制）。

import type { Firestore } from 'firebase/firestore';

import { isIosApp } from '@/core/android-app';
import { emit, on } from '@/core/events';

import { isAppleUser } from './apple-member';
import { dropAppProfile, readAppProfile, takeFreshAppProfile } from './app-profile';
import { getFirebase } from './firebase';
import { ensureLiffInit, getReadyLiff } from './liff-init';
import { users } from './paths';
import { pickPrivatePatch, profilePrivateDocRef } from './profile-private';
import {
  assertUserRootCreate,
  buildAppleUserDoc,
  buildExistingLoginUpdate,
  buildLastLoginUpdate,
  buildLegacyMigration,
  buildNewUserDoc,
  isNoopLoginUpdate,
  LAST_LOGIN_REFRESH_MS,
  legacyHasTeam,
  USER_DOC_CREATE_FIELDS,
  USER_DOC_LOGIN_UPDATE_FIELDS,
  USER_ROOT_CREATE_RULES_FIELDS,
  UserDocSyncError,
  type LineLoginProfile,
} from './user-doc-payload';
import { assertAllowedFields } from './write-guard';
import { isReviewerMode } from './reviewer-mode';

type Data = Record<string, unknown>;

/** 照 A `LineAuth` 的 getProfile 8 秒上限。 */
const PROFILE_TIMEOUT_MS = 8000;
/** 成功同步的本機記號（前綴 toosterx:auth，登出時隨帳號資料一併清掉）。 */
export const USER_DOC_SYNCED_KEY = 'toosterx:auth:user-doc';
/** 確定會失敗的本機記號（uid 專屬，同樣登出時清掉）：24 小時內不重試（Flash 審查 P2-3）。 */
export const USER_DOC_FAILED_KEY_PREFIX = 'toosterx:auth:user-doc-fail:';
export const PERMANENT_FAILURE_BACKOFF_MS = 24 * 60 * 60 * 1000;

export type UserDocSyncResult = 'created' | 'migrated' | 'updated' | 'unchanged' | 'skipped' | 'backoff';

/**
 * 自動重試也不會成功的失敗：LINE 帳號與登入帳號不符、legacy 不可自動遷移、payload 不符 Rules。
 * 拿不到 LINE profile（getProfile 逾時、LIFF 暫未登入）與網路／Firestore／LIFF 初始化錯誤都是暫時性，下次進站照常重試。
 */
export function isPermanentFailure(err: unknown): boolean {
  if (!(err instanceof UserDocSyncError)) return false;
  return err.reason === 'line-uid-mismatch'
    || err.reason.startsWith('legacy-not-migratable')
    || err.reason.startsWith('create-');
}

type LiffProfile = { userId?: string; displayName?: string; pictureUrl?: string };

/** 只用到的 LIFF 介面（getProfile、ID token）。 */
export interface LiffProfileSource {
  isLoggedIn(): boolean;
  getProfile(): Promise<LiffProfile>;
  getDecodedIDToken(): { sub?: string; name?: string; picture?: string; email?: string } | null;
  /** signIn（auth.ts）已呼叫過的 getProfile；有就沿用，登入時只呼叫一次。 */
  fcbProfile?: Promise<LiffProfile>;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`[user-doc-sync] getProfile 逾時（${ms}ms）`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

/**
 * 照 A `LineAuth` 取 LINE profile：getProfile，失敗退回 ID token；email 一律取自 ID token。
 * signIn 已取得的 `fcbProfile` 只有 userId 等於 expectedUid 時才沿用；不符或失敗就丟棄、重新呼叫 getProfile（Flash 審查 P2-1）。
 */
export async function readLineProfile(liff: LiffProfileSource, expectedUid?: string): Promise<LineLoginProfile | null> {
  let idToken: ReturnType<LiffProfileSource['getDecodedIDToken']> = null;
  try {
    idToken = liff.getDecodedIDToken();
  } catch {
    idToken = null;
  }
  const email = idToken?.email || null;
  let p: LiffProfile | null = null;
  const stashed = liff.fcbProfile;
  if (stashed) {
    try {
      const s = await withTimeout(stashed, PROFILE_TIMEOUT_MS);
      if (s?.userId && (expectedUid === undefined || s.userId === expectedUid)) p = s;
    } catch {
      p = null;
    }
    if (!p && liff.fcbProfile === stashed) delete liff.fcbProfile;
  }
  try {
    if (!p) p = await withTimeout(liff.getProfile(), PROFILE_TIMEOUT_MS);
    if (p?.userId) {
      return {
        userId: p.userId, displayName: p.displayName ?? null, pictureUrl: p.pictureUrl || null, email, source: 'getProfile',
      };
    }
  } catch {
    // 退回 ID token（照 A Fallback 2）。
  }
  if (idToken?.sub) {
    return {
      userId: idToken.sub, displayName: idToken.name || 'LINE User', pictureUrl: idToken.picture || null, email, source: 'idToken',
    };
  }
  return null;
}

/** 這一頁最後同步（或登入）的帳號：登出時要清掉它的失敗記號。 */
let sessionUid: string | null = null;

/**
 * 登出時丟掉 signIn 留下的 profile（下一位登入者不會沿用），並清掉這個帳號的失敗記號
 * （不依賴外部的帳號資料前綴清理；重新登入一定重新嘗試）。
 */
on('auth:changed', ({ uid }) => {
  if (uid !== null) {
    sessionUid = uid;
    return;
  }
  const liff = getReadyLiff() as LiffProfileSource | null;
  if (liff) delete liff.fcbProfile;
  if (sessionUid) clearFailed(sessionUid);
  sessionUid = null;
  bypassedStash = undefined;
});

/** 已用來略過 backoff 的 fcbProfile；同一份只能略過一次（之後的自動重試照樣受 backoff 限制）。 */
let bypassedStash: Promise<LiffProfile> | undefined;

/** 本次有剛走 signIn 拿到、屬於這個 uid 的 profile：代表使用者剛重新 LINE 登入，略過 backoff。 */
async function hasFreshProfileFor(liff: LiffProfileSource | null, uid: string): Promise<boolean> {
  const stashed = liff?.fcbProfile;
  if (!stashed || stashed === bypassedStash) return false;
  try {
    const p = await withTimeout(stashed, PROFILE_TIMEOUT_MS);
    if (p?.userId !== uid) return false;
  } catch {
    return false;
  }
  bypassedStash = stashed;
  return true;
}

function loggedIn(liff: unknown): LiffProfileSource | null {
  const source = liff as LiffProfileSource | null;
  try {
    return source && source.isLoggedIn() ? source : null;
  } catch {
    return null;
  }
}

/** 本機記號 `${uid}|${ms}`：同一帳號 10 分鐘內同步過、又沒有 LINE profile 可更新時不再讀（lastLogin 也還不到更新時間）。 */
function recentlySynced(uid: string, nowMs: number): boolean {
  try {
    const [markUid, markMs] = (localStorage.getItem(USER_DOC_SYNCED_KEY) ?? '').split('|');
    return markUid === uid && nowMs - Number(markMs) < LAST_LOGIN_REFRESH_MS;
  } catch {
    return false;
  }
}

function markSynced(uid: string, nowMs: number): void {
  try {
    localStorage.setItem(USER_DOC_SYNCED_KEY, `${uid}|${nowMs}`);
    localStorage.removeItem(USER_DOC_FAILED_KEY_PREFIX + uid);
  } catch {
    // 寫不進去只代表下次進站會再確認一次。
  }
}

function recentlyFailed(uid: string, nowMs: number): boolean {
  try {
    const at = Number(localStorage.getItem(USER_DOC_FAILED_KEY_PREFIX + uid));
    return at > 0 && nowMs - at < PERMANENT_FAILURE_BACKOFF_MS;
  } catch {
    return false;
  }
}

function clearFailed(uid: string): void {
  try {
    localStorage.removeItem(USER_DOC_FAILED_KEY_PREFIX + uid);
  } catch {
    // 儲存空間不可用就沒有記號可清。
  }
}

function markFailed(uid: string, nowMs: number): void {
  try {
    localStorage.setItem(USER_DOC_FAILED_KEY_PREFIX + uid, String(nowMs));
  } catch {
    // 寫不進去只代表下次進站會再試一次。
  }
}

async function requireProfile(liff: LiffProfileSource | null, uid: string): Promise<LineLoginProfile> {
  const profile = liff ? await readLineProfile(liff, uid) : null;
  if (!profile) throw new UserDocSyncError('line-profile-unavailable');
  // 照 A：auth uid 必須等於 LINE userId，否則拒絕寫入。
  if (profile.userId !== uid) throw new UserDocSyncError('line-uid-mismatch');
  return profile;
}

async function runSync(uid: string): Promise<UserDocSyncResult> {
  if (!uid) throw new UserDocSyncError('no-uid');
  const nowMs = Date.now();
  // 剛用 LINE 登入（或 Mini App 已初始化 LIFF）時照 A 帶 LINE profile 同步；
  // 只是 Auth 還原的進站沒有 profile，只補 lastLogin（照 A 每次進站超過 10 分鐘更新）。
  const readyLiff = loggedIn(getReadyLiff());
  // App 登入存的暱稱與頭像；代號不是這個帳號的一律不用。
  const app = readAppProfile(uid);
  const appProfile: LineLoginProfile | null = app && {
    userId: uid, displayName: app.displayName, pictureUrl: app.pictureUrl, email: null, source: 'getProfile',
  };
  // backoff 只擋沒有新 profile 的自動重試；剛重新 LINE 登入（有屬於這個 uid 的新鮮 profile）先清掉舊失敗記號再同步，
  // 這次若只遇到暫時性錯誤，下次進站照常重試，不會被舊記號擋 24 小時。
  if (recentlyFailed(uid, nowMs)) {
    if (!takeFreshAppProfile(uid) && !(await hasFreshProfileFor(readyLiff, uid))) return 'backoff';
    clearFailed(uid);
  }
  if (!readyLiff && !app && recentlySynced(uid, nowMs)) return 'skipped';

  const [fs, ctx] = await Promise.all([import('firebase/firestore'), getFirebase()]);
  const assertAuthUid = (): void => {
    if (ctx.auth.currentUser?.uid !== uid) throw new UserDocSyncError('auth-uid-mismatch');
  };
  assertAuthUid();
  // 已登入的人不是存檔那一位：是前一次沒做完留下的，刪掉。
  if (!readAppProfile(uid)) dropAppProfile();
  sessionUid = uid;
  const db = ctx.db as unknown as Firestore;
  const ref = fs.doc(db, users, uid);
  const snap = await fs.getDoc(ref);
  const ts = fs.serverTimestamp();

  let result: UserDocSyncResult;
  // 只有畫面看得到的資料變了（新建／遷移、名稱或頭像改變）才通知重讀 viewer；只補 lastLogin 不通知（省重讀）。
  let visibleChange = true;
  if (snap.exists()) {
    const existing = (snap.data() ?? {}) as Data;
    // 拿不到 profile 時只補 lastLogin；拿到但不是這個帳號照 A 拒寫。
    // App 沒拿到 LINE 個人資料時會送空的：沒有暱稱就當成沒有，免得把會員原本的頭像清掉。
    const profile = (appProfile?.displayName ? appProfile : null) ?? (readyLiff ? await readLineProfile(readyLiff, uid) : null);
    if (profile && profile.userId !== uid) throw new UserDocSyncError('line-uid-mismatch');
    const updates = profile
      ? buildExistingLoginUpdate(existing, profile, nowMs, ts)
      : buildLastLoginUpdate(existing, nowMs, ts);
    visibleChange = (['displayName', 'pictureUrl'] as const).some((key) => key in updates && existing[key] !== updates[key]);
    if (isNoopLoginUpdate(existing, updates)) {
      result = 'unchanged';
    } else {
      assertAllowedFields('users.loginUpdate', updates, USER_DOC_LOGIN_UPDATE_FIELDS);
      assertAuthUid();
      await fs.updateDoc(ref, updates);
      result = 'updated';
    }
  } else if (!appProfile && isIosApp()) {
    const user = ctx.auth.currentUser;
    if (!user || !(await isAppleUser(user))) throw new UserDocSyncError('line-profile-unavailable');
    assertAuthUid();
    const payload = buildAppleUserDoc(uid, ts);
    assertUserRootCreate(payload, uid, ts, USER_DOC_CREATE_FIELDS);
    await fs.setDoc(ref, payload);
    result = 'created';
  } else {
    let liff = readyLiff;
    if (!appProfile && !liff) {
      try {
        liff = loggedIn(await ensureLiffInit());
      } catch (err) {
        throw new UserDocSyncError('liff-init-failed', err);
      }
    }
    const profile = appProfile ?? await requireProfile(liff, uid);
    const legacy = await fs.getDocs(
      fs.query(fs.collection(db, users), fs.where('lineUserId', '==', uid), fs.limit(1)),
    );
    const legacyDoc = legacy.docs[0];
    assertAuthUid();
    if (!legacyDoc) {
      const payload = buildNewUserDoc(uid, profile, ts);
      assertUserRootCreate(payload, uid, ts, USER_DOC_CREATE_FIELDS);
      await fs.setDoc(ref, payload);
      // 會員資料讀取強化：LINE 提供 email 時於建檔成功後另寫私密子文件；失敗只記錄、不影響登入。
      if (profile.email) {
        try {
          await fs.setDoc(
            profilePrivateDocRef(db, uid),
            {
              email: profile.email,
              // 不帶 createdAt：私密文件已存在時 merge 會變成 update，Rules 不允許改 createdAt。
              updatedAt: fs.serverTimestamp(),
            },
            { merge: true },
          );
        } catch (err) {
          const code = (err as { code?: string } | null | undefined)?.code ?? 'unknown';
          // eslint-disable-next-line no-console
          console.debug('[user-doc-sync] private email write skipped', code);
        }
      }
      result = 'created';
    } else {
      // A 用 set merge；目標文件不存在，Rules 走 create，必須通過 isSafeUserRootCreate。
      // 舊文件只要有一個欄位不在 Rules 白名單、值或型別不符，就判定不可自動遷移，不送寫入（Flash 審查 P2-2）。
      // 帶俱樂部的舊文件：Rules 建立只允許 teamId null、teamIds 空，前端不丟俱樂部硬建，判定不可遷移（健檢 C1-03）。
      const legacyData = (legacyDoc.data() ?? {}) as Data;
      if (legacyHasTeam(legacyData)) throw new UserDocSyncError('legacy-not-migratable:has-team');
      const payload = buildLegacyMigration(legacyData, uid, profile, ts);
      try {
        assertUserRootCreate(payload, uid, ts, USER_ROOT_CREATE_RULES_FIELDS);
      } catch (err) {
        const reason = err instanceof UserDocSyncError ? err.reason : 'unknown';
        throw new UserDocSyncError(`legacy-not-migratable:${reason}`, err);
      }
      await fs.setDoc(ref, payload, { merge: true });
      // 會員資料讀取強化：舊文件四欄值於遷移後寫入私密子文件；失敗只記錄、不影響登入。
      const legacyPrivate = pickPrivatePatch(legacyData);
      if (Object.keys(legacyPrivate).length > 0) {
        try {
          await fs.setDoc(
            profilePrivateDocRef(db, uid),
            {
              ...legacyPrivate,
              // 不帶 createdAt：私密文件已存在時 merge 會變成 update，Rules 不允許改 createdAt。
              updatedAt: fs.serverTimestamp(),
            },
            { merge: true },
          );
        } catch (err) {
          const code = (err as { code?: string } | null | undefined)?.code ?? 'unknown';
          // eslint-disable-next-line no-console
          console.debug('[user-doc-sync] private legacy write skipped', code);
        }
      }
      result = 'migrated';
    }
  }
  markSynced(uid, nowMs);
  if (app) dropAppProfile(app.raw);
  if (result !== 'unchanged' && visibleChange) emit('viewer:refresh', {});
  return result;
}

const inflight = new Map<string, Promise<UserDocSyncResult>>();

/** 同一 uid 同時只跑一次；失敗會拋錯（不偽裝成功）。 */
export function syncUserDoc(uid: string): Promise<UserDocSyncResult> {
  const running = inflight.get(uid);
  if (running) return running;
  const run = runSync(uid)
    .catch((err: unknown) => {
      if (isPermanentFailure(err)) markFailed(uid, Date.now());
      throw err;
    })
    .finally(() => {
      if (inflight.get(uid) === run) inflight.delete(uid);
    });
  inflight.set(uid, run);
  return run;
}

/** 宿主用：不阻斷登入，失敗只留結構化警告（不含 uid）；暫時性錯誤下次進站重試，確定會失敗的 24 小時內不重試。 */
export function startUserDocSync(uid: string): Promise<UserDocSyncResult | null> {
  // 審查帳號（3b 設計書 2.3）：登入後的自動寫入一律跳過，否則每次登入都撞 Rules 拒絕。
  if (isReviewerMode()) return Promise.resolve(null);
  return syncUserDoc(uid).catch((err: unknown) => {
    const cause = err instanceof UserDocSyncError ? err.cause : err;
    console.warn('[user-doc-sync] 會員文件同步失敗', {
      reason: err instanceof UserDocSyncError ? err.reason : 'firestore-failed',
      retry: isPermanentFailure(err) ? 'after-24h' : 'next-visit',
      code: (cause as { code?: unknown } | null | undefined)?.code ?? null,
      message: cause instanceof Error ? cause.message : String(cause ?? ''),
    });
    return null;
  });
}

export function _resetUserDocSyncForTest(): void {
  inflight.clear();
  sessionUid = null;
  bypassedStash = undefined;
}
