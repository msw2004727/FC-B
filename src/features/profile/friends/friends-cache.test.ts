import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CALLABLES } from '@/data/contract/callables';

const mocks = vi.hoisted(() => ({
  callFn: vi.fn(),
  getDoc: vi.fn(),
  doc: vi.fn((_db: unknown, ...path: string[]) => ({ path: path.join('/') })),
}));
vi.mock('@/data/callables', () => ({ callFn: mocks.callFn, registerMock: vi.fn() }));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ db: {} }) }));
vi.mock('firebase/firestore', () => ({ doc: mocks.doc, getDoc: mocks.getDoc }));

import {
  _resetFriendsCacheForTest,
  actionTookEffect,
  friendRank,
  loadAvatars,
  loadGraph,
  optimisticPatch,
  peekGraph,
  relationOf,
  resetFriendsCache,
  runSocialAction,
  setOpenNotify,
  SocialBusyError,
  toGraphView,
} from './friends-cache';
import { SocialCallError, toSocialCallError, validateSocialResult } from './social-callable';

const ME = 'U' + 'a'.repeat(32);
const PEER = 'U' + 'b'.repeat(32);
const OTHER = 'U' + 'c'.repeat(32);

function snap(data: unknown) {
  return { exists: () => data !== null, data: () => data };
}

function ok(entry: unknown, extra: Record<string, unknown> = {}) {
  return { ok: true, entry, pendingOut: false, pendingIn: false, counts: { following: 1, friends: 0 }, ...extra };
}

