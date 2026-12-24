// @vitest-environment node
/**
 * Apple 會員的會員文件、留言、回覆 × 未修改的 Firestore Rules（只用本機模擬器）：
 * RUN_FIRESTORE_RULES_TESTS=1 FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npx --no-install vitest run <本檔>
 * 預設用 emulator/ 的副本；FC_RULES_FILE 可改指 FC 的正本，FC_RULES_SHA256 有給就先核對。
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase/firestore';

import { buildCommentPayload, buildReplyPayload } from '@/features/events/data/event-comments';
import { getEventCommentAuthor } from '@/features/events/data/identity-snapshot';
import { buildFirstLoginLegalUpdates, checkNickname } from '@/features/profile/data/profile-writes';

import { APPLE_MEMBER_NAME, buildAppleUserDoc } from './user-doc-payload';

interface RulesContext { firestore(): Firestore }
interface RulesEnvironment {
  authenticatedContext(uid: string, claims?: Record<string, unknown>): RulesContext;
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

const UID = `Uapple${'0'.repeat(27)}`;
let env: RulesEnvironment;
let testing: RulesTesting;
let sdk: typeof import('firebase/firestore');

describe.skipIf(process.env.RUN_FIRESTORE_RULES_TESTS !== '1')('Apple 會員 × 未修改的 Firestore Rules', () => {
  beforeAll(async () => {
    const address = process.env.FIRESTORE_EMULATOR_HOST || '';
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(address)) throw new Error('FIRESTORE_EMULATOR_HOST 必須是本機');
    const rules = readFileSync(resolve(process.env.FC_RULES_FILE || 'emulator/firestore.rules'));
    const want = process.env.FC_RULES_SHA256;
    if (want && createHash('sha256').update(rules).digest('hex') !== want) throw new Error('Rules 內容和指定的雜湊不同');
    const [host, port] = address.split(':');
    const modulePath = createRequire(resolve('package.json')).resolve('@firebase/rules-unit-testing', {
      paths: [process.cwd(), resolve('../FC')],
    });
    testing = createRequire(resolve('package.json'))(modulePath) as RulesTesting;
    sdk = createRequire(modulePath)('firebase/firestore') as typeof sdk;
    env = await testing.initializeTestEnvironment({
      projectId: 'demo-apple-member',
      firestore: { host: host!, port: Number(port), rules: rules.toString('utf8') },
    });
  });
  beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (admin) => {
      await sdk.setDoc(sdk.doc(admin.firestore(), 'events', 'e1'), { id: 'ce_1', title: '假活動', status: 'open', creatorUid: 'U-host' });
    });
  });
  afterAll(async () => { await env?.cleanup(); });

  const mine = (): Firestore => env.authenticatedContext(UID, { role: 'user', authSource: 'apple' }).firestore();
  const now = () => sdk.serverTimestamp() as never;
  const create = (extra: object = {}) => sdk.setDoc(sdk.doc(mine(), 'users', UID), { ...buildAppleUserDoc(UID, now()), ...extra });

  it('本人建立：允許；讀回沒有 LINE 欄位', async () => {
    await testing.assertSucceeds(create());
    const saved = (await sdk.getDoc(sdk.doc(mine(), 'users', UID))).data()!;
    expect(saved.displayName).toBe(APPLE_MEMBER_NAME);
    expect(Object.keys(saved)).not.toContain('lineUserId');
    expect(Object.keys(saved)).not.toContain('pictureUrl');
  });

  it('替別人建立、多帶身分：拒絕', async () => {
    await testing.assertFails(create({ role: 'admin' }));
    const other = env.authenticatedContext('U-other', { role: 'user' }).firestore();
    await testing.assertFails(sdk.setDoc(sdk.doc(other, 'users', UID), buildAppleUserDoc(UID, now())));
  });

  /** 照網站送出的樣子：作者資料取自剛讀回的會員文件。 */
  async function author() {
    const saved = (await sdk.getDoc(sdk.doc(mine(), 'users', UID))).data()!;
    return getEventCommentAuthor({ ...saved, uid: UID } as never);
  }

  it.each([false, true])('建立後留言、回覆：允許（私密 %s）', async (secret) => {
    await create();
    const me = await author();
    expect(me).toMatchObject({ authorName: APPLE_MEMBER_NAME, authorPhoto: '' });
    const comment = sdk.doc(mine(), 'events', 'e1', 'comments', 'c1');
    await testing.assertSucceeds(sdk.setDoc(comment, buildCommentPayload('e1', me, '留言', secret, now(), now())));
    await testing.assertSucceeds(sdk.setDoc(sdk.doc(comment, 'replies', 'r1'), buildReplyPayload('e1', 'c1', me, '回覆', now(), now())));
  });

  it.each([
    ['一般', '小傑'],
    ['40 個字', '名'.repeat(40)],
    ['表情符號', String.fromCodePoint(0x1f600).repeat(20)],
  ])('改暱稱後立刻留言、回覆：允許；還拿著舊名字：拒絕（%s）', async (_label, raw) => {
    await create();
    const before = await author();
    const checked = checkNickname(raw);
    if ('problem' in checked) throw new Error('測試用的暱稱應該可以用');
    await testing.assertSucceeds(sdk.updateDoc(sdk.doc(mine(), 'users', UID), { displayName: checked.name, updatedAt: now() }));
    const comment = sdk.doc(mine(), 'events', 'e1', 'comments', 'c1');
    await testing.assertFails(sdk.setDoc(comment, buildCommentPayload('e1', before, '留言', false, now(), now())));
    // 畫面上的本人資料＝renameViewer 換上的新名字。
    const me = getEventCommentAuthor({ uid: UID, displayName: checked.name, pictureUrl: null } as never);
    await testing.assertSucceeds(sdk.setDoc(comment, buildCommentPayload('e1', me, '留言', false, now(), now())));
    await testing.assertSucceeds(sdk.setDoc(sdk.doc(comment, 'replies', 'r1'), buildReplyPayload('e1', 'c1', me, '回覆', now(), now())));
  });

  it('首次登入：暱稱和其他欄位同一筆寫入，允許', async () => {
    await create();
    const db = mine();
    const batch = sdk.writeBatch(db);
    batch.update(sdk.doc(db, 'users', UID), {
      ...buildFirstLoginLegalUpdates(null, 'profile_completion_submit', new Date().toISOString()),
      gender: '男', birthday: '2000/01/02', region: '台北市', displayName: '小傑', updatedAt: now(),
    });
    await testing.assertSucceeds(batch.commit());
  });

  it('暱稱和會員文件不同：留言與回覆都拒絕', async () => {
    await create();
    const me = await author();
    const fake = { ...me, identitySnapshot: { ...me.identitySnapshot, displayName: '別人' } };
    const comment = sdk.doc(mine(), 'events', 'e1', 'comments', 'c1');
    await testing.assertFails(sdk.setDoc(comment, buildCommentPayload('e1', fake, '留言', false, now(), now())));
    await sdk.setDoc(comment, buildCommentPayload('e1', me, '留言', false, now(), now()));
    await testing.assertFails(sdk.setDoc(sdk.doc(comment, 'replies', 'r1'), buildReplyPayload('e1', 'c1', fake, '回覆', now(), now())));
  });
});
