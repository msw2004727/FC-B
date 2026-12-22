// 教學俱樂部頁首的課程數（站長 12-22）：與課程頁籤的訪客口徑相同（未停用、未結束、公開顯示），所有人看到同一個數字。
// 只有教學俱樂部才呼叫；讀該隊全部 coursePlans（一份課程一次讀取），成功後記憶體沿用 60 秒。失敗往外拋，畫面顯示「—」。
import type { TeamDoc } from './types';

export const COURSE_COUNT_TTL_MS = 60_000;

const cache = new Map<string, { at: number; count: number }>();
const inflight = new Map<string, Promise<number>>();

export function loadPublicCourseCount(team: TeamDoc, now: number = Date.now()): Promise<number> {
  const key = String(team._docId || team.id || '').trim();
  if (!key) return Promise.reject(new Error('team id missing'));
  const hit = cache.get(key);
  if (hit && now - hit.at < COURSE_COUNT_TTL_MS) return Promise.resolve(hit.count);
  const pending = inflight.get(key);
  if (pending) return pending;
  const task = (async () => {
    try {
      const [{ courseRepo, toCourseTeam }, { visiblePlans }] = await Promise.all([
        import('@/features/education/data/course-repo'),
        import('@/features/education/data/course-model'),
      ]);
      const count = visiblePlans(await courseRepo.listPlans(toCourseTeam(team)), false, now).length;
      cache.set(key, { at: now, count });
      return count;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, task);
  return task;
}

/** 測試用。 */
export function _resetCourseCountForTest(): void {
  cache.clear();
  inflight.clear();
}
