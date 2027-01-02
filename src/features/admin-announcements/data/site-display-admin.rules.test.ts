// @vitest-environment node
/**
 * 站台顯示設定（siteThemes/siteDisplay）寫入 × 未修改的 Firestore Rules（emulator）。
 * 寫入形狀對應 `saveSiteDisplayField`：setDoc(siteThemes/siteDisplay, { <SITE_DISPLAY_FIELDS 之一；開主題時兩個主題一起寫>, updatedAt, updatedBy }, { merge: true })。
 *
 * RUN_FIRESTORE_RULES_TESTS=1 FIRESTORE_EMULATOR_HOST=127.0.0.1:8080  *   node node_modules/vitest/vitest.mjs run src/features/admin-announcements/data/site-display-admin.rules.test.ts
 *
 * 未明確啟用時整組 skip；啟用但缺少 emulator／依賴時必須失敗，不偽裝通過。
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase/firestore';
import { siteDisplayPatch } from '@/data/site-display';

interface RulesContext { firestore(): Firestore }
interface RulesEnvironment {
  authenticatedContext(uid: string, claims?: Record<string, unknown>): RulesContext;
  unauthenticatedContext(): RulesContext;
  withSecurityRulesDisabled(run: (context: RulesContext) => Promise<void>): Promise<void>;
  clearFirestore(): Promise<void>;
  cleanup(): Promise<void>;
}
interface RulesTesting {
  initializeTestEnvironment(config: {
    projectId: string; firestore: { host: string; port: number; rules: string };
  }): Promise<RulesEnvironment>;
  assertFails(promise: Promise<unknown>): Promise<unknown>;
  assertSucceeds<T>(promise: Promise<T>): Promise<T>;
}

const enabled = process.env.RUN_FIRESTORE_RULES_TESTS === '1';
const SUPER = 'Usuper000000000000000000000000001';
const ADMIN = 'Uadmin000000000000000000000000002';
const USER = 'Uuser0000000000000000000000000003';

let env: RulesEnvironment;
let testing: RulesTesting;
let sdk: typeof import('firebase/firestore');

describe.skipIf(!enabled)('站台顯示設定 siteThemes/siteDisplay × 未修改的 Firestore Rules', () => {
  beforeAll(async () => {
    const address = process.env.FIRESTORE_EMULATOR_HOST || '';
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(address)) {
      throw new Error('FIRESTORE_EMULATOR_HOST must explicitly target localhost');
    }
    const [host, port] = address.split(':');
    const require = createRequire(resolve('package.json'));
    const modulePath = require.resolve('@firebase/rules-unit-testing', {
      paths: [process.cwd(), resolve('../FC')],
    });
    testing = require(modulePath) as RulesTesting;
    sdk = createRequire(modulePath)('firebase/firestore') as typeof sdk;
    env = await testing.initializeTestEnvironment({
      projectId: 'demo-site-display',
      firestore: {
        host: host!,
        port: Number(port),
        rules: readFileSync(resolve('emulator/firestore.rules'), 'utf8'),
      },
    });
  });
  beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await sdk.setDoc(sdk.doc(db, 'users', SUPER), { uid: SUPER, role: 'super_admin' });
      await sdk.setDoc(sdk.doc(db, 'users', ADMIN), { uid: ADMIN, role: 'admin' });
      await sdk.setDoc(sdk.doc(db, 'users', USER), { uid: USER, role: 'user' });
    });
  });
  afterAll(async () => { await env?.cleanup(); });

  const dbOf = (uid: string): Firestore => env.authenticatedContext(uid).firestore();
  // 對應 saveSiteDisplayField 的寫入形狀：一次一個開關，merge。
  const save = (uid: string, value: boolean, field: 'xmas' | 'newYear' | 'snow' | 'fireworks' | 'contactFab' | 'pwaFab' | 'dailyAppPrompt' = 'xmas') => {
    const db = dbOf(uid);
    return sdk.setDoc(
      sdk.doc(db, 'siteThemes', 'siteDisplay'),
      { ...siteDisplayPatch(field, value), updatedAt: sdk.serverTimestamp(), updatedBy: uid },
      { merge: true },
    );
  };

  it('super_admin 建立與更新：允許', async () => {
    await testing.assertSucceeds(save(SUPER, true));
    await testing.assertSucceeds(save(SUPER, false, 'contactFab'));
    await testing.assertSucceeds(save(SUPER, false, 'pwaFab'));
    await testing.assertSucceeds(save(SUPER, true, 'dailyAppPrompt'));
    await testing.assertSucceeds(save(SUPER, true, 'newYear'));
    await testing.assertSucceeds(save(SUPER, true, 'snow'));
    await testing.assertSucceeds(save(SUPER, true, 'fireworks'));
  });

  it('admin 寫入：允許（isAdmin 通道）', async () => {
    await testing.assertSucceeds(save(ADMIN, true));
  });

  it('一般使用者寫入：拒絕', async () => {
    await testing.assertFails(save(USER, true));
    await testing.assertFails(save(USER, true, 'dailyAppPrompt'));
    await testing.assertFails(save(USER, false, 'contactFab'));
    await testing.assertFails(save(USER, true, 'fireworks'));
  });

  it('未登入寫入：拒絕', async () => {
    const db = env.unauthenticatedContext().firestore();
    await testing.assertFails(sdk.setDoc(sdk.doc(db, 'siteThemes', 'siteDisplay'), { pwaFab: false }, { merge: true }));
  });

  it('未登入讀取：允許（首頁訪客也要能讀開關）', async () => {
    await testing.assertSucceeds(save(SUPER, true));
    const db = env.unauthenticatedContext().firestore();
    const snap = await testing.assertSucceeds(sdk.getDoc(sdk.doc(db, 'siteThemes', 'siteDisplay')));
    expect(snap.data()?.xmas).toBe(true);
  });

  it('super_admin 刪除：拒絕（Rules delete: false）', async () => {
    await testing.assertSucceeds(save(SUPER, true));
    await testing.assertFails(sdk.deleteDoc(sdk.doc(dbOf(SUPER), 'siteThemes', 'siteDisplay')));
  });
});
