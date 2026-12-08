import { collection, getDocs } from 'firebase/firestore';

import { getFirebase } from '@/data/firebase';
import type { CustomRoleInput } from '@/ui/drawer-menu';

import { loadUserStats, type UserStatsSnapshot } from './activity-records';
import {
  loadUserAttendanceSummary,
  normalizeUserAttendanceSummary,
  USER_ATTENDANCE_STATS_COLLECTION,
  type UserAttendanceSummary,
} from './attendance-summary';

/**
 * 11-06 他人公開個人頁（名片型）：同一工作階段內，同一 uid 幾分鐘內不重讀。
 * - 三格統計（userAttendanceStats 1 次讀取）開頁自動讀；活動明細（loadUserStats）點開才讀。
 * - 只存記憶體（不進 localStorage）；重新整理鈕用 force 強制重讀。
 * - 讀取失敗不寫快取，下次照常重讀。
 */
export const PUBLIC_PROFILE_CACHE_TTL_MS = 5 * 60 * 1000;

interface Entry<T> {
  value: T;
  at: number;
}

const summaryCache = new Map<string, Entry<UserAttendanceSummary>>();
const statsCache = new Map<string, Entry<UserStatsSnapshot>>();

function fresh<T>(map: Map<string, Entry<T>>, uid: string): T | null {
  const hit = map.get(uid);
  if (!hit) return null;
  if (Date.now() - hit.at >= PUBLIC_PROFILE_CACHE_TTL_MS) {
    map.delete(uid);
    return null;
  }
  return hit.value;
}

/** 快取中的三格統計（同步讀，給第一次 render 用；過期回 null）。 */
export function peekPublicSummary(uid: string): UserAttendanceSummary | null {
  return fresh(summaryCache, uid);
}

/** 快取中的活動明細（同步讀；過期回 null）。 */
export function peekPublicStats(uid: string): UserStatsSnapshot | null {
  return fresh(statsCache, uid);
}

export async function getPublicSummary(
  uid: string,
  options: { force?: boolean } = {},
): Promise<UserAttendanceSummary | null> {
  if (!options.force) {
    const hit = fresh(summaryCache, uid);
    if (hit) return hit;
  }
  const value = await loadUserAttendanceSummary(uid, options.force ? { fresh: true } : {});
  if (value) summaryCache.set(uid, { value, at: Date.now() });
  return value;
}

export async function getPublicStats(
  uid: string,
  options: { force?: boolean } = {},
): Promise<UserStatsSnapshot> {
  if (!options.force) {
    const hit = fresh(statsCache, uid);
    if (hit) return hit;
  }
  const value = await loadUserStats(uid);
  statsCache.set(uid, { value, at: Date.now() });
  return value;
}

const PRIME_CHUNK = 30;
const primeInflight = new Map<string, Promise<void>>();

/**
 * 好友名單一次讀多人的三格統計（2026-12-08 plan-v2 §10.2）：和名片共用同一份 summaryCache，同一人不讀兩次。
 * - 只讀快取裡沒有（或過期）的人；每 30 人一次 `documentId() in` 查詢，各組平行；讀取中的 uid 共用同一個請求。
 * - 沒有文件的人也記成 exists:false（畫面顯示 --），5 分鐘內不重讀。
 * - 任一組失敗：該組不寫快取（下次重讀），整體 reject，呼叫端照先例把那些列顯示 --。
 */
export async function primePublicSummaries(uids: readonly string[]): Promise<void> {
  const want = [...new Set(uids)].filter((uid) => uid && !fresh(summaryCache, uid));
  const waits: Promise<void>[] = [];
  const todo: string[] = [];
  want.forEach((uid) => {
    const p = primeInflight.get(uid);
    if (p) waits.push(p);
    else todo.push(uid);
  });
  if (todo.length > 0) {
    const firestore = import('firebase/firestore');
    for (let i = 0; i < todo.length; i += PRIME_CHUNK) {
      const batch = todo.slice(i, i + PRIME_CHUNK);
      const job = (async () => {
        const [{ collection: col, documentId, getDocs: get, query, where }, { db }] = await Promise.all([
          firestore,
          getFirebase(),
        ]);
        const snap = await get(query(col(db, USER_ATTENDANCE_STATS_COLLECTION), where(documentId(), 'in', batch)));
        const found = new Map<string, Record<string, unknown>>();
        snap.docs.forEach((d) => found.set(d.id, (d.data() as Record<string, unknown> | undefined) ?? {}));
        const at = Date.now();
        batch.forEach((uid) => {
          const data = found.get(uid);
          summaryCache.set(uid, { value: normalizeUserAttendanceSummary(uid, data ?? null, Boolean(data)), at });
        });
      })();
      batch.forEach((uid) => primeInflight.set(uid, job));
      void job.finally(() => batch.forEach((uid) => {
        if (primeInflight.get(uid) === job) primeInflight.delete(uid);
      })).catch(() => undefined);
      waits.push(job);
    }
  }
  await Promise.all(waits);
}

// 自訂角色（照 A `ROLES` Proxy → getRuntimeRoleInfo）：只有對方角色不是內建角色時才讀，整個工作階段讀一次。
let customRolesPromise: Promise<CustomRoleInput[]> | null = null;

export function loadCustomRolesCached(): Promise<CustomRoleInput[]> {
  if (customRolesPromise) return customRolesPromise;
  const request = (async (): Promise<CustomRoleInput[]> => {
    const { db } = await getFirebase();
    const snap = await getDocs(collection(db, 'customRoles'));
    const roles: CustomRoleInput[] = [];
    for (const docSnap of snap.docs) {
      const data = (docSnap.data() as Record<string, unknown> | undefined) ?? {};
      const rawKey = data['key'] ?? data['roleKey'] ?? docSnap.id;
      const key = typeof rawKey === 'string' ? rawKey.trim() : '';
      if (!key) continue;
      roles.push({
        key,
        label: typeof data['label'] === 'string' ? data['label'] : undefined,
        color: typeof data['color'] === 'string' ? data['color'] : undefined,
        afterRole: typeof data['afterRole'] === 'string' ? data['afterRole'] : undefined,
      });
    }
    return roles;
  })().catch((err: unknown) => {
    // 失敗不留快取，下次再試；這次退回內建角色顯示。
    customRolesPromise = null;
    // eslint-disable-next-line no-console
    console.warn('[public-profile] customRoles load failed', err);
    return [];
  });
  customRolesPromise = request;
  return request;
}

/** 測試用。 */
export function _resetPublicProfileCacheForTest(): void {
  summaryCache.clear();
  statsCache.clear();
  primeInflight.clear();
  customRolesPromise = null;
}
