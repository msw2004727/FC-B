// 廣告成效的計算（純函式）。數字由後端依素材、波次、平台各自加總並遮罩好才到前端：-1 代表「少於 5」。
import { MIN_BASE } from '../usage-dashboard/usage-view';

/** 依序：進站、登入成功、開出表單、開團成功。 */
export type PromoCounts = readonly [number, number, number, number];
export const STEPS = ['visit', 'login', 'form', 'done'] as const;
export const GROUPS = ['creative', 'wave', 'source'] as const;
export type PromoGroup = (typeof GROUPS)[number];

/** 沒登記過的廣告參數，後端一律歸到這個代號。 */
export const OTHER = 'other';

export interface PromoEntry { code: string; counts: PromoCounts }
/** 不同波次可能都有「影片 A」，內容不一定相同，所以素材要連同波次一起看。 */
export interface PromoCreative extends PromoEntry { wave: string }
export interface PromoWindow {
  start: string;
  end: string;
  /** 這段期間有幾天、其中幾天有資料。 */
  days: number;
  curDays: number;
  total: PromoCounts;
  creative: readonly PromoCreative[];
  wave: readonly PromoEntry[];
  source: readonly PromoEntry[];
}
/** 代號 → 畫面上的中文名稱。 */
export type PromoNames = Readonly<Record<PromoGroup, Readonly<Record<string, string>>>>;

/** 標「最高」至少要有這麼多次進站：太少時高低多半是碰巧。 */
const BEST_BASE = 100;

/** 占進站的比例（0～1）。分母少於 20、或數字被遮罩時不給。 */
export function shareOf(part: number, visits: number): number | null {
  return part < 0 || visits < MIN_BASE ? null : Math.min(1, part / visits);
}

/** 開團成功率多半只有個位數，留一位小數才分得出高下。 */
export function shareText(share: number | null): string {
  return share === null ? '—' : `${(share * 100).toFixed(1).replace(/\.0$/, '')}%`;
}

export interface PromoRow { key: string; name: string; note: string; counts: PromoCounts; rate: number | null; best: boolean }

/** 成功率高的在前；算不出成功率的排後面，未登記的固定最後。名稱查不到一律寫「其他」，不把代號露出來。 */
export function promoRows(w: PromoWindow, group: PromoGroup, names: PromoNames, other: string): PromoRow[] {
  const nameOf = (kind: PromoGroup, code: string): string => (Object.hasOwn(names[kind], code) ? names[kind][code]! : other);
  const waves = new Set(w.creative.map((item) => item.wave));
  const rows = w[group].filter((item) => item.counts[0] !== 0).map((item) => {
    const wave = group === 'creative' ? (item as PromoCreative).wave : '';
    return {
      key: `${wave}/${item.code}`,
      name: nameOf(group, item.code),
      note: waves.size > 1 && wave && wave !== OTHER ? nameOf('wave', wave) : '',
      counts: item.counts,
      rate: shareOf(item.counts[3], item.counts[0]),
      best: false,
      last: item.code === OTHER,
    };
  }).sort((a, b) => Number(a.last) - Number(b.last) || (b.rate ?? -1) - (a.rate ?? -1) || b.counts[0] - a.counts[0]);
  // 至少兩個進站夠多的能比、而且第一名真的比誰都高，才標最高。
  const rated = rows.filter((row) => !row.last && row.rate !== null);
  const [top, next] = rated;
  if (top && next && top.rate! > next.rate! && top.counts[0] >= BEST_BASE
    && rated.filter((row) => row.counts[0] >= BEST_BASE).length > 1) top.best = true;
  return rows.map(({ last: _last, ...row }) => row);
}
