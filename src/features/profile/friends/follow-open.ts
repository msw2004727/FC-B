import type { EventDoc, ViewerContext } from '@/features/events/data/types';
import { getVisibleEvents } from '@/features/events/data/visibility';

import type { GraphView } from './friends-cache';

/**
 * 收件匣「關注的人開團」（Q16 方案二「打開 App 時本機比對」，plan-v2 §9；站長 12-08 預覽 07）。
 * 不寫收件匣文件、不加 Functions／Rules／索引：拿目前已讀到的進行中活動，在本機挑出
 * 「建立者是我關注且沒關掉的人、14 天內建立、我看得到、狀態 open／upcoming／full」。
 * - 只算 creatorUid（站長：委託代建不算）。
 * - 紅點：本機記「上次看過」時間，之後建立的算新的；只在收件匣這一區，不上鈴鐺。
 */

export const FOLLOW_OPEN_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const OPEN_STATUSES = new Set(['open', 'upcoming', 'full']);
const SEEN_KEY_PREFIX = 'fcb:follow-open-seen:v1:';

export interface FollowOpenItem {
  event: EventDoc;
  eventId: string;
  creatorUid: string;
  createdMs: number;
  isNew: boolean;
}

/** createdAt 可能是 Timestamp、{seconds}、毫秒或 ISO 字串；讀不出來回 0（不列入）。 */
export function createdAtMs(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : 0;
  }
  if (value && typeof value === 'object') {
    const v = value as { toMillis?: () => number; seconds?: unknown; _seconds?: unknown };
    if (typeof v.toMillis === 'function') {
      try {
        const ms = v.toMillis();
        return Number.isFinite(ms) ? ms : 0;
      } catch {
        return 0;
      }
    }
    const sec = typeof v.seconds === 'number' ? v.seconds : typeof v._seconds === 'number' ? v._seconds : null;
    if (sec !== null && Number.isFinite(sec)) return sec * 1000;
  }
  return 0;
}

/** 開團通知是否整個關掉（prefs.openNotify === false）。沒設定＝開。 */
export function openNotifyOff(graph: GraphView | null): boolean {
  return graph?.prefs.openNotify === false;
}

/** 會被列入的建立者：我關注（f）、沒有單獨關掉（m）。 */
export function watchedCreators(graph: GraphView | null): Set<string> {
  const out = new Set<string>();
  if (!graph || openNotifyOff(graph)) return out;
  Object.entries(graph.entries).forEach(([uid, e]) => {
    if (e.f && !e.m) out.add(uid);
  });
  return out;
}

export function pickFollowOpen(
  events: readonly EventDoc[],
  graph: GraphView | null,
  viewer: ViewerContext,
  seenMs: number,
  now = Date.now(),
): FollowOpenItem[] {
  const creators = watchedCreators(graph);
  if (creators.size === 0) return [];
  const candidates = events.filter((e) => {
    const creator = typeof e.creatorUid === 'string' ? e.creatorUid : '';
    if (!creator || creator === viewer.uid || !creators.has(creator)) return false;
    if (!OPEN_STATUSES.has(String(e.status ?? ''))) return false;
    const created = createdAtMs(e.createdAt);
    return created > 0 && now - created <= FOLLOW_OPEN_WINDOW_MS && created <= now + 60_000;
  });
  // 私密、俱樂部限定、黑名單：與活動列表同一道檢查（報名紀錄不傳＝黑名單上的活動一律不列，偏保守）。
  return getVisibleEvents(candidates, viewer, [])
    .map((event) => {
      const createdMs = createdAtMs(event.createdAt);
      return {
        event,
        eventId: String(event.id ?? event._docId ?? ''),
        creatorUid: String(event.creatorUid),
        createdMs,
        isNew: createdMs > seenMs,
      };
    })
    .filter((item) => item.eventId)
    .sort((a, b) => b.createdMs - a.createdMs);
}

export function readSeen(owner: string): number {
  try {
    const raw = localStorage.getItem(SEEN_KEY_PREFIX + owner);
    const n = raw ? Number(raw) : 0;
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

export function writeSeen(owner: string, ms: number): void {
  try {
    localStorage.setItem(SEEN_KEY_PREFIX + owner, String(ms));
  } catch {
    // 無痕模式等存不了：下次紅點會再亮，可接受
  }
}
