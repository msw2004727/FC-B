// @vitest-environment node
/**
 * 留言刪除寫入一致化：用真正的 deleteEventComment 寫進模擬器（emulator/firestore.rules），
 * 刪完讀回內文為空、deleted 為 true。
 * 執行：npm run test:rules（未設 RUN_FIRESTORE_RULES_TESTS 時整組 skip）。
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase/firestore';
import { deleteEventComment } from './event-comments';

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ db: state.db }) }));
// 寫入函式要和模擬器 context 用同一份 SDK。
vi.mock('firebase/firestore', async () => {
  const { createRequire: req } = await import('node:module');
  const { resolve: res } = await import('node:path');
  const entry = req(res('package.json')).resolve('@firebase/rules-unit-testing');
  return req(entry)('firebase/firestore') as Record<string, unknown>;
});
vi.mock('@/core/tally', () => ({ tallyWrite: (_name: string, run: () => Promise<unknown>) => run() }));

interface RulesContext { firestore(): Firestore }
interface RulesEnvironment {
  authenticatedContext(uid: string, claims: Record<string, unknown>): RulesContext;
  withSecurityRulesDisabled(run: (context: RulesContext) => Promise<void>): Promise<void>;
  clearFirestore(): Promise<void>;
  cleanup(): Promise<void>;
}
interface RulesTesting {
  initializeTestEnvironment(config: {
    projectId: string; firestore: { host: string; port: number; rules: string };
  }): Promise<RulesEnvironment>;
}
const enabled = process.env.RUN_FIRESTORE_RULES_TESTS === '1';
let env: RulesEnvironment;
let sdk: typeof import('firebase/firestore');

const context = {
  event: { id: 'ev1', creatorUid: 'host' },
  eventDocId: 'ev1',
  viewer: { uid: 'host', roleLevel: 0 },
};
const COMMENT = ['events', 'ev1', 'comments', 'c1'] as const;
const REPLY = [...COMMENT, 'replies', 'r1'] as const;

async function seed(): Promise<void> {
  await env.withSecurityRulesDisabled(async (admin) => {
    const db = admin.firestore();
    const base = {
      eventId: 'ev1', authorUid: 'a', authorName: '小明', authorPhoto: '', body: '原本的內文',
      deleted: false, likeCount: 0, recentLikers: [], createdAt: new Date(), updatedAt: new Date(),
    };
    await sdk.setDoc(sdk.doc(db, 'users', 'host'), { uid: 'host', role: 'user' });
    await sdk.setDoc(sdk.doc(db, 'events', 'ev1'), { id: 'ev1', creatorUid: 'host', ownerUid: 'host', status: 'open' });
    await sdk.setDoc(sdk.doc(db, ...COMMENT), { ...base, visibility: 'public', replyLocked: false, replyCount: 1 });
    await sdk.setDoc(sdk.doc(db, ...REPLY), { ...base, commentId: 'c1' });
  });
}

describe.skipIf(!enabled)('留言刪除寫入一致化 × Firestore Rules', () => {
  beforeAll(async () => {
    const address = process.env.FIRESTORE_EMULATOR_HOST || '';
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(address)) {
      throw new Error('FIRESTORE_EMULATOR_HOST must explicitly target localhost');
    }
    const [host, port] = address.split(':');
    const require = createRequire(resolve('package.json'));
    const testing = require(require.resolve('@firebase/rules-unit-testing')) as RulesTesting;
    sdk = await import('firebase/firestore');
    env = await testing.initializeTestEnvironment({
      projectId: 'demo-comment-delete-clear',
      firestore: { host: host!, port: Number(port), rules: readFileSync(resolve('emulator/firestore.rules'), 'utf8') },
    });
  });
  beforeEach(async () => {
    await env.clearFirestore();
    await seed();
    state.db = env.authenticatedContext('host', { role: 'user' }).firestore();
  });
  afterAll(async () => { await env?.cleanup(); });

  it.each([
    ['留言', '', COMMENT],
    ['回覆', 'r1', REPLY],
  ] as const)('刪除%s後讀回：內文為空、deleted 為 true', async (_label, replyId, path) => {
    await deleteEventComment(context, 'c1', replyId);
    await env.withSecurityRulesDisabled(async (admin) => {
      const [first, ...rest] = path;
      const data = (await sdk.getDoc(sdk.doc(admin.firestore(), first, ...rest))).data();
      expect(data?.['body']).toBe('');
      expect(data?.['deleted']).toBe(true);
    });
  });
});
