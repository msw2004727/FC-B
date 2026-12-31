// 測試用假 Firestore：找人範圍相關的後台頁共用。文件以完整路徑為鍵。
import { vi } from 'vitest';

type Data = Record<string, unknown>;
interface Constraint { k: 'where' | 'order' | 'limit' | 'after'; f?: string; op?: string; v?: unknown }
interface Ref { path: string; constraints?: Constraint[]; group?: boolean }

export const docs = new Map<string, Data>();
export const log: string[] = [];
/** 這些路徑前綴的讀取會失敗；值是錯誤代碼。 */
export const failing = new Map<string, string>();

export function resetFake(seed: Record<string, Data> = {}): void {
  docs.clear();
  log.length = 0;
  failing.clear();
  for (const [path, data] of Object.entries(seed)) docs.set(path, data);
}

export const ts = (ms: number): { toMillis: () => number } => ({ toMillis: () => ms });

const comparable = (value: unknown): unknown =>
  (value && typeof value === 'object' && 'toMillis' in value ? (value as { toMillis: () => number }).toMillis() : value);

function guard(path: string): void {
  for (const [prefix, code] of failing) {
    if (path.startsWith(prefix)) throw Object.assign(new Error(code), { code });
  }
}

const idOf = (path: string): string => path.split('/').pop()!;

function matches(path: string, data: Data, c: Constraint): boolean {
  const actual = comparable(c.f === '__name__' ? idOf(path) : data[c.f!]);
  const wanted = comparable(c.v);
  if (c.op === 'in') return (wanted as unknown[]).includes(actual);
  if (c.op === '==') return actual === wanted;
  if (typeof actual !== 'number' || typeof wanted !== 'number') return false;
  return c.op === '>' ? actual > wanted : actual <= wanted;
}

function select(ref: Ref): [string, Data][] {
  const depth = ref.path.split('/').length + 1;
  let found = [...docs].filter(([path]) => (ref.group
    ? path.split('/').at(-2) === ref.path
    : path.startsWith(`${ref.path}/`) && path.split('/').length === depth));
  for (const c of ref.constraints ?? []) {
    if (c.k === 'where') found = found.filter(([path, data]) => matches(path, data, c));
    if (c.k === 'order') {
      const key = ([path, data]: [string, Data]): unknown => comparable(c.f === '__name__' ? idOf(path) : data[c.f!]);
      found.sort((a, b) => (key(a)! < key(b)! ? -1 : key(a)! > key(b)! ? 1 : 0));
    }
  }
  const max = ref.constraints?.find(c => c.k === 'limit')?.v as number | undefined;
  return max === undefined ? found : found.slice(0, max);
}

const describeQuery = (ref: Ref): string => `${ref.group ? 'group:' : ''}${ref.path}${(ref.constraints ?? [])
  .filter(c => c.k === 'where').map(c => ` ${c.f}${c.op}`).join('')}`;

const join = (...segments: unknown[]): string => segments.join('/');

export const sdk = {
  collection: (_db: unknown, ...segments: string[]): Ref => ({ path: join(...segments) }),
  collectionGroup: (_db: unknown, name: string): Ref => ({ path: name, group: true }),
  doc: (_db: unknown, ...segments: string[]): Ref => ({ path: join(...segments) }),
  documentId: () => '__name__',
  where: (f: string, op: string, v: unknown): Constraint => ({ k: 'where', f, op, v }),
  orderBy: (f: string): Constraint => ({ k: 'order', f }),
  limit: (v: number): Constraint => ({ k: 'limit', v }),
  startAfter: (v: unknown): Constraint => ({ k: 'after', v }),
  query: (base: Ref, ...constraints: Constraint[]): Ref => ({ ...base, constraints: [...(base.constraints ?? []), ...constraints] }),
  getDoc: vi.fn(async (ref: Ref) => {
    log.push(`get ${ref.path}`);
    guard(ref.path);
    const data = docs.get(ref.path);
    return { id: idOf(ref.path), exists: () => data !== undefined, data: () => data };
  }),
  getDocs: vi.fn(async (ref: Ref) => {
    log.push(`list ${describeQuery(ref)}`);
    guard(ref.path);
    return {
      docs: select(ref).map(([path, data]) => {
        const parts = path.split('/');
        const parent = parts.length >= 4 ? { id: parts.at(-3)!, parent: { id: parts.at(-4)! } } : null;
        return { id: idOf(path), data: () => data, ref: { parent: { parent } } };
      }),
    };
  }),
  getCountFromServer: vi.fn(async (ref: Ref) => {
    log.push(`count ${describeQuery(ref)}`);
    return { data: () => ({ count: select(ref).length }) };
  }),
  Timestamp: { fromMillis: ts },
};

/** `loadGraph` 的回傳：好友（fr）、關注（f）、只被對方關注（fb）。 */
export const graphOf = (friends: readonly string[], follows: readonly string[] = [], followers: readonly string[] = []) => ({
  entries: Object.fromEntries([
    ...friends.map(uid => [uid, { f: true, fr: true }]),
    ...follows.map(uid => [uid, { f: true }]),
    ...followers.map(uid => [uid, { fb: true }]),
  ]),
});
