import { doc, getDoc } from 'firebase/firestore';
import { getLastKnownAuthUid } from '@/data/auth';
import { getFirebase } from '@/data/firebase';
import { isReviewerMode, showReviewerDemo } from '@/data/reviewer-mode';
import { callFn } from '@/data/callables';

/**
 * 封鎖／解除封鎖的呼叫錯誤；code 取伺服器 details.code（BLOCK_LIST_FULL…），逾時為 TIMEOUT，其餘 INTERNAL。
 * 不引用好友功能的 social-callable：避免它被拆成共用 chunk、讓入口的動態依賴表多一個檔（入口 +0）。
 */
export class BlockCallError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.name = 'BlockCallError';
    this.code = code;
  }
}

const BLOCK_CALL_TIMEOUT_MS = 10_000;

function toBlockCallError(err: unknown): BlockCallError {
  if (err instanceof BlockCallError) return err;
  if (err && typeof err === 'object') {
    const e = err as { code?: unknown; details?: unknown };
    const detail = e.details && typeof e.details === 'object' ? (e.details as { code?: unknown }).code : undefined;
    if (typeof detail === 'string' && /^[A-Z_]{3,40}$/.test(detail)) return new BlockCallError(detail);
    const raw = typeof e.code === 'string' ? e.code.replace(/^functions\//, '') : '';
    if (raw === 'unauthenticated') return new BlockCallError('UNAUTHENTICATED');
    if (raw === 'deadline-exceeded') return new BlockCallError('TIMEOUT');
  }
  return new BlockCallError('INTERNAL');
}

/** 呼叫 socialAction 的 block／unblock，回傳伺服器的 blockCount（沒有就 null）。 */
async function callBlockAction(action: 'block' | 'unblock', peerUid: string): Promise<number | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new BlockCallError('TIMEOUT')), BLOCK_CALL_TIMEOUT_MS);
  });
  try {
    const opId = `op_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const raw = await Promise.race([
      callFn('socialAction', { action, peerUid, opId }, { timeout: BLOCK_CALL_TIMEOUT_MS }),
      timeout,
    ]);
    if (!raw || typeof raw !== 'object' || (raw as { ok?: unknown }).ok !== true) throw new BlockCallError('INTERNAL');
    const count = (raw as { blockCount?: unknown }).blockCount;
    return typeof count === 'number' ? count : null;
  } catch (err) {
    throw toBlockCallError(err);
  } finally {
    clearTimeout(timer);
  }
}

export interface BlockedPerson {
  uid: string;
  name: string;
  photo: string | null;
  at: number;
}

let owner: string | null = null;
let loaded = false;
let map = new Map<string, BlockedPerson>();
let count = 0;
let inflight: Promise<void> | null = null;
let generation = 0;
const listeners = new Set<() => void>();
const busy = new Set<string>();
/**
 * 名單第一次讀回之前完成的封鎖／解除：讀回時蓋回去，以最新寫入為準（讀取可能早於寫入送出）。
 * 值為 null 代表已解除；count 為最後一次寫入時伺服器回的 blockCount。
 */
let pending = new Map<string, BlockedPerson | null>();
let pendingCount: number | null = null;

/**
 * 讀取失敗時的自動重試間隔（毫秒）。失敗不當成「沒有封鎖」：loaded 維持 false（名單頁維持載入中、
 * 不顯示「沒有封鎖任何人」），依序自動重讀；用完後下一次 ensureBlockList（重新進頁面）照樣會再讀。
 */
const RETRY_DELAYS_MS = [2_000, 8_000, 30_000];
let failures = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

function clearRetry(): void {
  if (retryTimer !== null) clearTimeout(retryTimer);
  retryTimer = null;
}

function scheduleRetry(gen: number): void {
  clearRetry();
  const delay = RETRY_DELAYS_MS[failures - 1];
  if (delay === undefined) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (gen === generation && !loaded) ensureBlockList().catch(() => undefined);
  }, delay);
}

function recordWrite(uid: string, value: BlockedPerson | null, serverCount: number | null): void {
  if (loaded) return;
  pending.set(uid, value);
  pendingCount = serverCount;
}

function applyPending(): void {
  if (pending.size === 0) return;
  for (const [uid, value] of pending) {
    if (value) map.set(uid, value);
    else map.delete(uid);
  }
  count = pendingCount ?? map.size;
  pending = new Map();
  pendingCount = null;
}

function emit(): void {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // 個別監聽者出錯不影響其他
    }
  });
}

function currentOwner(): string | null {
  const next = getLastKnownAuthUid() ?? null;
  if (next !== owner) {
    generation += 1;
    loaded = false;
    map = new Map();
    count = 0;
    inflight = null;
    busy.clear();
    pending = new Map();
    pendingCount = null;
    failures = 0;
    clearRetry();
    owner = next;
    emit();
  }
  return owner;
}

function parseList(raw: unknown): Map<string, BlockedPerson> {
  const out = new Map<string, BlockedPerson>();
  if (!raw || typeof raw !== 'object') return out;
  for (const [uid, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== 'object') continue;
    const r = v as Record<string, unknown>;
    if (typeof r.n !== 'string' || typeof r.at !== 'number') continue;
    const photo = typeof r.p === 'string' ? r.p : null;
    const name = r.n.trim() ? r.n : '';
    out.set(uid, { uid, name, photo, at: r.at });
  }
  return out;
}

export function ensureBlockList(): Promise<void> {
  const me = currentOwner();
  if (!me) return Promise.resolve();
  if (loaded) return Promise.resolve();
  if (inflight) return inflight;
  const gen = generation;
  const p = (async () => {
    try {
      const { db } = await getFirebase();
      const ref = doc(db, 'users', me, 'pmMeta', 'blocks');
      const snap = await getDoc(ref);
      if (gen === generation) {
        const data = snap.exists() ? snap.data() : null;
        const d = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
        map = parseList(d?.list);
        count = d && typeof d.count === 'number' ? d.count : map.size;
        applyPending();
        loaded = true;
        failures = 0;
        clearRetry();
        emit();
      }
    } catch {
      if (gen === generation) {
        // 失敗不當成空名單：維持未載入（pending 留著，讀成功時再蓋回），排下一次重讀。
        // eslint-disable-next-line no-console
        console.warn('[block-store] 封鎖名單讀取失敗');
        failures += 1;
        scheduleRetry(gen);
      }
    } finally {
      if (gen === generation) inflight = null;
    }
  })();
  inflight = p;
  return p;
}

export function isBlocked(uid: string): boolean {
  currentOwner();
  return map.has(uid);
}

export function isBlockListLoaded(): boolean {
  currentOwner();
  return loaded;
}

export function getBlockedList(): BlockedPerson[] {
  currentOwner();
  return Array.from(map.values()).sort((a, b) => b.at - a.at);
}

export function isBlockBusy(uid: string): boolean {
  return busy.has(uid);
}

export function getBlockCount(): number {
  currentOwner();
  return count;
}

export function subscribeBlocks(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export async function blockUser(peer: { uid: string; name: string; photo?: string | null }): Promise<'ok' | 'demo'> {
  if (isReviewerMode()) {
    await showReviewerDemo('block');
    return 'demo';
  }
  const me = currentOwner();
  if (!me) throw new BlockCallError('UNAUTHENTICATED');
  if (busy.has(peer.uid)) return 'ok';
  busy.add(peer.uid);
  emit();
  const gen = generation;
  try {
    const blockCount = await callBlockAction('block', peer.uid);
    if (gen === generation) {
      const person = { uid: peer.uid, name: peer.name, photo: peer.photo ?? null, at: Date.now() };
      map.set(peer.uid, person);
      count = blockCount ?? map.size;
      recordWrite(peer.uid, person, blockCount);
      emit();
    }
    void import('@/features/profile/friends/friends-cache')
      .then((m) => {
        if (m.peekGraph(me)) return m.loadGraph(me, { force: true });
        return undefined;
      })
      .catch(() => undefined);
  } finally {
    busy.delete(peer.uid);
    emit();
  }
  return 'ok';
}

export async function unblockUser(uid: string): Promise<'ok' | 'demo'> {
  if (isReviewerMode()) {
    await showReviewerDemo('unblock');
    return 'demo';
  }
  const me = currentOwner();
  if (!me) throw new BlockCallError('UNAUTHENTICATED');
  if (busy.has(uid)) return 'ok';
  busy.add(uid);
  emit();
  const gen = generation;
  try {
    const blockCount = await callBlockAction('unblock', uid);
    if (gen === generation) {
      map.delete(uid);
      count = blockCount ?? map.size;
      recordWrite(uid, null, blockCount);
      emit();
    }
  } finally {
    busy.delete(uid);
    emit();
  }
  return 'ok';
}

export function _resetBlockStoreForTest(): void {
  owner = null;
  loaded = false;
  map = new Map();
  count = 0;
  inflight = null;
  generation += 1;
  busy.clear();
  pending = new Map();
  pendingCount = null;
  failures = 0;
  clearRetry();
}
