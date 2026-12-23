// @vitest-environment node
/**
 * 副機專用，主機不執行（寫法同 education/data/student-create.rules.test.ts）；未啟用時整組 skip。
 * 驗證俱樂部隊徽與封面寫入：主席可寫，經理、教練、一般成員、訪客不可；子欄位更新不動其他尺寸。
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase/firestore';
import { buildCoverFields } from './team-crest';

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

describe.skipIf(!enabled)('俱樂部隊徽與封面 × 未修改的 Firestore Rules', () => {
  beforeAll(async () => {
    const address = process.env.FIRESTORE_EMULATOR_HOST || '';
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(address)) throw new Error('FIRESTORE_EMULATOR_HOST must explicitly target localhost');
    const [host, port] = address.split(':');
    const require = createRequire(resolve('package.json'));
    const modulePath = require.resolve('@firebase/rules-unit-testing', { paths: [process.cwd(), resolve('../FC'), resolve('../FCA')] });
    testing = require(modulePath) as RulesTesting;
    sdk = createRequire(modulePath)('firebase/firestore') as typeof sdk;
    env = await testing.initializeTestEnvironment({
      projectId: 'demo-team-images',
      firestore: { host: host!, port: Number(port), rules: readFileSync(resolve(process.env.FIRESTORE_RULES_FILE || 'emulator/firestore.rules'), 'utf8') },
    });
  }, 120_000);
  const OLD = 'https://example.test/old';
  const NEW = 'https://example.test/new';
  beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await sdk.setDoc(sdk.doc(db, 'teams', 'tm_demo'), {
        id: 'tm_demo', name: '晨光', type: 'competitive', members: 4, creatorUid: 'cap', ownerUid: 'cap',
        captainUid: 'cap', leaderUids: ['lead'], coachUids: ['coach'],
        image: OLD, imageVariants: { cover: OLD, square: OLD },
      });
      for (const uid of ['cap', 'lead', 'coach', 'member']) {
        await sdk.setDoc(sdk.doc(db, 'users', uid), { uid, role: 'user', teamId: 'tm_demo', teamIds: ['tm_demo'] });
      }
    });
  }, 60_000);
  afterAll(async () => { await env?.cleanup(); });

  const as = (uid: string) => env.authenticatedContext(uid, { role: 'user' }).firestore();
  const crest = (db: Firestore) => sdk.updateDoc(sdk.doc(db, 'teams', 'tm_demo'), { avatarUrl: NEW, updatedAt: sdk.serverTimestamp() });
  /** 與 teams-write.ts#writeTeamCover 相同：交易讀最新文件後更新子欄位。 */
  const cover = (db: Firestore, extra: Record<string, unknown> = {}) => sdk.runTransaction(db, async (tx) => {
    const ref = sdk.doc(db, 'teams', 'tm_demo');
    const snapshot = await tx.get(ref);
    tx.update(ref, { ...extra, ...buildCoverFields({ ...snapshot.data(), ...extra }, NEW), updatedAt: sdk.serverTimestamp() });
  });

  it('主席換封面：舊封面留成隊徽，其他尺寸保留', async () => {
    const db = as('cap');
    await testing.assertSucceeds(cover(db));
    const data = (await sdk.getDoc(sdk.doc(db, 'teams', 'tm_demo'))).data();
    expect(data?.image).toBe(NEW);
    expect(data?.imageVariants).toEqual({ cover: NEW, card: OLD, square: OLD });
  });

  it('主席可換隊徽，也可與基本資料、封面同一次寫入', async () => {
    const db = as('cap');
    await testing.assertSucceeds(crest(db));
    await testing.assertSucceeds(cover(db, { name: '晨光二隊', avatarUrl: NEW }));
    const data = (await sdk.getDoc(sdk.doc(db, 'teams', 'tm_demo'))).data();
    expect(data).toMatchObject({ name: '晨光二隊', avatarUrl: NEW, imageVariants: { cover: NEW, square: OLD } });
    expect(data?.imageVariants).not.toHaveProperty('card');
  });

  it.each(['lead', 'coach', 'member', 'stranger'])('%s 不能換隊徽或封面', async (uid) => {
    await testing.assertFails(crest(as(uid)));
    await testing.assertFails(cover(as(uid)));
  });

  it('未登入不能換', async () => {
    const db = env.unauthenticatedContext().firestore();
    await testing.assertFails(crest(db));
    await testing.assertFails(cover(db));
  });
});
