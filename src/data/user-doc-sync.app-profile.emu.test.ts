// @vitest-environment node
/**
 * iOS App 登入 → 建會員文件，走真的 Firebase SDK、Auth 與 Firestore 模擬器和未修改的 Rules。
 * 要同時指定兩個本機模擬器才跑，否則整組略過：
 * FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
 *   npx --no-install vitest run src/data/user-doc-sync.app-profile.emu.test.ts
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FirebaseApp } from 'firebase/app';
import type { Auth } from 'firebase/auth';
import type { Firestore } from 'firebase/firestore';

const h = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => h.ctx, shouldUseEmulator: () => false, releaseFirebaseAuthHold: () => undefined }));

import { on } from '@/core/events';

import { APP_PROFILE_KEY, saveAppProfile } from './app-profile';
import { buildUnsignedCustomToken, onAuthChanged, prepareAppSignIn, signInWithAppToken } from './auth';
import { _resetUserDocSyncForTest, syncUserDoc } from './user-doc-sync';

const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '';
const dbHost = process.env.FIRESTORE_EMULATOR_HOST ?? '';
const LOCAL = /^(127\.0\.0\.1|localhost):\d+$/;
const PROJECT = 'demo-fcb-app-login';
const APP_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) Mobile/15E148 ToosterXiOS/1.0';

interface StoredDoc { fields: Record<string, { stringValue?: string; nullValue?: null }>; createTime: string; updateTime: string }

describe.skipIf(!authHost || !dbHost)('App 登入建會員文件（模擬器）', () => {
  let app: FirebaseApp;
  let auth: Auth;
  let db: Firestore;
  let authSdk: typeof import('firebase/auth');
  let fs: typeof import('firebase/firestore');
  let deleteApp: (target: FirebaseApp) => Promise<void>;
  let n = 0;
  let uid = '';

  beforeAll(async () => {
    if (!LOCAL.test(authHost) || !LOCAL.test(dbHost)) throw new Error('模擬器必須在本機');
    const appSdk = await import('firebase/app');
    authSdk = await import('firebase/auth');
    fs = await import('firebase/firestore');
    deleteApp = appSdk.deleteApp;
    app = appSdk.initializeApp({ projectId: PROJECT, apiKey: 'demo-key' });
    auth = authSdk.initializeAuth(app, { persistence: authSdk.inMemoryPersistence });
    authSdk.connectAuthEmulator(auth, `http://${authHost}`, { disableWarnings: true });
    db = fs.getFirestore(app);
    const [host, port] = dbHost.split(':');
    fs.connectFirestoreEmulator(db, host!, Number(port));
    h.ctx = { app, auth, db };
  });
  afterAll(async () => { if (app) await deleteApp(app); });

  beforeEach(() => {
    const store: Record<string, string> = {};
    // Object.keys(localStorage) 要列得出鍵，所以方法放在原型上
    vi.stubGlobal('localStorage', Object.setPrototypeOf(store, {
      getItem: (key: string) => (Object.hasOwn(store, key) ? store[key]! : null),
      setItem: (key: string, value: string) => { store[key] = value; },
      removeItem: (key: string) => { delete store[key]; },
    }));
    vi.stubGlobal('navigator', { userAgent: APP_UA });
    _resetUserDocSyncForTest();
    uid = `Ufake${Date.now().toString(36)}${n += 1}`;
  });
  afterEach(async () => {
    await authSdk.signOut(auth);
    vi.unstubAllGlobals();
  });

  async function login(profile?: unknown, claims: Record<string, unknown> = {}): Promise<void> {
    const start = await prepareAppSignIn();
    if (!start.ok) throw new Error(start.reason);
    await signInWithAppToken(buildUnsignedCustomToken(uid, claims, Math.floor(Date.now() / 1000)), start.generation, profile);
  }

  /** 以模擬器管理者身分直接讀，不經 Rules。 */
  async function stored(): Promise<StoredDoc | null> {
    const res = await fetch(`http://${dbHost}/v1/projects/${PROJECT}/databases/(default)/documents/users/${uid}`, {
      headers: { Authorization: 'Bearer owner' },
    });
    return res.status === 404 ? null : await res.json() as StoredDoc;
  }

  it('登入監聽比登入函式先跑：照樣建檔成功，只寫一次，暫存刪除', { repeats: 9 }, async () => {
    const order: string[] = [];
    let synced: Promise<unknown> | null = null;
    // 和 App 相同：監聽 → auth:changed → 會員文件同步
    const stopEvent = on('auth:changed', ({ uid: who }) => {
      if (who !== uid || synced) return;
      order.push('listener');
      synced = syncUserDoc(who);
    });
    const stopAuth = onAuthChanged(() => undefined);
    try {
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      await login({ displayName: '假名', pictureUrl: 'https://p.example/a' });
      order.push('login');
      await expect(synced).resolves.toBe('created');
    } finally {
      stopAuth();
      stopEvent();
    }
    expect(order).toEqual(['listener', 'login']);
    const doc = await stored();
    expect(doc!.fields.displayName).toEqual({ stringValue: '假名' });
    expect(doc!.fields.pictureUrl).toEqual({ stringValue: 'https://p.example/a' });
    expect(doc!.fields.lineUserId).toEqual({ stringValue: uid });
    expect(doc!.updateTime).toBe(doc!.createTime);
    expect(localStorage.getItem(APP_PROFILE_KEY)).toBeNull();
  });

  it('舊會員再登入：更新暱稱頭像', async () => {
    await login({ displayName: '舊名', pictureUrl: null });
    await expect(syncUserDoc(uid)).resolves.toBe('created');
    await authSdk.signOut(auth);
    await login({ displayName: '新名', pictureUrl: 'https://p.example/b' });
    await expect(syncUserDoc(uid)).resolves.toBe('updated');
    expect((await stored())!.fields.displayName).toEqual({ stringValue: '新名' });
  });

  it('舊版 App 不帶個人資料：登入成功但不建檔', async () => {
    await login();
    expect(auth.currentUser?.uid).toBe(uid);
    await expect(syncUserDoc(uid)).rejects.toMatchObject({ reason: 'line-profile-unavailable' });
    expect(await stored()).toBeNull();
  });

  it('Apple 登入：不留暫存、建檔沒有 LINE 欄位；改過的暱稱再登入不變', async () => {
    await login(undefined, { authSource: 'apple' });
    expect(localStorage.getItem(APP_PROFILE_KEY)).toBeNull();
    await expect(syncUserDoc(uid)).resolves.toBe('created');
    const { fields } = (await stored())!;
    expect(fields.displayName).toEqual({ stringValue: '新會員' });
    expect(Object.keys(fields)).not.toContain('lineUserId');
    expect(Object.keys(fields)).not.toContain('pictureUrl');
    await fs.updateDoc(fs.doc(db, 'users', uid), { displayName: '我改的' });
    await authSdk.signOut(auth);
    _resetUserDocSyncForTest();
    await login(undefined, { authSource: 'apple' });
    await syncUserDoc(uid);
    expect((await stored())!.fields.displayName).toEqual({ stringValue: '我改的' });
  });

  it('本機留有別人的暫存：不採用、不建檔', async () => {
    await login();
    saveAppProfile('Uother', { displayName: '別人', pictureUrl: null });
    await expect(syncUserDoc(uid)).rejects.toMatchObject({ reason: 'line-profile-unavailable' });
    expect(await stored()).toBeNull();
    expect(localStorage.getItem(APP_PROFILE_KEY)).toBeNull();
  });
});
