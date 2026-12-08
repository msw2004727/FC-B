import { doc, getDoc } from 'firebase/firestore';

import { on } from '@/core/events';
import { setFriendRankProvider } from '@/core/friend-rank';
import { getFirebase } from '@/data/firebase';

import {
  callSocialAction,
  SocialCallError,
  type SocialAction,
  type SocialEntry,
  type SocialResult,
} from './social-callable';

/**
 * 好友／關注本機快取（build-spec C.3，plan-v2 §6）。只能動態 import（不進入口）。
 * - 以登入者為單位：owner 換了（換帳號、登出）整份清空。
 * - graph 每個工作階段讀 1 次（socialGraph/{uid}，Rules 只有本人可 get）；開收件匣或好友頁籤時可 force 重讀。
 * - 樂觀更新：每位對方一把鎖、每次改動一個 token；伺服器回來時 token 不是最新就丟棄；
 *   失敗只在「目前快取仍是這次樂觀值」（token 仍是最新）時回滾；逾時（10 秒）以重讀 graph 結算。
 * - 收到 SOCIAL_DISABLED：回滾並記住本工作階段停用，之後不再呼叫。
 */

export interface PendingMark {
  at: number;
  exp: number;
  n?: string;
}

export interface GraphView {
  owner: string;
  entries: Record<string, SocialEntry>;
  pendingOut: Record<string, PendingMark>;
  pendingIn: Record<string, PendingMark>;
  counts: { following: number; friends: number };
  prefs: { openNotify?: boolean };
  loadedAt: number;
}

export interface Relation {
  f: boolean;
  fr: boolean;
  m: boolean;
  pendingOut: boolean;
  pendingIn: boolean;
  /** 處理中（鎖住）：畫面顯示新狀態，只加細的處理中標示。 */
  busy: boolean;
}

export const FRIENDS_MAX_ENTRIES = 500;

let graph: GraphView | null = null;
let avatars: { owner: string; map: Record<string, string> } | null = null;
let inflight: { owner: string; promise: Promise<GraphView> } | null = null;
let sessionDisabled = false;
/** 每次清空 +1；讀取回來時世代不同就丟棄（換帳號期間的舊結果不得寫回）。 */
let generation = 0;
const busy = new Set<string>();
const latestToken = new Map<string, number>();
let tokenSeq = 0;
/** setOpenNotify 的鎖。 */
let prefsBusy = false;
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // 單一訂閱者出錯不影響其他人
    }
  });
}