beforeEach(() => {
  _resetFriendsCacheForTest();
  mocks.callFn.mockReset();
  mocks.getDoc.mockReset();
  mocks.getDoc.mockResolvedValue(snap(null));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('合約', () => {
  it('socialAction 四處都有登錄（契約、型別、CALLABLES、mock）', () => {
    expect(CALLABLES.socialAction).toMatchObject({ region: 'asia-east1', auth: 'required' });
    const contract = readFileSync(resolve(process.cwd(), 'src/data/contract/callables.ts'), 'utf8');
    const entry = readFileSync(resolve(process.cwd(), 'src/data/callables.ts'), 'utf8');
    const mocksSrc = readFileSync(resolve(process.cwd(), 'src/dev/callable-mocks.ts'), 'utf8');
    expect(contract).toContain('export interface SocialActionRequest');
    expect(contract).toContain('export interface SocialActionResponse');
    expect(contract).toMatch(/人工補登：[^\n]*socialAction/);
    expect(entry).toContain('socialAction: { req: SocialActionRequest; res: SocialActionResponse }');
    expect(mocksSrc).toContain("registerMock('socialAction'");
  });
});

describe('social-callable', () => {
  it('details.code 轉成 SocialCallError', () => {
    expect(toSocialCallError({ code: 'functions/resource-exhausted', details: { code: 'REQ_TODAY' } }).code).toBe('REQ_TODAY');
    expect(toSocialCallError({ code: 'functions/unauthenticated' }).code).toBe('UNAUTHENTICATED');
    expect(toSocialCallError({ code: 'functions/deadline-exceeded' }).code).toBe('TIMEOUT');
    expect(toSocialCallError({ code: 'x', details: { code: 'WHATEVER' } }).code).toBe('INTERNAL');
    expect(toSocialCallError(new Error('boom')).code).toBe('INTERNAL');
  });
  it('回傳形狀不對一律 INTERNAL', () => {
    expect(() => validateSocialResult(null)).toThrow(SocialCallError);
    expect(() => validateSocialResult({ ok: true, entry: { f: 1 }, pendingOut: false, pendingIn: false, counts: { following: 0, friends: 0 } })).toThrow();
    expect(validateSocialResult(ok({ f: true, fr: false }))).toMatchObject({ entry: { f: true, fr: false } });
  });
});

describe('toGraphView', () => {
  it('缺欄位給空值、型別不對的 entry 丟棄', () => {
    const v = toGraphView(ME, { entries: { [PEER]: { f: true, fr: false, n: '小美' }, [OTHER]: { f: 'x' } }, pendingIn: { [OTHER]: { at: 1, exp: 9 } } }, 5);
    expect(v.entries).toEqual({ [PEER]: { f: true, fr: false, n: '小美' } });
    expect(v.pendingIn[OTHER]).toEqual({ at: 1, exp: 9 });
    expect(toGraphView(ME, null).entries).toEqual({});
  });
  it('relationOf：過期 pending 當作沒有', () => {
    const v = toGraphView(ME, { pendingIn: { [PEER]: { at: 1, exp: 100 } } });
    expect(relationOf(v, PEER, 50).pendingIn).toBe(true);
    expect(relationOf(v, PEER, 101).pendingIn).toBe(false);
  });
});

describe('optimisticPatch（和伺服器規則一致）', () => {
  const base = () => toGraphView(ME, null);
  it('加好友：送出＋同時關注', () => {
    const v = optimisticPatch(base(), PEER, 'request', 1000);
    expect(relationOf(v, PEER, 1000)).toMatchObject({ f: true, fr: false, pendingOut: true });
  });
  it('對方先申請我時加好友：直接成為好友', () => {
    const v = optimisticPatch(toGraphView(ME, { pendingIn: { [PEER]: { at: 1, exp: 5000 } } }), PEER, 'request', 1000);
    expect(relationOf(v, PEER, 1000)).toMatchObject({ f: true, fr: true, pendingOut: false, pendingIn: false });
  });
  it('解除好友：主動方同時取消關注（Q7）', () => {
    const v = optimisticPatch(toGraphView(ME, { entries: { [PEER]: { f: true, fr: true } } }), PEER, 'unfriend');
    expect(v.entries[PEER]).toBeUndefined();
    expect(v.counts).toEqual({ following: 0, friends: 0 });
  });
  it('取消關注但還有 pendingOut：保留 entry', () => {
    const v = optimisticPatch(optimisticPatch(base(), PEER, 'request', 1000), PEER, 'unfollow', 1000);
    expect(relationOf(v, PEER, 1000)).toMatchObject({ f: false, pendingOut: true });
  });
});

describe('runSocialAction', () => {
  it('樂觀：呼叫期間已是新狀態並鎖住；成功以伺服器結果結算', async () => {
    await loadGraph(ME);
    let resolve!: (v: unknown) => void;
    mocks.callFn.mockReturnValue(new Promise((r) => { resolve = r; }));
    const p = runSocialAction(ME, PEER, 'follow');
    await Promise.resolve();
    await Promise.resolve();
    expect(relationOf(peekGraph(ME), PEER)).toMatchObject({ f: true, busy: true });
    await expect(runSocialAction(ME, PEER, 'unfollow')).rejects.toBeInstanceOf(SocialBusyError);
    resolve(ok({ f: true, fr: false, n: '小美' }));
    await p;
    expect(peekGraph(ME)?.entries[PEER]).toEqual({ f: true, fr: false, n: '小美' });
    expect(relationOf(peekGraph(ME), PEER).busy).toBe(false);
    expect(mocks.callFn).toHaveBeenCalledWith('socialAction', expect.objectContaining({ action: 'follow', peerUid: PEER }), expect.anything());
  });

  it('失敗：回滾到原狀並丟出錯誤碼', async () => {
    await loadGraph(ME);
    mocks.callFn.mockRejectedValue({ code: 'functions/resource-exhausted', details: { code: 'REQ_TODAY' } });
    await expect(runSocialAction(ME, PEER, 'request')).rejects.toMatchObject({ code: 'REQ_TODAY' });
    expect(relationOf(peekGraph(ME), PEER)).toMatchObject({ f: false, pendingOut: false, busy: false });
  });

  it('SOCIAL_DISABLED：回滾並本工作階段不再呼叫', async () => {
    await loadGraph(ME);
    mocks.callFn.mockRejectedValue({ code: 'functions/failed-precondition', details: { code: 'SOCIAL_DISABLED' } });
    await expect(runSocialAction(ME, PEER, 'follow')).rejects.toMatchObject({ code: 'SOCIAL_DISABLED' });
    await expect(runSocialAction(ME, OTHER, 'follow')).rejects.toMatchObject({ code: 'SOCIAL_DISABLED' });
    expect(mocks.callFn).toHaveBeenCalledTimes(1);
  });

  it('逾時：以重讀 graph 結算；重讀後已生效就不算失敗（P3-6）', async () => {
    await loadGraph(ME);
    mocks.callFn.mockRejectedValue({ code: 'functions/deadline-exceeded' });
    mocks.getDoc.mockResolvedValue(snap({ entries: { [PEER]: { f: true, fr: false } }, counts: { following: 1, friends: 0 } }));
    await expect(runSocialAction(ME, PEER, 'follow')).resolves.toMatchObject({ ok: true, entry: { f: true, fr: false }, counts: { following: 1 } });
    expect(peekGraph(ME)?.entries[PEER]).toEqual({ f: true, fr: false });
  });

  it('逾時且重讀後沒生效：以重讀結果為準並丟 TIMEOUT', async () => {
    await loadGraph(ME);
    mocks.callFn.mockRejectedValue({ code: 'functions/deadline-exceeded' });
    mocks.getDoc.mockResolvedValue(snap(null));
    await expect(runSocialAction(ME, PEER, 'follow')).rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(relationOf(peekGraph(ME), PEER)).toMatchObject({ f: false, busy: false });
  });

  it('申請已處理（NOT_PENDING）：重讀 graph，不回滾成舊 pendingIn（P3-7）', async () => {
    const exp = Date.now() + 86_400_000;
    mocks.getDoc.mockResolvedValueOnce(snap({ pendingIn: { [PEER]: { at: 1, exp } } }));
    await loadGraph(ME);
    mocks.callFn.mockRejectedValue({ code: 'functions/failed-precondition', details: { code: 'NOT_PENDING' } });
    mocks.getDoc.mockResolvedValue(snap({ entries: { [PEER]: { f: true, fr: true } } }));
    await expect(runSocialAction(ME, PEER, 'accept')).rejects.toMatchObject({ code: 'NOT_PENDING' });
    expect(relationOf(peekGraph(ME), PEER)).toMatchObject({ pendingIn: false, fr: true });
  });

  it('graph 讀不到：不寫入空名單、不呼叫伺服器、丟 INTERNAL 並解鎖（P2-2）', async () => {
    mocks.getDoc.mockRejectedValue(new Error('permission-denied'));
    await expect(runSocialAction(ME, PEER, 'follow')).rejects.toMatchObject({ code: 'INTERNAL' });
    expect(peekGraph(ME)).toBeNull();
    expect(mocks.callFn).not.toHaveBeenCalled();
    expect(relationOf(null, PEER).busy).toBe(false);
  });

  it('讀 graph 期間換帳號：不把舊帳號資料寫回（P3-8）', async () => {
    let resolve!: (v: unknown) => void;
    mocks.getDoc.mockReturnValue(new Promise((r) => { resolve = r; }));
    const p = runSocialAction(ME, PEER, 'follow');
    await Promise.resolve();
    resetFriendsCache();
    resolve(snap({ entries: {} }));
    await expect(p).rejects.toMatchObject({ code: 'INTERNAL' });
    expect(peekGraph(ME)).toBeNull();
    expect(mocks.callFn).not.toHaveBeenCalled();
  });

  it('同一人連按：舊 token 的失敗不回滾新狀態', async () => {
    await loadGraph(ME);
    let reject1!: (e: unknown) => void;
    mocks.callFn.mockReturnValueOnce(new Promise((_r, j) => { reject1 = j; }));
    const p1 = runSocialAction(ME, PEER, 'follow');
    await Promise.resolve();
    await Promise.resolve();
    resetFriendsCache();
    await loadGraph(ME);
    reject1({ code: 'functions/internal' });
    await expect(p1).rejects.toMatchObject({ code: 'INTERNAL' });
    expect(peekGraph(ME)?.entries[PEER]).toBeUndefined();
  });

  it('舊回應不覆蓋新狀態：換帳號後回來的結果丟棄', async () => {
    await loadGraph(ME);
    let resolve!: (v: unknown) => void;
    mocks.callFn.mockReturnValue(new Promise((r) => { resolve = r; }));
    const p = runSocialAction(ME, PEER, 'follow');
    await Promise.resolve();
    resetFriendsCache();
    resolve(ok({ f: true, fr: false }));
    await p;
    expect(peekGraph(ME)).toBeNull();
  });
});

describe('setOpenNotify 與頭像', () => {
  it('連按第二次丟 SocialBusyError；失敗回滾到原值（P3-9）', async () => {
    mocks.getDoc.mockResolvedValue(snap({ prefs: { openNotify: true } }));
    await loadGraph(ME);
    let reject!: (e: unknown) => void;
    mocks.callFn.mockReturnValueOnce(new Promise((_r, j) => { reject = j; }));
    const p = setOpenNotify(ME, false);
    expect(peekGraph(ME)?.prefs.openNotify).toBe(false);
    await expect(setOpenNotify(ME, true)).rejects.toBeInstanceOf(SocialBusyError);
    reject({ code: 'functions/internal' });
    await expect(p).rejects.toMatchObject({ code: 'INTERNAL' });
    expect(peekGraph(ME)?.prefs.openNotify).toBe(true);
    mocks.callFn.mockResolvedValueOnce(ok(null));
    await expect(setOpenNotify(ME, false)).resolves.toBeUndefined();
  });

  it('頭像只收 https（P2-3）', async () => {
    mocks.getDoc.mockResolvedValue(snap({ [PEER]: 'https://img.example/a.png', [OTHER]: 'http://img.example/b.png', x: 'javascript:alert(1)' }));
    expect(await loadAvatars(ME)).toEqual({ [PEER]: 'https://img.example/a.png' });
  });

  it('actionTookEffect 依動作判斷', () => {
    const v = toGraphView(ME, { entries: { [PEER]: { f: true, fr: true } } });
    expect(actionTookEffect(v, PEER, 'follow')).toBe(true);
    expect(actionTookEffect(v, PEER, 'accept')).toBe(true);
    expect(actionTookEffect(v, PEER, 'unfriend')).toBe(false);
    expect(actionTookEffect(v, OTHER, 'unfollow')).toBe(true);
    expect(actionTookEffect(v, OTHER, 'request')).toBe(false);
  });
});

describe('換帳號與找人排序', () => {
  it('owner 不同的快取不可讀', async () => {
    mocks.getDoc.mockResolvedValue(snap({ entries: { [PEER]: { f: true, fr: true } } }));
    await loadGraph(ME);
    expect(peekGraph(OTHER)).toBeNull();
    expect(friendRank(ME, PEER)).toBe(0);
    expect(friendRank(OTHER, PEER)).toBe(2);
  });
  it('讀取期間換帳號：舊結果不寫回', async () => {
    let resolve!: (v: unknown) => void;
    mocks.getDoc.mockReturnValue(new Promise((r) => { resolve = r; }));
    const p = loadGraph(ME);
    await Promise.resolve();
    resetFriendsCache();
    resolve(snap({ entries: { [PEER]: { f: true, fr: false } } }));
    await p;
    expect(peekGraph(ME)).toBeNull();
  });
  it('關注排第 1、其他第 2', async () => {
    mocks.getDoc.mockResolvedValue(snap({ entries: { [PEER]: { f: true, fr: false } } }));
    await loadGraph(ME);
    expect(friendRank(ME, PEER)).toBe(1);
    expect(friendRank(ME, OTHER)).toBe(2);
  });
});
