import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  callFn: vi.fn(),
  getDoc: vi.fn(),
  doc: vi.fn((_db: unknown, ...path: string[]) => ({ path: path.join('/') })),
  uid: null as string | null,
  reviewer: false,
  demo: vi.fn(),
  peekGraph: vi.fn(),
  loadGraph: vi.fn(),
}));
vi.mock('@/data/callables', () => ({ callFn: mocks.callFn, registerMock: vi.fn() }));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ db: {} }) }));
vi.mock('firebase/firestore', () => ({ doc: mocks.doc, getDoc: mocks.getDoc }));
vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => mocks.uid }));
vi.mock('@/data/reviewer-mode', () => ({
  isReviewerMode: () => mocks.reviewer,
  showReviewerDemo: mocks.demo,
}));
vi.mock('@/features/profile/friends/friends-cache', () => ({
  peekGraph: mocks.peekGraph,
  loadGraph: mocks.loadGraph,
}));

import {
  _resetBlockStoreForTest,
  BlockCallError,
  blockUser,
  ensureBlockList,
  getBlockCount,
  getBlockedList,
  isBlockBusy,
  isBlocked,
  isBlockListLoaded,
  subscribeBlocks,
  unblockUser,
} from './block-store';

const ME = 'U' + 'a'.repeat(32);
const PEER = 'U' + 'b'.repeat(32);
const OTHER = 'U' + 'c'.repeat(32);

function snap(data: unknown) {
  return { exists: () => data !== null, data: () => data };
}

function socialOk(extra: Record<string, unknown> = {}) {
  return {
    ok: true,
    entry: null,
    pendingOut: false,
    pendingIn: false,
    counts: { following: 0, friends: 0 },
    ...extra,
  };
}

function flush(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  _resetBlockStoreForTest();
  mocks.uid = ME;
  mocks.reviewer = false;
  mocks.callFn.mockReset();
  mocks.getDoc.mockReset();
  mocks.getDoc.mockResolvedValue(snap(null));
  mocks.doc.mockClear();
  mocks.demo.mockReset();
  mocks.demo.mockResolvedValue(undefined);
  mocks.peekGraph.mockReset();
  mocks.peekGraph.mockReturnValue(undefined);
  mocks.loadGraph.mockReset();
  mocks.loadGraph.mockResolvedValue(undefined);
});

