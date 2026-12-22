/** 只給 tally-write.*.test.ts 用：假 Firestore ＋ 假 tallyWrite，逐鍵確認「寫入都在計次裡、只計一次、錯誤原樣」。 */
import { beforeEach, expect, it, vi } from 'vitest';

export const state = {
  /** 文件路徑 → 內容；讀取用。 */
  docs: new Map<string, Record<string, unknown>>(),
  /** 每次計次：鍵名＋結果。 */
  tallies: [] as string[],
  /** 每次真正送出的寫入。 */
  writes: [] as string[],
  /** 不合規則的寫入（在計次外面、在交易裡計次）。 */
  bad: [] as string[],
  /** 設了就讓每次寫入丟這個錯。 */
  fail: null as unknown,
  /** 只讓前幾次寫入失敗（測備援重送）；預設每次都失敗。 */
  failTimes: Infinity,
  /** 從第幾次寫入開始失敗（測分批寫到一半失敗）。 */
  failFrom: 1,
  active: 0,
  inTx: false,
};

function write(kind: string): Promise<void> {
  state.writes.push(kind);
  if (state.active !== 1) state.bad.push(`${kind} 不在計次裡`);
  return state.fail && state.writes.length >= state.failFrom && state.writes.length <= state.failTimes ? Promise.reject(state.fail as Error) : Promise.resolve();
}

const snap = (path: string) => ({
  id: path.split('/').pop(),
  ref: { path, id: path.split('/').pop() },
  exists: () => state.docs.has(path),
  data: () => state.docs.get(path),
  get: (field: string) => state.docs.get(path)?.[field],
  metadata: { fromCache: false },
});

type Ref = { path: string; id: string };
let auto = 0;
const join = (base: Partial<Ref> | undefined, parts: string[]): Ref => {
  const path = [base?.path, ...parts].filter(Boolean).join('/');
  return { path, id: path.split('/').pop() ?? '' };
};
const query = (source: Ref) => {
  const docs = [...state.docs.keys()]
    .filter((path) => path.startsWith(`${source.path}/`) && !path.slice(source.path.length + 1).includes('/'))
    .map(snap);
  return { docs, size: docs.length, empty: !docs.length, forEach: (fn: (d: unknown) => void) => docs.forEach(fn), metadata: { fromCache: false } };
};

export function fakeFirestore(): Record<string, unknown> {
  const read = async (ref: Ref) => snap(ref.path);
  const list = async (source: Ref) => query(source);
  return {
    doc: (base: Partial<Ref>, ...parts: string[]) => join(base, parts.length ? parts : [`auto${++auto}`]),
    collection: (base: Partial<Ref>, ...parts: string[]) => join(base, parts),
    query: (source: Ref) => source,
    where: () => ({}), orderBy: () => ({}), limit: () => ({}), startAfter: () => ({}), documentId: () => 'id',
    getDoc: read, getDocFromServer: read, getDocFromCache: read,
    getDocs: list, getDocsFromServer: list, getDocsFromCache: list,
    serverTimestamp: () => 'ts', deleteField: () => 'del', increment: (n: number) => ({ n }),
    arrayUnion: (...v: unknown[]) => ({ v }), arrayRemove: (...v: unknown[]) => ({ v }),
    Timestamp: { now: () => ({ toMillis: () => 0 }), fromMillis: (ms: number) => ({ toMillis: () => ms }), fromDate: (d: Date) => ({ toMillis: () => d.getTime() }) },
    setDoc: () => write('setDoc'),
    updateDoc: () => write('updateDoc'),
    deleteDoc: () => write('deleteDoc'),
    addDoc: async () => { await write('addDoc'); return { id: `auto${++auto}` }; },
    writeBatch: () => ({ set: vi.fn(), update: vi.fn(), delete: vi.fn(), commit: () => write('commit') }),
    runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => {
      await write('runTransaction');
      state.inTx = true;
      try {
        return await fn({ get: read, set: vi.fn(), update: vi.fn(), delete: vi.fn() });
      } finally {
        state.inTx = false;
      }
    },
  };
}

export function fakeFirebase(): Record<string, unknown> {
  const context = { app: {}, db: {}, auth: { currentUser: { uid: 'u1' } } };
  return { getFirebase: async () => context, shouldUseEmulator: () => false };
}

export function fakeTally(): Record<string, unknown> {
  return {
    tally: vi.fn(),
    tallyCall: (_name: string, _req: unknown, run: () => unknown) => run(),
    tallyWrite: async (name: string, run: () => Promise<unknown>) => {
      if (state.inTx) state.bad.push(`${name} 在交易裡計次`);
      if (state.active) state.bad.push(`${name} 計次包了兩層`);
      state.active += 1;
      try {
        const res = await run();
        state.tallies.push(`${name} ok`);
        return res;
      } catch (err) {
        state.tallies.push(`${name} err`);
        throw err;
      } finally {
        state.active -= 1;
      }
    },
  };
}

export interface WriteCase {
  key: string;
  /** 同一個鍵有幾種寫法時用來區分。 */
  label?: string;
  /** 寫入前要存在的文件。 */
  docs?: Record<string, Record<string, unknown>>;
  /** 這支函式本來就會把錯誤換成自己的：只確認有丟錯。 */
  rewraps?: true;
  /** 呼叫正式碼裡的那支函式。 */
  call: () => Promise<unknown>;
}

/** 每個案例跑兩次：寫入成功、寫入失敗。 */
export function runWriteCases(cases: WriteCase[]): void {
  beforeEach(() => {
    Object.assign(state, { tallies: [], writes: [], bad: [], fail: null, failTimes: Infinity, failFrom: 1, active: 0, inTx: false });
    state.docs.clear();
  });
  for (const { key, label, docs, rewraps, call } of cases) {
    const title = label ? `${key}（${label}）` : key;
    const seed = (): void => Object.entries(docs ?? {}).forEach(([path, data]) => state.docs.set(path, data));
    it(`${title}：成功記一次`, async () => {
      seed();
      await call();
      expect(state.writes).toHaveLength(1);
      expect(state.bad).toEqual([]);
      expect(state.tallies).toEqual([`${key} ok`]);
    });
    it(`${title}：失敗記一次，丟出同一個錯誤`, async () => {
      seed();
      const err = new Error('write-failed');
      state.fail = err;
      const thrown = await call().then(() => null, (e: unknown) => e);
      if (rewraps) expect(thrown).toBeInstanceOf(Error);
      else expect(thrown).toBe(err);
      expect(state.bad).toEqual([]);
      expect(state.tallies).toEqual([`${key} err`]);
    });
  }
}
