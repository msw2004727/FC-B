/**
 * 「沿用上次」（站長 12-30）：上次成功開團的地點、地區、時間、名額、費用、運動，只存本機。
 * 鍵放在 toosterx:auth 前綴下（同 reviewer-mode.ts）：登出、換帳號時隨帳號資料一併清掉；鍵與內容都帶 uid，讀的時候再核一次。
 */
import { applyFormPatch, autoEndTime } from './event-form-autofill';
import { REGION_MAP, type EventFormState } from './event-form-model';
import { detectRegion } from './event-region-detect';
import { getSportKeySafe } from './sports';

const PREFIX = 'toosterx:auth:last-event:';
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export interface LastEventForm {
  location: string;
  region: string;
  cities: string[];
  startTime: string;
  endTime: string;
  max: string;
  feeEnabled: boolean;
  fee: string;
  sportTag: string;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export function writeLastEventForm(uid: string, state: EventFormState): void {
  if (!uid) return;
  const { location, region, cities, startTime, endTime, max, feeEnabled, fee, sportTag } = state;
  try {
    localStorage.setItem(PREFIX + uid, JSON.stringify({ uid, location, region, cities, startTime, endTime, max, feeEnabled, fee, sportTag }));
  } catch {
    // 無痕或滿了：下次不顯示按鈕而已。
  }
}

/** 沒有紀錄、不是這個帳號的、或內容不完整都回 null（按鈕不顯示）。 */
export function readLastEventForm(uid: string): LastEventForm | null {
  if (!uid) return null;
  try {
    const raw = JSON.parse(localStorage.getItem(PREFIX + uid) ?? 'null') as Record<string, unknown> | null;
    if (!raw || raw.uid !== uid) return null;
    const location = text(raw.location).trim();
    const startTime = text(raw.startTime);
    const endTime = text(raw.endTime);
    if (!location || !TIME.test(startTime) || !TIME.test(endTime)) return null;
    const region = text(raw.region);
    const allowed = REGION_MAP[region];
    const max = text(raw.max);
    return {
      location,
      region: allowed ? region : '',
      cities: allowed && Array.isArray(raw.cities) ? allowed.filter((city) => (raw.cities as unknown[]).includes(city)) : [],
      startTime,
      endTime,
      max: /^\d+$/.test(max) ? max : '',
      feeEnabled: raw.feeEnabled === true,
      fee: text(raw.fee),
      sportTag: getSportKeySafe(text(raw.sportTag)),
    };
  } catch {
    return null;
  }
}

/**
 * 帶進表單：不含日期、名稱、私密；沒有加值權限不帶費用；俱樂部入口指定的運動不換掉（keepSport）。
 * 帶入後視為使用者自己填的（同範本）；
 * 地區若跟依地點判斷的相同、結束時間若剛好是開始＋2 小時，就維持自動，之後改地點或開始時間仍會跟著換。
 */
export function applyLastEvent(
  state: EventFormState,
  last: LastEventForm,
  options: { canUseAddons: boolean; keepSport: boolean },
): EventFormState {
  const next = applyFormPatch(state, {
    location: last.location,
    startTime: last.startTime,
    endTime: last.endTime,
    ...(last.region ? { region: last.region, cities: last.cities } : {}),
    // 已有人數每場不同，不沿用，套用時回到 0。
    ...(last.max ? { max: last.max } : {}),
    presetCount: '0',
    ...(last.sportTag && !options.keepSport ? { sportTag: last.sportTag } : {}),
    ...(options.canUseAddons ? { feeEnabled: last.feeEnabled, fee: last.fee } : {}),
  });
  if (next.auto && last.endTime === autoEndTime(last.startTime)) next.auto = { ...next.auto, endTime: true };
  const found = detectRegion(last.location);
  if (next.auto && found && found.region === last.region && found.cities.join() === last.cities.join()) {
    next.auto = { ...next.auto, region: true };
  }
  return next;
}