describe('block-store', () => {
  it('同一 owner 連呼叫 ensureBlockList 三次只 getDoc 一次，路徑正確', async () => {
    await Promise.all([ensureBlockList(), ensureBlockList(), ensureBlockList()]);
    await ensureBlockList();
    expect(mocks.getDoc).toHaveBeenCalledTimes(1);
    expect(mocks.doc).toHaveBeenCalledWith({}, 'users', ME, 'pmMeta', 'blocks');
  });

  it('文件不存在＝空名單且 loaded', async () => {
    await ensureBlockList();
    expect(isBlockListLoaded()).toBe(true);
    expect(getBlockedList()).toEqual([]);
    expect(isBlocked(PEER)).toBe(false);
  });

  it('解析 n／p／at 並略過壞列、名稱為空白時用空字串', async () => {
    mocks.getDoc.mockResolvedValue(
      snap({
        list: {
          [PEER]: { n: 'Alice', p: 'https://a', at: 200 },
          [OTHER]: { n: 'Bob', at: 100 },
          Ublank: { n: '   ', p: 9, at: 50 },
          Ubad1: { n: 'no at' },
          Ubad2: { at: 60 },
          Ubad3: { n: 5, at: 10 },
        },
        count: 2,
      }),
    );
    await ensureBlockList();
    expect(getBlockedList()).toEqual([
      { uid: PEER, name: 'Alice', photo: 'https://a', at: 200 },
      { uid: OTHER, name: 'Bob', photo: null, at: 100 },
      { uid: 'Ublank', name: '', photo: null, at: 50 },
    ]);
  });

  it('getDoc 失敗不 throw、不當成已載入的空名單，下一次呼叫會重讀', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      mocks.getDoc.mockRejectedValueOnce(new Error('boom'));
      await expect(ensureBlockList()).resolves.toBeUndefined();
      expect(isBlockListLoaded()).toBe(false);
      mocks.getDoc.mockResolvedValueOnce(snap({ list: { [PEER]: { n: 'Alice', at: 1 } }, count: 1 }));
      await ensureBlockList();
      expect(mocks.getDoc).toHaveBeenCalledTimes(2);
      expect(isBlockListLoaded()).toBe(true);
      expect(isBlocked(PEER)).toBe(true);
      expect(getBlockCount()).toBe(1);
    } finally {
      warn.mockRestore();
    }
  });

  it('getDoc 失敗後依 2s／8s／30s 自動重讀，成功即停；用完不再自動讀', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.useFakeTimers();
    try {
      mocks.getDoc.mockRejectedValue(new Error('boom'));
      await ensureBlockList();
      expect(mocks.getDoc).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1_999);
      expect(mocks.getDoc).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(mocks.getDoc).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(8_000);
      expect(mocks.getDoc).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(mocks.getDoc).toHaveBeenCalledTimes(4);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(mocks.getDoc).toHaveBeenCalledTimes(4);
      expect(isBlockListLoaded()).toBe(false);
      // 自動重試用完後，下一次 ensureBlockList（例如重新進頁面）照樣重讀
      mocks.getDoc.mockResolvedValue(snap(null));
      await ensureBlockList();
      expect(mocks.getDoc).toHaveBeenCalledTimes(5);
      expect(isBlockListLoaded()).toBe(true);
    } finally {
      vi.useRealTimers();
      warn.mockRestore();
    }
  });

  it('第一次失敗、自動重讀成功後不再排程', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.useFakeTimers();
    try {
      mocks.getDoc.mockRejectedValueOnce(new Error('boom'));
      await ensureBlockList();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(mocks.getDoc).toHaveBeenCalledTimes(2);
      expect(isBlockListLoaded()).toBe(true);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(mocks.getDoc).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      warn.mockRestore();
    }
  });

  it('讀取失敗期間完成的封鎖仍算數，之後讀回時以最新寫入為準', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      mocks.getDoc.mockRejectedValueOnce(new Error('boom'));
      await ensureBlockList();
      mocks.callFn.mockResolvedValueOnce(socialOk({ blockCount: 1 }));
      await blockUser({ uid: PEER, name: 'Alice' });
      expect(isBlocked(PEER)).toBe(true);
      mocks.getDoc.mockResolvedValueOnce(snap(null));
      await ensureBlockList();
      expect(isBlockListLoaded()).toBe(true);
      expect(isBlocked(PEER)).toBe(true);
      expect(getBlockCount()).toBe(1);
    } finally {
      warn.mockRestore();
    }
  });

  it('失敗後換帳號：舊帳號的自動重讀取消，不讀舊路徑', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.useFakeTimers();
    try {
      mocks.getDoc.mockRejectedValueOnce(new Error('boom'));
      await ensureBlockList();
      mocks.uid = OTHER;
      expect(isBlockListLoaded()).toBe(false);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(mocks.getDoc).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      warn.mockRestore();
    }
  });

  it('換 owner 會清空並重讀', async () => {
    mocks.getDoc.mockResolvedValueOnce(snap({ list: { [PEER]: { n: 'Alice', at: 1 } }, count: 1 }));
    await ensureBlockList();
    expect(isBlocked(PEER)).toBe(true);
    mocks.uid = OTHER;
    expect(isBlocked(PEER)).toBe(false);
    mocks.getDoc.mockResolvedValueOnce(snap({ list: { [ME]: { n: 'Me', at: 2 } }, count: 1 }));
    await ensureBlockList();
    expect(mocks.getDoc).toHaveBeenCalledTimes(2);
    expect(mocks.doc).toHaveBeenLastCalledWith({}, 'users', OTHER, 'pmMeta', 'blocks');
    expect(isBlocked(ME)).toBe(true);
  });

  it('blockUser 送 block、更新名單與 count，並重讀已載入的好友快取', async () => {
    await ensureBlockList();
    mocks.callFn.mockResolvedValue(socialOk({ blocked: true, blockCount: 7 }));
    mocks.peekGraph.mockReturnValue({ entries: [] });
    const r = await blockUser({ uid: PEER, name: 'Alice', photo: 'https://a' });
    expect(r).toBe('ok');
    expect(mocks.callFn).toHaveBeenCalledWith(
      'socialAction',
      expect.objectContaining({ action: 'block', peerUid: PEER }),
      expect.any(Object),
    );
    expect(isBlocked(PEER)).toBe(true);
    expect(getBlockCount()).toBe(7);
    expect(getBlockedList()[0]).toMatchObject({ uid: PEER, name: 'Alice', photo: 'https://a' });
    await flush();
    expect(mocks.peekGraph).toHaveBeenCalledWith(ME);
    expect(mocks.loadGraph).toHaveBeenCalledWith(ME, { force: true });
  });

  it('好友快取未載入時 blockUser 不呼叫 loadGraph', async () => {
    await ensureBlockList();
    mocks.callFn.mockResolvedValue(socialOk({ blocked: true, blockCount: 1 }));
    mocks.peekGraph.mockReturnValue(undefined);
    await blockUser({ uid: PEER, name: 'Alice' });
    await flush();
    expect(mocks.peekGraph).toHaveBeenCalledWith(ME);
    expect(mocks.loadGraph).not.toHaveBeenCalled();
  });

  it('blockUser 失敗時名單不變並丟 BlockCallError', async () => {
    await ensureBlockList();
    mocks.callFn.mockRejectedValue({ details: { code: 'BLOCK_LIST_FULL' } });
    let caught: unknown;
    try {
      await blockUser({ uid: PEER, name: 'Alice' });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(BlockCallError);
    expect((caught as BlockCallError).code).toBe('BLOCK_LIST_FULL');
    expect(isBlocked(PEER)).toBe(false);
    expect(isBlockBusy(PEER)).toBe(false);
  });

  it('審查模式 blockUser／unblockUser 比照一般會員呼叫伺服器、不跳示範（§3.2002）', async () => {
    mocks.reviewer = true;
    await ensureBlockList();
    mocks.callFn.mockResolvedValueOnce(socialOk({ blocked: true, blockCount: 1 }));
    expect(await blockUser({ uid: PEER, name: 'Alice' })).toBe('ok');
    expect(isBlocked(PEER)).toBe(true);
    mocks.callFn.mockResolvedValueOnce(socialOk({ blocked: false, blockCount: 0 }));
    expect(await unblockUser(PEER)).toBe('ok');
    expect(isBlocked(PEER)).toBe(false);
    expect(mocks.callFn).toHaveBeenCalledTimes(2);
    expect(mocks.demo).not.toHaveBeenCalled();
  });

  it('unblockUser 成功後移除封鎖', async () => {
    mocks.getDoc.mockResolvedValue(snap({ list: { [PEER]: { n: 'Alice', at: 1 } }, count: 1 }));
    await ensureBlockList();
    expect(isBlocked(PEER)).toBe(true);
    mocks.callFn.mockResolvedValue(socialOk({ blocked: false, blockCount: 0 }));
    expect(await unblockUser(PEER)).toBe('ok');
    expect(mocks.callFn).toHaveBeenCalledWith(
      'socialAction',
      expect.objectContaining({ action: 'unblock', peerUid: PEER }),
      expect.any(Object),
    );
    expect(isBlocked(PEER)).toBe(false);
    expect(getBlockCount()).toBe(0);
    expect(mocks.peekGraph).not.toHaveBeenCalled();
  });

  it('getBlockedList 由新到舊', async () => {
    mocks.getDoc.mockResolvedValue(
      snap({
        list: {
          [PEER]: { n: 'A', at: 100 },
          [OTHER]: { n: 'B', at: 300 },
          ['U' + 'd'.repeat(32)]: { n: 'C', at: 200 },
        },
        count: 3,
      }),
    );
    await ensureBlockList();
    expect(getBlockedList().map((p) => p.at)).toEqual([300, 200, 100]);
  });

  it('subscribe 會收到通知', async () => {
    const fn = vi.fn();
    const unsub = subscribeBlocks(fn);
    await ensureBlockList();
    expect(fn).toHaveBeenCalled();
    const before = fn.mock.calls.length;
    await ensureBlockList();
    expect(fn.mock.calls.length).toBe(before);
    unsub();
  });

  describe('名單讀回之前完成的寫入以最新為準', () => {
    function deferredSnap() {
      let resolve!: (v: unknown) => void;
      const p = new Promise((r) => {
        resolve = r;
      });
      mocks.getDoc.mockReturnValue(p);
      return resolve;
    }

    it('讀取中封鎖完成，舊讀取結果不會蓋掉新封鎖', async () => {
      const resolveRead = deferredSnap();
      const loading = ensureBlockList();
      await flush();
      mocks.callFn.mockResolvedValue(socialOk({ blockCount: 1 }));
      await blockUser({ uid: PEER, name: 'Alice' });
      resolveRead(snap(null));
      await loading;
      expect(isBlocked(PEER)).toBe(true);
      expect(getBlockCount()).toBe(1);
      expect(getBlockedList().map((p) => p.uid)).toEqual([PEER]);
    });

    it('讀取中解除封鎖完成，舊讀取結果不會把人加回來', async () => {
      const resolveRead = deferredSnap();
      const loading = ensureBlockList();
      await flush();
      mocks.callFn.mockResolvedValue(socialOk({ blockCount: 1 }));
      await unblockUser(PEER);
      resolveRead(snap({ list: { [PEER]: { n: 'Alice', at: 100 }, [OTHER]: { n: 'Bob', at: 50 } }, count: 2 }));
      await loading;
      expect(isBlocked(PEER)).toBe(false);
      expect(isBlocked(OTHER)).toBe(true);
      expect(getBlockCount()).toBe(1);
    });

    it('讀取失敗時仍保留讀取期間完成的封鎖', async () => {
      let rejectRead!: (e: unknown) => void;
      mocks.getDoc.mockReturnValue(
        new Promise((_, r) => {
          rejectRead = r;
        }),
      );
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const loading = ensureBlockList();
      await flush();
      mocks.callFn.mockResolvedValue(socialOk({ blockCount: 3 }));
      await blockUser({ uid: PEER, name: 'Alice' });
      rejectRead(new Error('offline'));
      await loading;
      expect(isBlocked(PEER)).toBe(true);
      expect(getBlockCount()).toBe(3);
      warn.mockRestore();
    });

    it('讀回之後的寫入不再暫存，下次換帳號也不帶過去', async () => {
      await ensureBlockList();
      mocks.callFn.mockResolvedValue(socialOk({ blockCount: 1 }));
      await blockUser({ uid: PEER, name: 'Alice' });
      mocks.uid = 'U' + 'd'.repeat(32);
      mocks.getDoc.mockResolvedValue(snap(null));
      await ensureBlockList();
      expect(isBlocked(PEER)).toBe(false);
      expect(getBlockCount()).toBe(0);
    });
  });
});
