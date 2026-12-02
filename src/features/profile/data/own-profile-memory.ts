import { on } from '@/core/events';

import type { UserAttendanceSummary } from './attendance-summary';
import type { UserProfile } from './profile-model';
import type { RelatedActivities } from './related-activities';

/**
 * 「我的」頁同一次使用內的記憶體快取（2026-12-03，站長：每次點「我的」都轉圈）。
 * - 只存一位擁有者（本人 uid）的伺服器結果；uid 不同一律當作沒有。只在記憶體，整頁重載即消失。
 * - 再進「我的」先畫記憶體值，個人資料與相關活動仍每次背景讀伺服器（頁外寫入多，跳過會顯示舊值）；
 *   出席統計 60 秒內沿用（同活動紀錄卡 SUMMARY_REUSE_MS）。
 * - 擁有者只由「目前登入的 uid」決定：auth:changed 換人（含登出＝null）時清空並換擁有者；頁面確認目前 uid 時呼叫 claimOwn。
 *   rememberOwn 只寫擁有者本人的值，其他 uid（舊帳號晚到的請求、登出後才回來的請求）一律丟棄，不改擁有者（Flash 外審 P1）。
 */
export const OWN_SUMMARY_TTL_MS = 60_000;

interface Slots {
  profile?: { value: UserProfile; at: number };
  related?: { value: RelatedActivities; at: number };
  summary?: { value: UserAttendanceSummary; at: number };
}

let owner: string | null = null;
let slots: Slots = {};

export function clearOwnProfileMemory(): void {
  owner = null;
  slots = {};
}

/** 頁面確認目前登入者是 uid 時呼叫：換人就清空並改擁有者，同一人不動。 */
export function claimOwn(uid: string): void {
  if (uid === owner) return;
  clearOwnProfileMemory();
  owner = uid || null;
}

// 未登入→未登入（null === null）不必清。
on('auth:changed', ({ uid }) => claimOwn(uid ?? ''));

export function peekOwn<K extends keyof Slots>(uid: string, key: K): Slots[K] | undefined {
  return uid && uid === owner ? slots[key] : undefined;
}

export function rememberOwn<K extends keyof Slots>(
  uid: string,
  key: K,
  value: NonNullable<Slots[K]>['value'],
): void {
  if (!uid || uid !== owner) return;
  slots[key] = { value, at: Date.now() } as Slots[K];
}
