/**
 * 新建活動的自動帶入（站長 12-30）：活動名稱、結束時間、活動地區。
 * 都是純函式；`state.auto` 記住哪幾欄還是自動值，使用者（或範本）給過值就不再覆蓋。編輯舊活動 `auto` 是 null，完全不動。
 */
import { parseTaipei, taipeiParts } from '@/core/taipei-time';
import { getSportLabelByKey, getSportKeySafe } from './sports';
import { EVENT_TITLE_LIMIT, type EventFormState } from './event-form-model';
import { detectRegion } from './event-region-detect';
import { TW_DISTRICTS } from './tw-districts';

const DURATION_MIN = 120;
const LAST_MINUTE = 23 * 60 + 59;

/** 開始時間＋2 小時；系統不支援跨日，超過當天填 23:59。開始時間不完整回空字串。 */
export function autoEndTime(startTime: string): string {
  const match = /^(\d{2}):(\d{2})$/.exec(startTime.trim());
  if (!match) return '';
  const end = Math.min(Number(match[1]) * 60 + Number(match[2]) + DURATION_MIN, LAST_MINUTE);
  return `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
}

/** 日期（台北）→「週六」；日期不合法回空字串。 */
export function weekdayLabel(dateVal: string): string {
  const ms = dateVal.trim() ? parseTaipei(`${dateVal.trim()}T12:00`) : null;
  return ms === null ? '' : `週${'日一二三四五六'[taipeiParts(ms).weekday] ?? ''}`;
}

const CITY_AREA = new RegExp(
  `^(?:台灣省?)?(?:${TW_DISTRICTS.map(([city]) => city.replace(/台/g, '[台臺]')).join('|')}|[台臺]北縣|桃園縣|[台臺]中縣|[台臺]南縣|高雄縣)(?!立|政|場|區|中心|民[^族生權])`,
);
/** 縣市後面接這些就只剩通稱（台中市體育館、高雄市運動公園）：放得下時保留縣市。 */
const GENERIC_PLACE = /^(?:議會|綜合|體育|運動|國民|青少年|公園|河濱|廣場|田徑|游泳|活動中心|社區|操場|室內|國際|第[一二三四五]|.球|球|\d|[A-Za-z]場|[東西南北中]區$|[(（]|.$)/;
const DISTRICT = new RegExp(`^(?:${[...new Set(TW_DISTRICTS.flatMap(([, list]) => list))].map((name) => name.replace(/台/g, '[台臺]')).join('|')})`);
const HOUSE_NO = /(?:\d+巷)?(?:\d+弄)?\d+(?:[-之]\d+)?號(?:之\d+)?(?:[bB]?\d+樓|[bB]\d+)?(?:之\d+)?/g;
const ROAD = /[\u4e00-\u9fff]{1,5}?(?:路|街|大道)(?:[一二三四五六七八九十\d]+段)?(?=\d)/;
const PLACE_END = /運動中心|活動中心|體育場|體育館|運動場|運動公園|公園|球場|球館|足球場|籃球場|羽球館|國小|國中|高級中學|高中|大學|校區|學校|廣場|中心|[^公]館|場|園/g;

/** 名稱裡的地點（貼進來的網址不算）：先去掉開頭的縣市（站長 12-30，列表才不會截短）；放得下就用；太長依序去掉括號、縣市行政區、門牌，再取前面完整的詞。都放不下回空字串，不硬切。 */
export function shortenLocation(location: string, max: number): string {
  const base = location.replace(/https?:\/\/\S*/gi, ' ').trim().replace(/\s+/g, ' ');
  const local = base.replace(CITY_AREA, '').replace(/^[\s，、,－-]+/, '').trim();
  if (local && local.length <= max && !GENERIC_PLACE.test(local)) return local;
  if (base.length <= max) return base;

  let text = base.replace(/[(（][^)）]*[)）]?/g, ' ').replace(/^\d{3,6}\s*/, '').trim();
  const fits = (): boolean => text.length > 0 && text.length <= max;
  if (fits()) return text;

  for (const pattern of [CITY_AREA, DISTRICT]) {
    const rest = text.replace(pattern, '').trim();
    if (rest) text = rest;
    if (fits()) return text;
  }

  // 門牌：地址後面（或前面）有場地名稱就只留名稱，整串都是地址就留到路名。
  const withoutNo = text.replace(HOUSE_NO, ' ').replace(/\s+/g, ' ').trim();
  if (withoutNo !== text) {
    const place = text.replace(ROAD, '').replace(HOUSE_NO, ' ').replace(/\s+/g, ' ').trim();
    text = place || withoutNo || text;
    if (fits()) return text;
  }

  // 有分隔就取前面幾段；沒有分隔就取到最後一個放得下的場地詞尾。
  let joined = '';
  for (const part of text.match(/[^\s,，、/]+[\s,，、/]*/g) ?? []) {
    if ((joined + part).trim().replace(/[,，、/]$/, '').length > max) break;
    joined += part;
  }
  joined = joined.trim().replace(/[,，、/]$/, '').trim();
  if (joined) return joined;
  let end = 0;
  for (const match of text.matchAll(PLACE_END)) {
    const stop = match.index + match[0].length;
    if (match.index > 0 && stop <= max) end = stop;
  }
  return text.slice(0, end);
}

/** 星期＋地點＋運動（例「週六 大安運動中心 足球」）；缺的略過，不超過名稱上限。 */
export function buildAutoTitle(input: { dateVal: string; location: string; sportTag: string }): string {
  const weekday = weekdayLabel(input.dateVal);
  const sportKey = getSportKeySafe(input.sportTag);
  const sport = sportKey ? getSportLabelByKey(sportKey).replace(/\(.*\)/, '') : '';
  const fixed = [weekday, sport].filter(Boolean);
  const room = EVENT_TITLE_LIMIT - fixed.join(' ').length - (fixed.length ? 1 : 0);
  return [weekday, shortenLocation(input.location, room), sport].filter(Boolean).join(' ');
}

/**
 * 表單改值的唯一入口：合併 patch、更新哪幾欄算手動、重算仍是自動的欄位。
 * 使用者把名稱或結束時間清空：欄位先留空（不會邊刪邊長回來），恢復自動，離開欄位或改別欄時補上。
 */
export function applyFormPatch(state: EventFormState, patch: Partial<EventFormState>): EventFormState {
  const next: EventFormState = { ...state, ...patch };
  if (!state.auto) return next;
  const auto = { ...state.auto };
  if (patch.title !== undefined) auto.title = patch.title.trim() === '';
  if (patch.endTime !== undefined) auto.endTime = patch.endTime === '';
  if (patch.region || patch.cities?.length) auto.region = false;
  next.auto = auto;

  if (auto.endTime && patch.endTime === undefined) next.endTime = autoEndTime(next.startTime);
  if (auto.region && (patch.location !== undefined || patch.region !== undefined)) {
    const found = detectRegion(next.location);
    next.region = found?.region ?? '';
    next.cities = found?.cities ?? [];
  }
  if (auto.title && patch.title === undefined) next.title = buildAutoTitle(next);
  return next;
}

/** 新建表單的起始值：在預設值上疊入口帶來的值，並先算一次自動名稱。 */
export function startCreateForm(base: EventFormState, initial: Partial<EventFormState>): EventFormState {
  return applyFormPatch({ ...base, ...initial }, {});
}
