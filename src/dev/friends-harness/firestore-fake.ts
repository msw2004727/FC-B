// 截圖台：firebase/firestore 換成讀 store.ts 的記憶體資料；寫入一律不做事。其他匯出照原套件（不會真的連線：getFirebase 也是假的）。
import { DB } from './store';

export * from 'firebase/firestore';

type Ref = { __fake: 'doc' | 'col'; path: string; id: string };
type Filter = { __w: true; field: unknown; op: string; value: unknown };
type Q = { __fake: 'q'; path: string; filters: Filter[] };

const isRef = (v: unknown): v is Ref => Boolean(v && typeof v === 'object' && '__fake' in (v as object));

export function doc(base: unknown, ...segs: string[]): Ref {
  const prefix = isRef(base) ? `${base.path}/` : '';
  const path = prefix + segs.join('/');
  return { __fake: 'doc', path, id: path.split('/').pop() ?? '' };
}

export function collection(base: unknown, ...segs: string[]): Ref {
  const prefix = isRef(base) ? `${base.path}/` : '';
  const path = prefix + segs.join('/');
  return { __fake: 'col', path, id: path.split('/').pop() ?? '' };
}

export function documentId(): string {
  return '__id__';
}

export function where(field: unknown, op: string, value: unknown): Filter {
  return { __w: true, field, op, value };
}

export function orderBy(): object {
  return {};
}
export function limit(): object {
  return {};
}

export function query(col: Ref | Q, ...cs: unknown[]): Q {
  const filters = cs.filter((c): c is Filter => Boolean(c && typeof c === 'object' && '__w' in (c as object)));
  return { __fake: 'q', path: col.path, filters: [...('filters' in col ? col.filters : []), ...filters] };
}

function snapOf(path: string) {
  const data = DB[path];
  const id = path.split('/').pop() ?? '';
  return {
    id,
    ref: { __fake: 'doc', path, id },
    exists: () => data !== undefined,
    data: () => (data ? structuredClone(data) : undefined),
    get: (f: string) => data?.[f],
    metadata: { fromCache: false, hasPendingWrites: false },
  };
}

export async function getDoc(ref: Ref) {
  return snapOf(ref.path);
}
export const getDocFromServer = getDoc;
export const getDocFromCache = getDoc;

function listDocs(q: Q | Ref) {
  const path = q.path;
  const depth = path.split('/').length + 1;
  const filters = 'filters' in q ? q.filters : [];
  const ids = Object.keys(DB).filter((k) => k.startsWith(`${path}/`) && k.split('/').length === depth);
  const docs = ids
    .map((k) => snapOf(k))
    .filter((d) =>
      filters.every((f) => {
        const v = f.field === '__id__' ? d.id : (d.data() as Record<string, unknown>)[String(f.field)];
        if (f.op === '==') return v === f.value;
        if (f.op === 'in') return Array.isArray(f.value) && f.value.includes(v);
        if (f.op === 'array-contains') return Array.isArray(v) && v.includes(f.value);
        return true;
      }),
    );
  return { docs, empty: docs.length === 0, size: docs.length, forEach: (fn: (d: unknown) => void) => docs.forEach(fn), metadata: { fromCache: false } };
}

export async function getDocs(q: Q | Ref) {
  return listDocs(q);
}
export const getDocsFromServer = getDocs;
export const getDocsFromCache = getDocs;

export function onSnapshot(target: Q | Ref, ...rest: unknown[]): () => void {
  const next = rest.find((r) => typeof r === 'function') as ((s: unknown) => void) | undefined;
  setTimeout(() => {
    if (!next) return;
    next(target.__fake === 'doc' ? snapOf(target.path) : listDocs(target));
  }, 0);
  return () => undefined;
}

export async function setDoc(): Promise<void> {}
export async function updateDoc(): Promise<void> {}
export async function deleteDoc(): Promise<void> {}
export async function addDoc(): Promise<Ref> {
  return { __fake: 'doc', path: 'x/y', id: 'y' };
}
export function writeBatch() {
  return { set() {}, update() {}, delete() {}, commit: async () => undefined };
}
