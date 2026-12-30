// @vitest-environment node
/**
 * 副機專用，主機不執行（寫法同 events/data/external-event-edit.rules.test.ts）。沿用 FC 的 @firebase/rules-unit-testing，不改 Rules。
 * RUN_FIRESTORE_RULES_TESTS=1 FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
 *   node node_modules/vitest/vitest.mjs run src/features/education/data/student-create.rules.test.ts
 * 未明確啟用時整組 skip；啟用但缺 emulator／依賴時必須失敗，不偽裝通過。
 *
 * 學員資料的建立只限俱樂部幹部；家長與本人只能讀自己名下的學員。
 * 課程開關關著，K1 前端的直寫不會被用到；課程第一期改由後端建立。
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase/firestore';
import { buildPendingStudentPayload } from './course-repo';

vi.mock('@/data/firebase', () => ({ getFirebase: () => { throw new Error('Only emulator contexts are allowed'); } }));
interface RulesContext { firestore(): Firestore }
interface RulesEnvironment {
  authenticatedContext(uid: string, claims?: Record<string, unknown>): RulesContext;
  unauthenticatedContext(): RulesContext;
  withSecurityRulesDisabled(run: (context: RulesContext) => Promise<void>): Promise<void>;
  clearFirestore(): Promise<void>;
  cleanup(): Promise<void>;
}
interface RulesTesting {
  initializeTestEnvironment(config: { projectId: string; firestore: { host: string; port: number; rules: string } }): Promise<RulesEnvironment>;
  assertSucceeds<T>(p: Promise<T>): Promise<T>;
  assertFails<T>(p: Promise<T>): Promise<unknown>;
}
const enabled = process.env.RUN_FIRESTORE_RULES_TESTS === '1';
let env: RulesEnvironment;
let testing: RulesTesting;
let sdk: typeof import('firebase/firestore');

describe.skipIf(!enabled)('學員資料的建立與讀取 × 未修改的 Firestore Rules', () => {
  beforeAll(async () => {
    const address = process.env.FIRESTORE_EMULATOR_HOST || '';
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(address)) throw new Error('FIRESTORE_EMULATOR_HOST must explicitly target localhost');
    const [host, port] = address.split(':');
    const require = createRequire(resolve('package.json'));
    const modulePath = require.resolve('@firebase/rules-unit-testing', { paths: [process.cwd(), resolve('../FC'), resolve('../FCA')] });
    testing = require(modulePath) as RulesTesting;
    sdk = createRequire(modulePath)('firebase/firestore') as typeof sdk;
    env = await testing.initializeTestEnvironment({
      projectId: 'demo-k1-student-create',
      firestore: { host: host!, port: Number(port), rules: readFileSync(resolve(process.env.FIRESTORE_RULES_FILE || 'emulator/firestore.rules'), 'utf8') },
    });
  }, 120_000);
  beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore(); // 同一個 context 只能取一次 firestore()，第二次會改設定而丟錯
      await sdk.setDoc(sdk.doc(db, 'teams', 'tm_demo'), { id: 'tm_demo', name: '晨光', teachingEnabled: true, captainUid: 'cap' });
      await sdk.setDoc(sdk.doc(db, 'users', 'parent'), { uid: 'parent', role: 'user' });
      await sdk.setDoc(sdk.doc(db, 'users', 'cap'), { uid: 'cap', role: 'user' });
    });
  }, 60_000);
  afterAll(async () => { await env?.cleanup(); });

  const write = (db: Firestore, id: string, data: Record<string, unknown>) =>
    sdk.setDoc(sdk.doc(db, 'teams/tm_demo/students', id), { ...data, createdAt: sdk.serverTimestamp(), updatedAt: sdk.serverTimestamp() });

  it('俱樂部主席可建學員；一般登入者不能自己建孩子（parent）或本人（self）', async () => {
    const staff = env.authenticatedContext('cap').firestore();
    await testing.assertSucceeds(write(staff, 'stu_a', buildPendingStudentPayload({ id: 'stu_a', name: '陳小樂', uid: 'parent', relation: 'parent' })));
    const db = env.authenticatedContext('parent').firestore();
    await testing.assertFails(write(db, 'stu_c', buildPendingStudentPayload({ id: 'stu_c', name: '陳小樂', uid: 'parent', relation: 'parent' })));
    await testing.assertFails(write(db, 'stu_s', buildPendingStudentPayload({ id: 'stu_s', name: '王示範', uid: 'parent', relation: 'self' })));
  });

  it('空姓名、未登入都被擋', async () => {
    const db = env.authenticatedContext('cap').firestore();
    const base = buildPendingStudentPayload({ id: 'x', name: '陳小樂', uid: 'parent', relation: 'parent' });
    await testing.assertFails(write(db, 'x2', { ...base, name: '' }));
    await testing.assertFails(write(env.unauthenticatedContext().firestore(), 'x3', base));
  });

  it('只帶 selfUid／parentUid 條件的查詢讀得到自己名下學員', async () => {
    await env.withSecurityRulesDisabled((ctx) => write(ctx.firestore(), 'stu_c', buildPendingStudentPayload({ id: 'stu_c', name: '陳小樂', uid: 'parent', relation: 'parent' })));
    const db = env.authenticatedContext('parent').firestore();
    const snap = await testing.assertSucceeds(
      sdk.getDocs(sdk.query(sdk.collection(db, 'teams/tm_demo/students'), sdk.where('parentUid', '==', 'parent'))),
    );
    expect((snap as { size: number }).size).toBe(1);
  });
});
