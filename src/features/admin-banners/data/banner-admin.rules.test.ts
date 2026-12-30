// @vitest-environment node
/**
 * 橫幅人工操作（橫幅＋操作日誌同一批寫入）× 未修改的 Firestore Rules（emulator）。
 * 用真的 saveBanner／delistBanner／relistBanner／clearBannerSlot 寫入，不自己拼資料形狀。
 * 未明確啟用時整組 skip；啟用但缺少 emulator／依賴時必須失敗，不偽裝通過。
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase/firestore';
import { clearBannerSlot, delistBanner, relistBanner, saveBanner, type BannerActor, type BannerDeps } from './banner-admin';

interface RulesContext { firestore(): Firestore }
interface RulesEnvironment {
  authenticatedContext(uid: string, claims?: Record<string, unknown>): RulesContext;
  withSecurityRulesDisabled(run: (context: RulesContext) => Promise<void>): Promise<void>;
  clearFirestore(): Promise<void>;
  cleanup(): Promise<void>;
}
interface RulesTesting {
  initializeTestEnvironment(config: { projectId: string; firestore: { host: string; port: number; rules: string } }): Promise<RulesEnvironment>;
}

const enabled = process.env.RUN_FIRESTORE_RULES_TESTS === '1';
const ADMIN = 'Uaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1';
const HELPER = 'Ubbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2';
const USER = 'Uccccccccccccccccccccccccccccccc3';
const URL_A = 'https://a.site.example/start/?ref=1';
const target = { id: 'ban1', docId: 'ban1', slot: '1', slotName: '舊名稱', linkUrl: '', inAppUrl: '', status: 'active', unpublishAt: '' } as const;
const write = {
  title: '新標題', subtitle: '', titleColor: '#ffffff', subtitleColor: '#e5edf8', slotName: '開團教學', linkUrl: URL_A, inAppUrl: URL_A,
  image: null, publishAt: '2026/12/30 12:00', unpublishAt: null, status: 'active',
} as unknown as Parameters<typeof saveBanner>[1];

let env: RulesEnvironment;
let sdk: typeof import('firebase/firestore');

describe.skipIf(!enabled)('橫幅與操作日誌同批寫入 × 未修改的 Firestore Rules', () => {
  beforeAll(async () => {
    const address = process.env.FIRESTORE_EMULATOR_HOST || '';
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(address)) throw new Error('FIRESTORE_EMULATOR_HOST must explicitly target localhost');
    const [host, port] = address.split(':');
    const require = createRequire(resolve('package.json'));
    const modulePath = require.resolve('@firebase/rules-unit-testing', { paths: [process.cwd(), resolve('../FC')] });
    sdk = createRequire(modulePath)('firebase/firestore') as typeof sdk;
    env = await (require(modulePath) as RulesTesting).initializeTestEnvironment({
      projectId: 'demo-banner-admin',
      firestore: { host: host!, port: Number(port), rules: readFileSync(resolve('emulator/firestore.rules'), 'utf8') },
    });
  });
  beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await sdk.setDoc(sdk.doc(db, 'users', ADMIN), { uid: ADMIN, role: 'admin' });
      await sdk.setDoc(sdk.doc(db, 'users', HELPER), { uid: HELPER, role: 'coach' });
      await sdk.setDoc(sdk.doc(db, 'users', USER), { uid: USER, role: 'user' });
      await sdk.setDoc(sdk.doc(db, 'rolePermissions', 'coach'), { permissions: ['admin.banners.entry'] });
      await sdk.setDoc(sdk.doc(db, 'banners', 'ban1'), { slot: 1, status: 'active', title: '舊標題' });
    });
  });
  afterAll(async () => { await env?.cleanup(); });

  // 前端權限一律放行，才測得到規則本身。
  const actorOf = (uid: string): BannerActor => ({ uid, displayName: '測試', hasPermission: () => true });
  const depsOf = (uid: string, role: string): BannerDeps => ({
    getFirebase: async () => ({ db: env.authenticatedContext(uid, { role }).firestore() }),
    loadSdk: async () => sdk as never,
  });
  async function read(): Promise<{ title: unknown; status: unknown; inAppUrl: unknown; logs: Record<string, unknown>[] }> {
    let out = {} as Awaited<ReturnType<typeof read>>;
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const banner = (await sdk.getDoc(sdk.doc(db, 'banners', 'ban1'))).data() ?? {};
      const logs = (await sdk.getDocs(sdk.collection(db, 'operationLogs'))).docs.map((d) => d.data());
      out = { title: banner.title, status: banner.status, inAppUrl: banner.inAppUrl, logs };
    });
    return out;
  }

  it.each([['管理員', ADMIN, 'admin'], ['有首頁管理權限的角色', HELPER, 'coach']])('%s儲存：橫幅與兩筆紀錄都寫入', async (_name, uid, role) => {
    await saveBanner(target, write, actorOf(uid), depsOf(uid, role));
    const now = await read();
    expect(now).toMatchObject({ title: '新標題', inAppUrl: URL_A });
    expect(now.logs.map((l) => l.type).sort()).toEqual(['banner_consent', 'banner_edit']);
    expect(now.logs.every((l) => l.actorUid === uid)).toBe(true);
  });

  it('下架、上架、清空：都寫入', async () => {
    const deps = depsOf(HELPER, 'coach');
    await delistBanner(target, actorOf(HELPER), deps);
    expect((await read()).status).toBe('expired');
    await relistBanner(target, actorOf(HELPER), deps);
    expect((await read()).status).toBe('active');
    await clearBannerSlot(target, actorOf(HELPER), deps);
    const now = await read();
    expect(now.status).toBe('empty');
    expect(now.logs.map((l) => l.type).sort()).toEqual(['banner_delete', 'banner_toggle', 'banner_toggle']);
  });

  it.each([['紀錄的操作者不是登入者', HELPER, 'coach', ADMIN], ['沒有首頁管理權限', USER, 'user', USER]])('%s：整批拒絕，橫幅不變、沒有紀錄', async (_name, uid, role, actorUid) => {
    await expect(saveBanner(target, write, actorOf(actorUid), depsOf(uid, role))).rejects.toMatchObject({ code: 'permission-denied' });
    expect(await read()).toMatchObject({ title: '舊標題', status: 'active', logs: [] });
  });
});