export function subscribeFriends(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function readPendingMap(raw: unknown): Record<string, PendingMark> {
  const out: Record<string, PendingMark> = {};
  if (!isPlainObject(raw)) return out;
  Object.keys(raw).forEach((uid) => {
    const v = raw[uid];
    if (isPlainObject(v) && typeof v.exp === 'number') {
      out[uid] = {
        at: typeof v.at === 'number' ? v.at : 0,
        exp: v.exp,
        ...(typeof v.n === 'string' ? { n: v.n } : {}),
      };
    }
  });
  return out;
}

/** Firestore 文件 → GraphView（缺欄位一律給空值；欄位型別不對的 entry 丟棄）。 */
export function toGraphView(owner: string, data: unknown, now = Date.now()): GraphView {
  const d = isPlainObject(data) ? data : {};
  const entries: Record<string, SocialEntry> = {};
  if (isPlainObject(d.entries)) {
    Object.keys(d.entries).forEach((uid) => {
      const e = (d.entries as Record<string, unknown>)[uid];
      if (isPlainObject(e) && typeof e.f === 'boolean' && typeof e.fr === 'boolean') {
        entries[uid] = {
          f: e.f,
          fr: e.fr,
          ...(typeof e.m === 'boolean' ? { m: e.m } : {}),
          ...(typeof e.fAt === 'number' ? { fAt: e.fAt } : {}),
          ...(typeof e.frAt === 'number' ? { frAt: e.frAt } : {}),
          ...(typeof e.n === 'string' ? { n: e.n } : {}),
        };
      }
    });
  }
  const counts = isPlainObject(d.counts) ? d.counts : {};
  const prefs = isPlainObject(d.prefs) ? d.prefs : {};
  return {
    owner,
    entries,
    pendingOut: readPendingMap(d.pendingOut),
    pendingIn: readPendingMap(d.pendingIn),
    counts: {
      following: typeof counts.following === 'number' ? counts.following : 0,
      friends: typeof counts.friends === 'number' ? counts.friends : 0,
    },
    prefs: typeof prefs.openNotify === 'boolean' ? { openNotify: prefs.openNotify } : {},
    loadedAt: now,
  };
}

/** 換帳號／登出時呼叫；owner 不同的快取一律丟棄。 */
export function resetFriendsCache(): void {
  generation += 1;
  graph = null;
  avatars = null;
  inflight = null;
  sessionDisabled = false;
  busy.clear();
  latestToken.clear();
  prefsBusy = false;
  emit();
}

function ensureOwner(owner: string): void {
  if (graph && graph.owner !== owner) resetFriendsCache();
  if (avatars && avatars.owner !== owner) avatars = null;
}

export function peekGraph(owner: string | null | undefined): GraphView | null {
  if (!owner || !graph || graph.owner !== owner) return null;
  return graph;
}

export async function loadGraph(owner: string, options: { force?: boolean } = {}): Promise<GraphView> {
  ensureOwner(owner);
  if (!options.force && graph) return graph;
  if (inflight && inflight.owner === owner && !options.force) return inflight.promise;
  const gen = generation;
  const promise = (async () => {
    const { db } = await getFirebase();
    const snap = await getDoc(doc(db, 'socialGraph', owner));
    const view = toGraphView(owner, snap.exists() ? snap.data() : null);
    // 讀取期間換了帳號：丟棄結果
    if (gen !== generation) return view;
    graph = view;
    emit();
    return view;
  })();
  inflight = { owner, promise };
  try {
    return await promise;
  } finally {
    if (inflight?.promise === promise) inflight = null;
  }
}

export async function loadAvatars(owner: string): Promise<Record<string, string>> {
  ensureOwner(owner);
  if (avatars && avatars.owner === owner) return avatars.map;
  const gen = generation;
  const { db } = await getFirebase();
  const snap = await getDoc(doc(db, 'socialGraph', owner, 'meta', 'avatars'));
  const raw = snap.exists() ? snap.data() : {};
  const map: Record<string, string> = {};
  Object.keys(raw || {}).forEach((uid) => {
    const v = (raw as Record<string, unknown>)[uid];
    // 只收 https（和 FollowNoticeList 一致；Opus 審查 P2-3 取代原本也收 http）。
    if (typeof v === 'string' && /^https:\/\//i.test(v)) map[uid] = v;
  });
  if (gen === generation) avatars = { owner, map };
  return map;
}

export function relationOf(view: GraphView | null, peer: string, now = Date.now()): Relation {
  const e = view?.entries[peer];
  const out = view?.pendingOut[peer];
  const inn = view?.pendingIn[peer];
  return {
    f: !!e?.f,
    fr: !!e?.fr,
    m: !!e?.m,
    pendingOut: !!out && out.exp >= now,
    pendingIn: !!inn && inn.exp >= now,
    busy: busy.has(peer),
  };
}

export function isFriendsSessionDisabled(): boolean {
  return sessionDisabled;
}

/** 依關係排序找人：好友 0、關注 1、其他 2（plan-v2 §11）。沒有快取時一律 2（照原排序）。 */
export function friendRank(owner: string | null | undefined, uid: string): number {
  const view = peekGraph(owner);
  const e = view?.entries[uid];
  if (e?.fr) return 0;
  if (e?.f) return 1;
  return 2;
}

interface PeerSnapshot {
  entry: SocialEntry | undefined;
  pendingOut: PendingMark | undefined;
  pendingIn: PendingMark | undefined;
}

function snapshotPeer(view: GraphView, peer: string): PeerSnapshot {
  return {
    entry: view.entries[peer] ? { ...view.entries[peer] } : undefined,
    pendingOut: view.pendingOut[peer],
    pendingIn: view.pendingIn[peer],
  };
}

function restorePeer(view: GraphView, peer: string, snap: PeerSnapshot): GraphView {
  const next: GraphView = {
    ...view,
    entries: { ...view.entries },
    pendingOut: { ...view.pendingOut },
    pendingIn: { ...view.pendingIn },
  };
  if (snap.entry) next.entries[peer] = snap.entry;
  else delete next.entries[peer];
  if (snap.pendingOut) next.pendingOut[peer] = snap.pendingOut;
  else delete next.pendingOut[peer];
  if (snap.pendingIn) next.pendingIn[peer] = snap.pendingIn;
  else delete next.pendingIn[peer];
  return recount(next);
}

function recount(view: GraphView): GraphView {
  let following = 0;
  let friends = 0;
  Object.values(view.entries).forEach((e) => {
    if (e.f) following += 1;
    if (e.fr) friends += 1;
  });
  return { ...view, counts: { following, friends } };
}

/** 依 action 推算樂觀的新狀態（和伺服器規則一致，見 functions/social-graph.js）。 */
export function optimisticPatch(view: GraphView, peer: string, action: SocialAction, now = Date.now()): GraphView {
  const next: GraphView = {
    ...view,
    entries: { ...view.entries },
    pendingOut: { ...view.pendingOut },
    pendingIn: { ...view.pendingIn },
  };
  const cur = next.entries[peer] ? { ...next.entries[peer] } : { f: false, fr: false };
  const dropIfEmpty = () => {
    if (!cur.f && !cur.fr && !next.pendingOut[peer]) delete next.entries[peer];
    else next.entries[peer] = cur;
  };
  switch (action) {
    case 'follow':
      cur.f = true;
      next.entries[peer] = cur;
      break;
    case 'unfollow':
      cur.f = false;
      dropIfEmpty();
      break;
    case 'request':
      cur.f = true;
      if (next.pendingIn[peer] && next.pendingIn[peer].exp >= now) {
        cur.fr = true;
        delete next.pendingIn[peer];
      } else {
        next.pendingOut[peer] = { at: now, exp: now + 14 * 24 * 60 * 60 * 1000 };
      }
      next.entries[peer] = cur;
      break;
    case 'cancel':
      delete next.pendingOut[peer];
      next.entries[peer] = cur;
      break;
    case 'accept':
      cur.f = true;
      cur.fr = true;
      delete next.pendingIn[peer];
      next.entries[peer] = cur;
      break;
    case 'reject':
      delete next.pendingIn[peer];
      break;
    case 'unfriend':
      cur.fr = false;
      cur.f = false;
      dropIfEmpty();
      break;
    default:
      break;
  }
  return recount(next);
}

/** 伺服器權威狀態覆寫這位對方。 */
export function applyServerResult(view: GraphView, peer: string, res: SocialResult, now = Date.now()): GraphView {
  const next: GraphView = {
    ...view,
    entries: { ...view.entries },
    pendingOut: { ...view.pendingOut },
    pendingIn: { ...view.pendingIn },
    counts: { ...res.counts },
  };
  if (res.entry) next.entries[peer] = { ...res.entry };
  else delete next.entries[peer];
  if (res.pendingOut) next.pendingOut[peer] = next.pendingOut[peer] ?? { at: now, exp: now + 14 * 24 * 60 * 60 * 1000 };
  else delete next.pendingOut[peer];
  if (res.pendingIn) next.pendingIn[peer] = next.pendingIn[peer] ?? { at: now, exp: now + 14 * 24 * 60 * 60 * 1000 };
  else delete next.pendingIn[peer];
  return next;
}

export interface RunOptions {
  /** 只給 setPrefs */
  prefs?: { openNotify?: boolean; mute?: boolean };
}

/**
 * 樂觀執行一個好友／關注動作。成功回伺服器結果；失敗丟 SocialCallError（呼叫端依 code 顯示文案），
 * 鎖住時丟 BUSY（呼叫端忽略即可）。
 */
export async function runSocialAction(
  owner: string,
  peer: string,
  action: SocialAction,
  options: RunOptions = {},
): Promise<SocialResult> {
  if (sessionDisabled) throw new SocialCallError('SOCIAL_DISABLED');
  if (busy.has(peer)) throw new SocialBusyError();
  busy.add(peer);
  const token = ++tokenSeq;
  latestToken.set(peer, token);
  const gen = generation;
  let base = peekGraph(owner);
  if (!base) {
    // graph 讀不到（Rules、離線）時不寫入空名單，直接失敗（Opus 審查 P2-2，取代原本以空 graph 繼續、整個工作階段沿用）。
    try {
      base = await loadGraph(owner);
    } catch {
      base = null;
    }
    // 讀取期間換了帳號：不得把舊帳號的資料寫回（P3-8）。
    if (!base || gen !== generation) {
      busy.delete(peer);
      emit();
      throw new SocialCallError('INTERNAL');
    }
  }
  const before = snapshotPeer(base, peer);
  if (action !== 'setPrefs') graph = optimisticPatch(base, peer, action);
  emit();
  try {
    const res = await callSocialAction({ action, peerUid: peer, ...(options.prefs ? { prefs: options.prefs } : {}) });
    if (graph && graph.owner === owner && latestToken.get(peer) === token) {
      graph = applyServerResult(graph, peer, res);
      if (action === 'setPrefs' && options.prefs?.openNotify !== undefined) {
        graph = { ...graph, prefs: { ...graph.prefs, openNotify: options.prefs.openNotify } };
      }
    }
    return res;
  } catch (err) {
    const e = err instanceof SocialCallError ? err : new SocialCallError('INTERNAL');
    if (e.code === 'SOCIAL_DISABLED') sessionDisabled = true;
    if (graph && graph.owner === owner && latestToken.get(peer) === token) {
      if (e.code === 'TIMEOUT' || e.code === 'NOT_PENDING' || e.code === 'EXPIRED') {
        // 逾時：以重讀 graph 結算，避免卡在假狀態。申請已處理／已過期：本機的 pendingIn 已不準，也以重讀為準（P3-7，取代回滾成舊 pendingIn）。
        let settled: GraphView | null = null;
        try {
          settled = await loadGraph(owner, { force: true });
        } catch {
          if (graph && graph.owner === owner) graph = restorePeer(graph, peer, before);
        }
        // 逾時但重讀後動作其實已生效：不再提示失敗（P3-6）。
        if (e.code === 'TIMEOUT' && settled && gen === generation && actionTookEffect(settled, peer, action)) {
          return resultFromView(settled, peer);
        }
      } else {
        graph = restorePeer(graph, peer, before);
      }
    }
    throw e;
  } finally {
    busy.delete(peer);
    emit();
  }
}

/** 逾時後重讀的 graph 是否已呈現這個動作的結果。 */
export function actionTookEffect(view: GraphView, peer: string, action: SocialAction, now = Date.now()): boolean {
  const r = relationOf(view, peer, now);
  switch (action) {
    case 'follow':
      return r.f;
    case 'unfollow':
      return !r.f;
    case 'request':
      return r.pendingOut || r.fr;
    case 'cancel':
      return !r.pendingOut;
    case 'accept':
      return r.fr;
    case 'reject':
      return !r.pendingIn;
    case 'unfriend':
      return !r.fr;
    default:
      return false;
  }
}

function resultFromView(view: GraphView, peer: string, now = Date.now()): SocialResult {
  const e = view.entries[peer];
  const out = view.pendingOut[peer];
  const inn = view.pendingIn[peer];
  return {
    ok: true,
    entry: e ? { ...e } : null,
    pendingOut: !!out && out.exp >= now,
    pendingIn: !!inn && inn.exp >= now,
    counts: { ...view.counts },
  };
}

/** setPrefs 的總開關（不需 peer）。連按時第二次丟 SocialBusyError（P3-9，避免回滾順序錯）。 */
export async function setOpenNotify(owner: string, openNotify: boolean): Promise<void> {
  if (sessionDisabled) throw new SocialCallError('SOCIAL_DISABLED');
  if (prefsBusy) throw new SocialBusyError();
  prefsBusy = true;
  try {
    await setOpenNotifyLocked(owner, openNotify);
  } finally {
    prefsBusy = false;
  }
}

async function setOpenNotifyLocked(owner: string, openNotify: boolean): Promise<void> {
  const prev = peekGraph(owner)?.prefs.openNotify;
  if (graph && graph.owner === owner) graph = { ...graph, prefs: { ...graph.prefs, openNotify } };
  emit();
  try {
    await callSocialAction({ action: 'setPrefs', prefs: { openNotify } });
  } catch (err) {
    const e = err instanceof SocialCallError ? err : new SocialCallError('INTERNAL');
    if (e.code === 'SOCIAL_DISABLED') sessionDisabled = true;
    if (graph && graph.owner === owner) {
      graph = { ...graph, prefs: prev === undefined ? {} : { ...graph.prefs, openNotify: prev } };
    }
    emit();
    throw e;
  }
}

export class SocialBusyError extends Error {
  constructor() {
    super('BUSY');
    this.name = 'SocialBusyError';
  }
}

// 找人好友優先：登錄排序函式（只看目前登入者的 graph；換帳號清空後自然回 2）。
setFriendRankProvider((uid) => (graph ? friendRank(graph.owner, uid) : 2));

// 換帳號／登出：整份清空（同 user-directory 的 owner 世代做法）。
on('auth:changed', ({ uid }) => {
  if (!graph && !avatars && !inflight) return;
  if (uid && graph?.owner === uid) return;
  resetFriendsCache();
});

/** 測試用 */
export function _resetFriendsCacheForTest(): void {
  resetFriendsCache();
  tokenSeq = 0;
  listeners.clear();
}
