// 運動名稱的畫面字：全站只用 events 字典的 `events.sport.*` 這一份。
// 只換顯示；存進資料庫與篩選用的值一律是 SPORTS 的 key／sportTag，不經過這裡。
import { t } from '@/i18n/i18n';
import { getSportKeySafe, getSportLabelByKey } from './sports';

/** 運動 key（或 'all'）→ 目前介面語言的名稱。不認得的 key 當足球；字典還沒載入就用中文原名（同 getSportLabelByKey）。 */
export function sportText(key: string): string {
  const all = key === 'all';
  const id = `events.sport.${all ? key : getSportKeySafe(key) || 'football'}`;
  const text = t(id);
  if (text !== id) return text;
  return all ? '全部運動' : getSportLabelByKey(key);
}
