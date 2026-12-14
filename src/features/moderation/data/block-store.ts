import { doc, getDoc } from 'firebase/firestore';
import { getLastKnownAuthUid } from '@/data/auth';
import { getFirebase } from '@/data/firebase';
import { isReviewerMode, showReviewerDemo } from '@/data/reviewer-mode';
import { callSocialAction, SocialCallError } from '@/features/profile/friends/social-callable';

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
        loaded = true;
        emit();
      }
    } catch {
      if (gen === generation) {
        // eslint-disable-next-line no-console
        console.warn('[block-store] 封鎖名單讀取失敗');
        map = new Map();
        count = 0;
        loaded = true;
        emit();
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
  if (!me) throw new SocialCallError('UNAUTHENTICATED');
  if (busy.has(peer.uid)) return 'ok';
  busy.add(peer.uid);
  emit();
  const gen = generation;
  try {
    const res = await callSocialAction({ action: 'block', peerUid: peer.uid });
    if (gen === generation) {
      map.set(peer.uid, { uid: peer.uid, name: peer.name, photo: peer.photo ?? null, at: Date.now() });
      count = typeof res.blockCount === 'number' ? res.blockCount : map.size;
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
  if (!me) throw new SocialCallError('UNAUTHENTICATED');
  if (busy.has(uid)) return 'ok';
  busy.add(uid);
  emit();
  const gen = generation;
  try {
    const res = await callSocialAction({ action: 'unblock', peerUid: uid });
    if (gen === generation) {
      map.delete(uid);
      count = typeof res.blockCount === 'number' ? res.blockCount : map.size;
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
}
