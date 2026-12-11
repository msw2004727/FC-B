// 站內搜尋索引讀取（延後分塊）。後端 FC functions/search-index.js 寫 (default) searchIndex/public（多份時 public-2…）。
// 讀法照 banners-rest：Firestore REST 匿名 GET，不帶憑證、不帶 API key；任何失敗回 null，不丟錯。
// 快取 localStorage：30 分鐘內直接用；過期先給舊的、背景換新；離線或失敗時舊快取照用。
import { FIREBASE_CONFIG } from '@/data/firebase-config';
import type { SearchDoc, SearchKind } from './match';

export const SEARCH_INDEX_VERSION = 1;
export const SEARCH_CACHE_KEY = 'toosterx_search_idx_v1';
export const SEARCH_CACHE_FRESH_MS = 30 * 60 * 1000;
export const SEARCH_REST_TIMEOUT_MS = 6000;
const PART_MAX_BYTES = 1_500_000;
const CACHE_MAX_CHARS = 1_500_000;
const MAX_PARTS = 4;

export interface SearchIndexData {
  builtAt: string;
  fetchedAt: number;
  hot: string[];
  syn: string[][];
  docs: SearchDoc[];
}

interface CacheShape {
  v: number;
  builtAt: string;
  fetchedAt: number;
  hot: string[];
  syn: string[][];
  rows: string;
}

const KIND: Record<string, SearchKind> = { e: 'event', c: 'competition', k: 'club', v: 'venue' };
// 後端 functions/search-index.js STATUS：upcoming 對到前端 soon，其餘同名。
const STATUS_MAP: Record<string, NonNullable<SearchDoc['s']>> = {
  open: 'open', full: 'full', upcoming: 'soon', closed: 'closed', live: 'live', postponed: 'postponed', ended: 'ended', cancelled: 'cancelled',
};

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** 一條 `[kind, id, name, place, tags[], date, status, sport, count, flags]` → SearchDoc；形狀不對就丟掉這條。 */
export function rowToDoc(row: unknown): SearchDoc | null {
  if (!Array.isArray(row)) return null;
  const k = KIND[str(row[0])];
  const id = str(row[1]).trim();
  const n = str(row[2]).trim();
  if (!k || !id || !n) return null;
  const s = str(row[6]);
  const doc: SearchDoc = { k, id, n };
  const p = str(row[3]).trim();
  if (p) doc.p = p;
  if (Array.isArray(row[4])) doc.t = row[4].filter((x): x is string => typeof x === 'string' && x.trim() !== '').slice(0, 12);
  const d = str(row[5]);
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) doc.d = d;
  if (Object.prototype.hasOwnProperty.call(STATUS_MAP, s)) doc.s = STATUS_MAP[s];
  const sp = str(row[7]);
  if (sp) doc.sp = sp;
  if (typeof row[8] === 'number' && Number.isFinite(row[8]) && row[8] > 0) doc.c = Math.floor(row[8]);
  if (str(row[9]).includes('b')) doc.b = true;
  return doc;
}

export function parseRows(json: string): SearchDoc[] {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const out: SearchDoc[] = [];
  for (const row of raw) {
    const doc = rowToDoc(row);
    if (doc) out.push(doc);
  }
  return out;
}

function strArray(v: unknown): string[] {
  const values = (v as { arrayValue?: { values?: unknown[] } } | undefined)?.arrayValue?.values;
  if (!Array.isArray(values)) return [];
  return values.map((x) => str((x as { stringValue?: unknown }).stringValue)).filter(Boolean);
}

interface RestPart {
  v: number;
  parts: number;
  builtAt: string;
  hot: string[];
  syn: string[][];
  data: string;
}

/** Firestore REST 文件 JSON → 需要的欄位；版本不認得或形狀不對回 null。 */
export function parseRestDoc(json: unknown): RestPart | null {
  const f = (json as { fields?: Record<string, Record<string, unknown>> } | null)?.fields;
  if (!f) return null;
  const v = Number(f.v?.integerValue);
  if (v !== SEARCH_INDEX_VERSION) return null;
  const parts = Math.max(1, Math.min(MAX_PARTS, Number(f.parts?.integerValue) || 1));
  const data = str(f.data?.stringValue);
  // 後端把 syn 存成 JSON 字串（Firestore 不支援巢狀陣列）。
  let synRaw: unknown = null;
  try {
    synRaw = JSON.parse(str(f.syn?.stringValue) || 'null');
  } catch {
    synRaw = null;
  }
  const syn = Array.isArray(synRaw)
    ? synRaw
        .map((g) => (Array.isArray(g) ? g.filter((w): w is string => typeof w === 'string' && w !== '') : []))
        .filter((g) => g.length > 1)
    : [];
  return { v, parts, builtAt: str(f.builtAt?.timestampValue), hot: strArray(f.hot).slice(0, 8), syn, data };
}

