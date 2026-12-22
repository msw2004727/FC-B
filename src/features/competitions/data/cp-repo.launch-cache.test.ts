// 開賽閘門快取（顧問 §3.368 P2-1）：同一個 repo 內 cpConfig/launch 與 testers 在 LAUNCH_CACHE_MS 內只讀一次；
// 同時進行中的讀取共用；失敗不留；過期重讀。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAUNCH_CACHE_MS, createCompetitionsRepo, type CpFirestoreSdk } from './cp-repo';

function harness(extra: Partial<CpFirestoreSdk> = {}) {
  const docs = new Map<string, Record<string, unknown>>();
  const gets: string[] = [];
  let failNext = 0;
  const sdk: CpFirestoreSdk = {
    doc: (_db, path) => ({ path }),
    collection: (_db, path) => ({ path }),
    query: (col) => col,
    where: () => ({}),
    limit: () => ({}),
    async getDoc(ref) {
      const path = (ref as { path: string }).path;
      gets.push(path);
      if (failNext > 0) {
        failNext -= 1;
        throw new Error('offline');
      }
      const data = docs.get(path);
      return { id: path.split('/').at(-1) ?? '', exists: () => data != null, data: () => data } as never;
    },
    async getDocs() {
      return { docs: [] } as never;
    },
    ...extra,
  };
  const repo = createCompetitionsRepo({ getDb: async () => ({}), loadSdk: async () => sdk });
  return {
    repo,
    docs,
    gets,
    failOnce() {
      failNext += 1;
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-20T04:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('getLaunch 記憶體快取', () => {
  it('快取時間內只讀一次（含同時進行中的兩次呼叫），過期才重讀', async () => {
    const box = harness();
    box.docs.set('cpConfig/launch', { isPublic: true, bannedWords: [] });
    const [a, b] = await Promise.all([box.repo.getLaunch(), box.repo.getLaunch()]);
    expect(a).toEqual({ isPublic: true, bannedWords: [] });
    expect(b).toEqual(a);
    await box.repo.getLaunch();
    expect(box.gets).toEqual(['cpConfig/launch']);

    vi.setSystemTime(Date.now() + LAUNCH_CACHE_MS - 1);
    await box.repo.getLaunch();
    expect(box.gets).toHaveLength(1);
    vi.setSystemTime(Date.now() + 1);
    await box.repo.getLaunch();
    expect(box.gets).toHaveLength(2);
  });

  it('文件不存在（null）也記住；讀取失敗不記住，下次重讀', async () => {
    const box = harness();
    await expect(box.repo.getLaunch()).resolves.toBeNull();
    await expect(box.repo.getLaunch()).resolves.toBeNull();
    expect(box.gets).toHaveLength(1);

    const other = harness();
    other.docs.set('cpConfig/launch', { isPublic: false });
    other.failOnce();
    await expect(other.repo.getLaunch()).rejects.toThrow('offline');
    await expect(other.repo.getLaunch()).resolves.toEqual({ isPublic: false, bannedWords: [] });
    expect(other.gets).toHaveLength(2);
  });

  it('測試者依 uid 分開記住；非法 uid 不讀', async () => {
    const box = harness();
    box.docs.set('cpConfig/launch/testers/uid_me', { ok: true });
    await expect(box.repo.getLaunchTester('uid_me')).resolves.toBe(true);
    await expect(box.repo.getLaunchTester('uid_me')).resolves.toBe(true);
    await expect(box.repo.getLaunchTester('uid_no')).resolves.toBe(false);
    await expect(box.repo.getLaunchTester('uid_no')).resolves.toBe(false);
    await expect(box.repo.getLaunchTester('a/b')).resolves.toBe(false);
    expect(box.gets).toEqual(['cpConfig/launch/testers/uid_me', 'cpConfig/launch/testers/uid_no']);
  });
});

// 顧問 §3.2062／§3.2063：重試要真的重讀；SDK 判定離線後讀取會立刻失敗，重讀前先讓 asia-main 重新連線。
describe('重試重讀（fresh）', () => {
  function reconnectable() {
    const order: string[] = [];
    let offline = true;
    let hang = false;
    const db = { name: 'asia-main' };
    const sdk = {
      doc: (_db: unknown, path: string) => ({ path }),
      collection: (_db: unknown, path: string) => ({ path }),
      query: (col: unknown) => col,
      where: () => ({}),
      limit: () => ({}),
      getDoc: async (ref: { path: string }) => {
        order.push(ref.path);
        if (hang) return new Promise(() => undefined);
        if (offline) throw new Error('client is offline');
        return { id: 'x', exists: () => true, data: () => ({ isPublic: true, bannedWords: [] }) };
      },
      getDocs: async () => ({ docs: [] }),
      disableNetwork: async (target: unknown) => { expect(target).toBe(db); order.push('disable'); },
      enableNetwork: async (target: unknown) => { expect(target).toBe(db); order.push('enable'); offline = false; },
    } as unknown as CpFirestoreSdk;
    return { order, setHang: (value: boolean) => { hang = value; }, repo: createCompetitionsRepo({ getDb: async () => db, loadSdk: async () => sdk }) };
  }

  it('離線狀態下一般讀取立刻失敗；fresh 先重新連線，一次就讀到；一般讀取不重新連線', async () => {
    const box = reconnectable();
    await expect(box.repo.getLaunch()).rejects.toThrow();
    expect(box.order).toEqual(['cpConfig/launch']);
    await expect(box.repo.getLaunch(true)).resolves.toMatchObject({ isPublic: true });
    expect(box.order).toEqual(['cpConfig/launch', 'disable', 'enable', 'cpConfig/launch']);
    await box.repo.getLaunch();
    expect(box.order).toHaveLength(4);
  });

  it('上一次讀取卡住不回：一般讀取共用同一個，fresh 重新發出', async () => {
    const box = reconnectable();
    box.setHang(true);
    void box.repo.getLaunch();
    void box.repo.getLaunch();
    await vi.waitFor(() => expect(box.order).toEqual(['cpConfig/launch']));
    box.setHang(false);
    await expect(box.repo.getLaunch(true)).resolves.toMatchObject({ isPublic: true });
  });

  it('重新連線本身出錯：照樣讀取', async () => {
    const box = harness({
      disableNetwork: async () => { throw new Error('disable'); },
      enableNetwork: async () => { throw new Error('enable'); },
    });
    box.docs.set('cpConfig/launch', { isPublic: true, bannedWords: [] });
    await expect(box.repo.getLaunch(true)).resolves.toMatchObject({ isPublic: true });
  });

  it('getLaunchTester 的 fresh 也不看快取', async () => {
    const box = harness();
    await box.repo.getLaunchTester('u1');
    await box.repo.getLaunchTester('u1');
    expect(box.gets).toHaveLength(1);
    await box.repo.getLaunchTester('u1', true);
    expect(box.gets).toHaveLength(2);
  });
});

describe('listPublic：連不上伺服器時不當成 0 場', () => {
  const repoWith = (snap: unknown) => createCompetitionsRepo({
    getDb: async () => ({}),
    loadSdk: async () => ({
      doc: () => ({}), collection: () => ({}), query: (col: unknown) => col, where: () => ({}), limit: () => ({}),
      getDoc: async () => { throw new Error('unused'); }, getDocs: async () => snap,
    }) as unknown as CpFirestoreSdk,
  });
  it('0 筆且來自本機快取：丟錯；伺服器回 0 筆：空清單', async () => {
    await expect(repoWith({ docs: [], metadata: { fromCache: true } }).listPublic()).rejects.toThrow();
    await expect(repoWith({ docs: [], metadata: { fromCache: false } }).listPublic()).resolves.toEqual([]);
  });
});
