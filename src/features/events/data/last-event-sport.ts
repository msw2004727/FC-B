/** 上次成功開團的運動，只存本機、依帳號分開，登出或換帳號時清掉（toosterx:auth 前綴）；分頁停在「全部運動」時拿來預選。 */
import { getSportKeySafe } from './sports';

const PREFIX = 'toosterx:auth:event-sport:';

export function readLastEventSport(uid: string): string {
  if (!uid) return '';
  try {
    return getSportKeySafe(localStorage.getItem(PREFIX + uid));
  } catch {
    return '';
  }
}

export function writeLastEventSport(uid: string, sportTag: string): void {
  if (!uid || !getSportKeySafe(sportTag)) return;
  try {
    localStorage.setItem(PREFIX + uid, sportTag);
  } catch {
    // 無痕或滿了：下次不預選而已。
  }
}

/** 新建時的運動：俱樂部入口帶的 → 目前分頁 → 上次開團的；都沒有就留空讓使用者選。 */
export function initialSportTag(presetTag: string, activeSport: string, uid: string): string {
  return getSportKeySafe(presetTag) || getSportKeySafe(activeSport) || readLastEventSport(uid);
}
