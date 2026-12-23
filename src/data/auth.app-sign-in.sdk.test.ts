import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import type { Auth, Persistence } from 'firebase/auth';

// App 登入（A2）配真的 firebase/auth，只假造網路：確認攔截回呼與登出判斷在真 SDK 上成立。
const h = vi.hoisted(() => ({ auth: null as unknown }));

// vitest 預設解析到 node 版（browserLocalPersistence 是空殼），這裡改用瀏覽器版。
vi.mock('firebase/auth', () => import('../../node_modules/@firebase/auth/dist/esm/index.js' as string));
vi.mock('./firebase', () => ({ getFirebase: async () => ({ auth: h.auth }), shouldUseEmulator: () => false }));

const b64 = (value: unknown): string =>
  btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const tokenFor = (uid: string): string => `${b64({ alg: 'RS256' })}.${b64({ uid })}.fake-signature`;
const APP_UID = 'U-app-fake';
const OTHER_UID = 'U-other-fake';

/** 假的 Identity Toolkit：idToken 內帶 uid，lookup 照它回帳號。gates 可擋住某個帳號的回應。 */
const gates = new Map<string, Promise<void>>();
const requested: string[] = [];
const json = (body: unknown): Response =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = String(input instanceof Request ? input.url : input);
  const body = JSON.parse(String(init?.body ?? '{}')) as { token?: string; idToken?: string };
  const uidOf = (jwt: string): string => {
    const payload = JSON.parse(atob(jwt.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/'))) as { uid?: string; sub?: string };
    return (payload.uid ?? payload.sub)!;
  };
  if (url.includes('accounts:signInWithCustomToken')) {
    const uid = uidOf(body.token!);
    requested.push(uid);
    await gates.get(uid);
    const now = Math.floor(Date.now() / 1000);
    const idToken = `${b64({ alg: 'RS256' })}.${b64({ sub: uid, iat: now, exp: now + 3600, auth_time: now })}.sig`;
    return json({ idToken, refreshToken: 'fake-refresh', expiresIn: '3600' });
  }
  if (url.includes('accounts:lookup')) {
    return json({ users: [{ localId: uidOf(body.idToken!), createdAt: '0', lastLoginAt: '0' }] });
  }
  throw new Error('未預期的請求');
});

type Sdk = typeof import('firebase/auth');
let sdk: Sdk;
let auth: typeof import('./auth');
let app: FirebaseApp;
let fbAuth: Auth;
// 每案一個 app 名稱：SDK 的記憶體儲存是整個模組共用，同名會讀到上一案的登入。
let appNo = 0;
let appName = '';

async function openAuth(persistence: Persistence): Promise<Auth> {
  app = initializeApp({ apiKey: 'fake-api-key', projectId: 'fake-project', appId: 'fake-app' }, appName);
  const instance = sdk.initializeAuth(app, { persistence });
  await instance.authStateReady();
  h.auth = instance;
  return instance;
}

async function start(): Promise<number> {
  const result = await auth.prepareAppSignIn();
  if (!result.ok) throw new Error(`prepare 失敗：${result.reason}`);
  return result.generation;
}

function hold(uid: string): () => void {
  let release: () => void = () => undefined;
  gates.set(uid, new Promise<void>((resolve) => { release = resolve; }));
  return () => release();
}

beforeEach(async () => {
  vi.resetModules();
  appName = `app-sign-in-sdk-${(appNo += 1)}`;
  localStorage.clear();
  sessionStorage.clear();
  gates.clear();
  requested.length = 0;
  vi.stubGlobal('fetch', fakeFetch);
  sdk = await import('firebase/auth');
  auth = await import('./auth');
});

afterEach(async () => {
  await deleteApp(app);
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('真的 firebase/auth', () => {
  it('成功後 currentUser 是這個帳號', async () => {
    fbAuth = await openAuth(sdk.inMemoryPersistence);
    const generation = await start();
    await auth.signInWithAppToken(tokenFor(APP_UID), generation);
    expect(fbAuth.currentUser?.uid).toBe(APP_UID);
    expect(requested).toEqual([APP_UID]);
  });

  it('送出期間另一個帳號先登入完成：這次失敗，currentUser 仍是另一個帳號', async () => {
    fbAuth = await openAuth(sdk.inMemoryPersistence);
    const generation = await start();
    const release = hold(APP_UID);
    const seen: (string | null)[] = [];
    sdk.onAuthStateChanged(fbAuth, (user) => seen.push(user?.uid ?? null));
    const result = auth.signInWithAppToken(tokenFor(APP_UID), generation).then(() => 'ok', () => 'failed');
    await vi.waitFor(() => expect(requested).toContain(APP_UID));

    await sdk.signInWithCustomToken(fbAuth, tokenFor(OTHER_UID));
    release();

    await expect(result).resolves.toBe('failed');
    expect(fbAuth.currentUser?.uid).toBe(OTHER_UID);
    expect(seen).not.toContain(APP_UID);
  });

  it('送出期間世代作廢、沒有別人登入：最後 currentUser 是 null', async () => {
    fbAuth = await openAuth(sdk.inMemoryPersistence);
    const generation = await start();
    const release = hold(APP_UID);
    const result = auth.signInWithAppToken(tokenFor(APP_UID), generation).then(() => 'ok', () => 'failed');
    await vi.waitFor(() => expect(requested).toContain(APP_UID));

    await start(); // 又一次 prepare：前一個世代作廢
    release();

    await expect(result).resolves.toBe('failed');
    expect(fbAuth.currentUser).toBeNull();
  });

  it('換一個新的 Auth 實例、同一份持久儲存：仍是登入狀態', async () => {
    fbAuth = await openAuth(sdk.browserLocalPersistence);
    const generation = await start();
    await auth.signInWithAppToken(tokenFor(APP_UID), generation);
    const before = fbAuth;
    await deleteApp(app);

    const reopened = await openAuth(sdk.browserLocalPersistence);
    expect(reopened).not.toBe(before);
    expect(reopened.currentUser?.uid).toBe(APP_UID);
  });
});
