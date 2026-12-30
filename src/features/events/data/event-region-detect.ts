/**
 * 活動地點 → 活動地區（站長 12-30）。純前端比對文字，不呼叫任何外部服務；判斷不出一律回 null，由使用者自己選。
 * 證據由強到弱：縣市全名 → 鄉鎮市區全名（全台唯一）→ 縣市簡稱 → 沒寫「區／鎮／鄉」的唯一地名。
 */
import { REGION_MAP } from './event-form-model';
import { TW_DISTRICTS } from './tw-districts';

export interface DetectedRegion {
  region: string;
  cities: string[];
}

/** 升格前的舊縣名。 */
const OLD_CITY_NAMES: Readonly<Record<string, string>> = {
  台北縣: '新北市', 桃園縣: '桃園市', 台中縣: '台中市', 台南縣: '台南市', 高雄縣: '高雄市',
};

/** 少了「區／鎮／鄉」就太常見（校名、路名、別縣市的地名）的地名：只認寫了全名的。 */
const TOO_COMMON = new Set((
  '太平 和平 新社 清水 和美 西湖 大湖 公館 泰安 福興 北斗 溪湖 田中 秀水 大城 溪州 埔心 國姓 中寮 水里 水林 文山 樹林 泰山 金山 萬里 石門 安樂 '
  + '龍潭 新屋 觀音 復興 新豐 橫山 寶山 五峰 香山 新埔 三星 冬山 三民 新興 大樹 大社 永安 田寮 桃源 茂林 內門 中西 安南 永康 新化 將軍 北門 東山 '
  + '六甲 仁德 山上 新市 安定 善化 大內 布袋 大林 溪口 新港 水上 梅山 大埔 九如 長治 竹田 新園 高樹 林邊 琉球 春日 獅子 牡丹 新城 吉安 光復 '
  + '瑞穗 成功 關山 大武 東河 延平 金城 金湖 金沙 白沙 莒光 林園 林內 橋頭 花壇 鹽水 泰武 車城 魚池 大村'
).split(' '));

const ALL_CITIES = Object.values(REGION_MAP).flat();
const REGION_OF = new Map(Object.entries(REGION_MAP).flatMap(([region, cities]) => cities.map((city) => [city, region] as const)));

/** 名稱 → 有這個名稱的縣市。 */
function indexNames(nameOf: (district: string) => string | null): Map<string, string[]> {
  const index = new Map<string, string[]>();
  for (const [city, districts] of TW_DISTRICTS) {
    for (const district of districts) {
      const name = nameOf(district);
      if (name) index.set(name, [...(index.get(name) ?? []), city]);
    }
  }
  return index;
}

const FULL = indexNames((district) => district);
const SHORT = indexNames((district) => (district.length > 2 ? district.slice(0, -1) : null));
const CITY_SHORT = new Map<string, string[]>([['馬祖', ['連江縣']]]);
for (const city of ALL_CITIES) {
  const name = city.slice(0, 2);
  CITY_SHORT.set(name, [...(CITY_SHORT.get(name) ?? []), city]);
}

/** 地名前面要是開頭、非中文字或這些詞才算數：「舞台中央」「國泰武道館」「森林園區」只是剛好含有同樣的字。不用 lookbehind（iOS 16.4 以前不支援）。 */
const BEFORE = '(^|[^\\u4e00-\\u9fff]|台灣|國立|市立|縣立|私立|捷運|高鐵|台鐵)';
/** 地名後面接路、街、村、里、溪、湖就是路名或別的地名（基隆路、三重里、杉林溪、後壁湖），不算。 */
const NOT_OTHER = '(?![東西南北中一二三四五六七八九十]?(?:路|街|大道)|村|里|溪|湖)';
/** 只寫校名不猜：各縣市有同名學校（大雅國小、土城高中）。 */
const NOT_SCHOOL = '(?!國小|國中|國民[小中]|高中|高級)';

function has(text: string, name: string, after = ''): boolean {
  if (!text.includes(name)) return false;
  // 基隆河多半在台北市。
  return new RegExp(BEFORE + name + NOT_OTHER + (name === '基隆' ? '(?!河)' : '') + after).test(text);
}

function unique<T>(items: readonly T[]): T[] {
  return [...new Set(items)];
}

/** 全部落在同一個地區才算判斷得出；縣市照 REGION_MAP 順序。 */
function toResult(cities: readonly string[]): DetectedRegion | null {
  const regions = unique(cities.map((city) => REGION_OF.get(city)));
  const region = regions[0];
  if (regions.length !== 1 || !region) return null;
  return { region, cities: (REGION_MAP[region] ?? []).filter((city) => cities.includes(city)) };
}

export function detectRegion(location: string): DetectedRegion | null {
  const text = location.replace(/臺/g, '台').replace(/\s+/g, ' ').trim();
  if (!text) return null;

  // 1. 縣市全名：寫了就以它為準；寫了好幾個只認開頭那個。
  const named = [...ALL_CITIES.map((city) => [city, city] as const), ...Object.entries(OLD_CITY_NAMES)]
    .filter(([name]) => text.includes(name));
  const namedCities = unique(named.map(([, city]) => city));
  if (namedCities.length === 1) return toResult(namedCities);
  if (namedCities.length > 1) {
    const first = named.find(([name]) => text.startsWith(name));
    return first ? toResult([first[1]]) : null;
  }

  // 先把縣市簡稱換成空白：「新竹東區」才不會讀成竹東，「南投信義鄉」的信義鄉也才算開頭。
  const rest = [...CITY_SHORT.keys()].reduce((left, name) => left.replace(new RegExp(BEFORE + name, 'g'), '$1 '), text);
  const districts = [...FULL].filter(([name]) => new RegExp(BEFORE + name).test(rest));
  const uniqueDistrictCities = unique(districts.filter(([, cities]) => cities.length === 1).flatMap(([, cities]) => cities));
  // 2. 縣市簡稱（台北、新竹…）：新竹、嘉義市縣同名，用共用區名縮小（新竹＋東區＝新竹市），縮不了就兩個都帶（地區一樣）。
  let shortCities = unique([...CITY_SHORT].filter(([name]) => has(text, name)).flatMap(([, cities]) => cities));
  for (const [, cities] of districts) {
    const narrowed = shortCities.filter((city) => cities.includes(city));
    if (narrowed.length) shortCities = narrowed;
  }

  // 3. 唯一地名但沒寫「區／鎮／鄉」（板橋、中壢）。
  const bareCities = unique([...SHORT]
    .filter(([name, cities]) => cities.length === 1 && !TOO_COMMON.has(name) && has(rest, name, NOT_SCHOOL))
    .flatMap(([, cities]) => cities));

  if (uniqueDistrictCities.length) return toResult(unique([...shortCities, ...uniqueDistrictCities]));
  if (shortCities.length) {
    // 「台北板橋」同在北部：兩個縣市都帶；不同地區以寫明的縣市為準。
    return toResult(unique([...shortCities, ...bareCities])) ?? toResult(shortCities);
  }
  return toResult(bareCities);
}
