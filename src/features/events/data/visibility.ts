/**
 * 活動可見性純函式。
 *
 * owner：trim，排除空值與 unknown。
 * delegate：trim，僅排除空值。
 * 黑名單與報名歷史：UID 精確比對，不 trim。
 *
 * event.edit_all 僅用於俱樂部範圍判斷，不能繞過黑名單。
 * 私密列表的 roleLevel 由 getPrivateListRoleLevel 提供。
 */

import type { EventDoc, RegistrationDoc, ViewerContext } from './types';

export const ADMIN_ROLE_LEVEL = 4;

/** 已有人數上限（與 adjustEventCapacity 相同）。 */
export const PRESET_COUNT_LIMIT = 999;

/**
 * 已有人數（站長 12-30）：團主在平台外已約好的人數，只存在 events.presetCount，只用於顯示。
 * events.max 仍是平台可開放名額（總人數 − 已有人數）；報名、候補、額滿、團隊預留、統計都不看這個欄位。
 * 所有讀取端都用這個函式：不是 0～999 的整數就當 0，畫面與沒有這個功能時相同。
 * 放在這個檔而不另開：分享、行事曆、表單都要用，另開小檔會讓首頁載入清單變大。
 */
export function presetCountOf(event: object): number {
  const raw = (event as { presetCount?: unknown }).presetCount;
  return typeof raw === 'number' && Number.isInteger(raw) && raw > 0 && raw <= PRESET_COUNT_LIMIT ? raw : 0;
}

export function getEventLimitedTeamIds(e: EventDoc | null | undefined): string[] {
  if (!e) return [];
  const ids: string[] = [];
  const seen = new Set<string>();
  const push = (raw: unknown): void => {
    const value = String(raw ?? '').trim();
    if (!value || seen.has(value)) return;
    seen.add(value);
    ids.push(value);
  };
  if (Array.isArray(e.creatorTeamIds)) e.creatorTeamIds.forEach(push);
  push(e.creatorTeamId);
  return ids;
}

export function isEventOwner(
  e: EventDoc | null | undefined,
  uid: string | null | undefined,
): boolean {
  if (!e) return false;
  const myUid = String(uid || 'unknown').trim();
  if (!myUid || myUid === 'unknown') return false;
  return [e.creatorUid, e.ownerUid, e.captainUid]
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .includes(myUid);
}

export function isEventDelegate(
  e: EventDoc | null | undefined,
  uid: string | null | undefined,
): boolean {
  if (!e) return false;
  const myUid = String(uid || 'unknown').trim();
  if (!myUid || !Array.isArray(e.delegateUids)) return false;
  return e.delegateUids.some((value) => String(value || '').trim() === myUid);
}

export function canViewEventByTeamScope(
  e: EventDoc | null | undefined,
  viewer: ViewerContext,
): boolean {
  if (!e) return false;
  if (!e.teamOnly) return true;
  if (isEventOwner(e, viewer.uid)) return true;
  if (viewer.hasPermission('event.edit_all')) return true;
  if (getEventLimitedTeamIds(e).some((id) => viewer.teamIds.has(id))) return true;
  return !!e.isPublic;
}

export function canListPrivateEvent(
  e: EventDoc | null | undefined,
  viewer: ViewerContext,
): boolean {
  if (!e || !e.privateEvent) return true;
  if (viewer.roleLevel >= ADMIN_ROLE_LEVEL) return true;
  return isEventOwner(e, viewer.uid) || isEventDelegate(e, viewer.uid);
}

/**
 * B 使用 canonical userId，另認 legacy uid（同 A ApiService._isRegistrationOwnedByUser）。
 * oracle adapter 將 A stub 的 uid 映射為 userId，保留 UID 原值。
 * 不限制 status：cancelled、removed 也屬於歷史報名。
 * A 另認 courseOwnerUids（教育課程家長報名）；新站不做教育課程，不補。
 */
export function userHasRegistrationForEvent(
  eventId: string | null | undefined,
  uid: string | null | undefined,
  registrationsOfViewer: readonly RegistrationDoc[] | null | undefined,
): boolean {
  if (!eventId || !uid) return false;
  const registrations = Array.isArray(registrationsOfViewer)
    ? registrationsOfViewer
    : [];
  return registrations.some(
    (registration) => registration != null
      && registration.eventId === eventId
      && (registration.userId === uid || registration.uid === uid),
  );
}

/** 黑名單四態；角色與其他權限均不構成豁免。 */
export function isEventVisibleToUser(
  e: EventDoc | null | undefined,
  viewer: ViewerContext,
  registrationsOfViewer: readonly RegistrationDoc[] | null | undefined,
): boolean {
  if (!e) return false;
  const uid = viewer.uid;
  if (!uid) return true;
  const blocked = Array.isArray(e.blockedUids) ? e.blockedUids : [];
  if (!blocked.includes(uid)) return true;
  return userHasRegistrationForEvent(e.id, uid, registrationsOfViewer);
}

/** 僅過濾黑名單；訪客仍回傳淺拷貝。 */
export function filterVisibleEventsByBlocklist(
  events: readonly EventDoc[] | null | undefined,
  viewer: ViewerContext,
  registrationsOfViewer: readonly RegistrationDoc[] | null | undefined,
): EventDoc[] {
  if (!Array.isArray(events)) return [];
  if (!viewer.uid) return events.slice();
  return events.filter((event) => (
    isEventVisibleToUser(event, viewer, registrationsOfViewer)
  ));
}

/** 每個事件均須通過俱樂部範圍、私密列表與黑名單檢查。 */
export function getVisibleEvents(
  events: readonly EventDoc[] | null | undefined,
  viewer: ViewerContext,
  registrationsOfViewer: readonly RegistrationDoc[] | null | undefined,
): EventDoc[] {
  if (!Array.isArray(events)) return [];
  return events.filter((event) => (
    canViewEventByTeamScope(event, viewer)
    && canListPrivateEvent(event, viewer)
    && isEventVisibleToUser(event, viewer, registrationsOfViewer)
  ));
}
