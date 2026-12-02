import { on } from '@/core/events';

import type { UserAttendanceSummary } from './attendance-summary';
import type { UserProfile } from './profile-model';
import type { RelatedActivities } from './related-activities';

/**
 * 「我的」頁同一次使用內的記憶體快取（2026-12-03，站長：每次點「我的」都轉圈）。
 * - 只存一位擁有者（本人 uid）的伺服器結果；uid 不同一律當作沒有。只在記憶體，整頁重載即消失。
 * - 再進「我的」先畫記憶體值，個人資料與相關活動仍每次背景讀伺服器（頁外寫入多，跳過會顯示舊值）；
 *   出席統計 60 秒內沿用（同活動紀錄卡 SUMMARY_REUSE_MS）。
 * - 登出／換帳號（auth:changed 的 uid 不是擁有者）整個清掉。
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

on('auth:changed', ({ uid }) => {
  if (uid !== owner) clearOwnProfileMemory();
});

export function peekOwn<K extends keyof Slots>(uid: string, key: K): Slots[K] | undefined {
  return uid && uid === owner ? slots[key] : undefined;
}

export function rememberOwn<K extends keyof Slots>(
  uid: string,
  key: K,
  value: NonNullable<Slots[K]>['value'],
): void {
  if (!uid) return;
  if (uid !== owner) {
    clearOwnProfileMemory();
    owner = uid;
  }
  slots[key] = { value, at: Date.now() } as Slots[K];
}