export function searchIndexDocUrl(part: number, projectId: string = FIREBASE_CONFIG.projectId): string {
  const id = part <= 1 ? 'public' : `public-${part}`;
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/searchIndex/${id}`;
}

async function getPart(fetchImpl: typeof fetch, part: number, signal: AbortSignal | undefined): Promise<RestPart | null> {
  const res = await fetchImpl(searchIndexDocUrl(part), { method: 'GET', credentials: 'omit', signal });
  if (!res.ok) return null;
  const declared = Number(res.headers?.get('content-length'));
  if (Number.isFinite(declared) && declared > PART_MAX_BYTES) return null;
  const text = await res.text();
  if (text.length > PART_MAX_BYTES) return null;
  return parseRestDoc(JSON.parse(text));
}

/** 把多份的 data（各自是 JSON 陣列字串）接成一個陣列字串。 */
function joinRows(chunks: string[]): string {
  const inner = chunks.map((c) => c.trim().replace(/^\[/, '').replace(/\]$/, '').trim()).filter(Boolean);
  return `[${inner.join(',')}]`;
}

export interface FetchOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  now?: () => number;
}

/** 讀整份索引（含分片）；任何失敗回 null。 */
export async function fetchSearchIndex(options: FetchOptions = {}): Promise<{ cache: CacheShape; data: SearchIndexData } | null> {
  const fetchImpl = options.fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const onAbort = (): void => controller?.abort();
  options.signal?.addEventListener('abort', onAbort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timedOut = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        controller?.abort();
        resolve(null);
      }, SEARCH_REST_TIMEOUT_MS);
    });
    const work = (async () => {
      const first = await getPart(fetchImpl, 1, controller?.signal);
      if (!first) return null;
      const chunks = [first.data];
      for (let i = 2; i <= first.parts; i += 1) {
        const p = await getPart(fetchImpl, i, controller?.signal);
        // 分片要同一次重建的（builtAt 相同），否則這次不用。
        if (!p || p.builtAt !== first.builtAt) return null;
        chunks.push(p.data);
      }
      const rows = joinRows(chunks);
      const now = (options.now ?? Date.now)();
      const cache: CacheShape = { v: SEARCH_INDEX_VERSION, builtAt: first.builtAt, fetchedAt: now, hot: first.hot, syn: first.syn, rows };
      return { cache, data: { builtAt: first.builtAt, fetchedAt: now, hot: first.hot, syn: first.syn, docs: parseRows(rows) } };
    })();
    return await Promise.race([work, timedOut]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
    controller?.abort();
  }
}

export function readSearchCache(): SearchIndexData | null {
  try {
    const raw = localStorage.getItem(SEARCH_CACHE_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as Partial<CacheShape>;
    if (c.v !== SEARCH_INDEX_VERSION || typeof c.rows !== 'string' || typeof c.fetchedAt !== 'number') return null;
    return {
      builtAt: str(c.builtAt),
      fetchedAt: c.fetchedAt,
      hot: Array.isArray(c.hot) ? c.hot.filter((x): x is string => typeof x === 'string') : [],
      syn: Array.isArray(c.syn) ? c.syn.filter((g): g is string[] => Array.isArray(g)) : [],
      docs: parseRows(c.rows),
    };
  } catch {
    return null;
  }
}

export function writeSearchCache(cache: CacheShape): void {
  try {
    const raw = JSON.stringify(cache);
    if (raw.length > CACHE_MAX_CHARS) {
      localStorage.removeItem(SEARCH_CACHE_KEY);
      return;
    }
    localStorage.setItem(SEARCH_CACHE_KEY, raw);
  } catch {
    /* 存不下就不存 */
  }
}

export function isFresh(data: SearchIndexData | null, now: number = Date.now()): boolean {
  return Boolean(data) && now - (data as SearchIndexData).fetchedAt < SEARCH_CACHE_FRESH_MS && now >= (data as SearchIndexData).fetchedAt;
}

/* ── 最近搜尋（只存本機，最多 8 筆） ── */
export const RECENT_KEY = 'toosterx_search_recent_v1';
const RECENT_MAX = 8;

export function readRecent(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string' && x.trim() !== '').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export function pushRecent(term: string): string[] {
  const t = term.trim().slice(0, 40);
  if (!t) return readRecent();
  const next = [t, ...readRecent().filter((x) => x !== t)].slice(0, RECENT_MAX);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  return next;
}

export function clearRecent(): void {
  try {
    localStorage.removeItem(RECENT_KEY);
  } catch {
    /* ignore */
  }
}
