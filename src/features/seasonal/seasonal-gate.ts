// 季節裝飾閘門（由 App 殼層的 LazySeasonalDeco 延後載入）：讀「站台顯示設定」的主題與效果開關，打開哪個才動態載入哪個。
// 開關關閉時本檔之外什麼都不下載。本檔不得靜態 import 任何主題或效果元件。
// 站長 12-09：純手動開關，不設日期窗（取代顧問 §3.1534 第 4 點的 12/1～1/5 檔期）。
import type { ComponentType } from 'preact';
import { readSiteDisplay, type SiteDisplay, type SiteDisplayReadDeps } from '@/data/site-display';

/** 要掛的元件清單（主題在前、效果在後）；全關＝空陣列。由 LazySeasonalDeco 掛出來：這裡若自己組合就得 import preact 本體，會把首頁共用檔拆成兩個。 */
type DecoSetter = (components: ComponentType[]) => void;

let setter: DecoSetter | null = null;
/** 每次 applySeasonal 的序號：動態載入完成時已有更新的呼叫就不套用（避免先開後關被舊的「開」蓋回）。 */
let applySeq = 0;

type SeasonalFlags = Pick<SiteDisplay, 'xmas' | 'newYear' | 'snow' | 'fireworks'>;

/**
 * 依設定顯示主題與效果；都關就收起。主題、效果彼此獨立（站長 2026-12-28：不再分母子，可交叉使用），開哪個才下載哪個，
 * 其中一個下載失敗不影響其他。後台切換開關後也呼叫這支，讓畫面立刻跟著變。
 */
export async function applySeasonal(v: SeasonalFlags): Promise<void> {
  const seq = ++applySeq;
  const jobs: Promise<ComponentType>[] = [];
  // 效果排在主題後面：下雪要量主題的位置
  if (v.newYear) jobs.push(import('./newyear/NewYearDeco').then((m) => m.NewYearDeco));
  else if (v.xmas) jobs.push(import('./xmas/XmasDeco').then((m) => m.XmasDeco));
  if (v.snow) jobs.push(import('./fx/SnowLayer').then((m) => m.SnowLayer));
  if (v.fireworks) jobs.push(import('./fx/FireworksLayer').then((m) => m.Fireworks));
  if (!jobs.length) {
    setter?.([]);
    return;
  }
  const parts = (await Promise.all(jobs.map((j) => j.catch(() => null)))).filter((c): c is ComponentType => !!c);
  if (seq !== applySeq) return;
  setter?.(parts);
}

function whenIdle(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(() => resolve(), { timeout: 3000 });
    } else {
      setTimeout(resolve, 1500);
    }
  });
}

/** App 殼層進入點：登記畫面 setter，等首頁忙完（idle）再讀開關。讀取或下載失敗就不顯示裝飾，不影響畫面。 */
export async function startSeasonal(set: DecoSetter, deps: SiteDisplayReadDeps = {}): Promise<void> {
  setter = set;
  await whenIdle();
  // 讀取期間後台若切換過（applySeasonal 已被呼叫），以那次為準，舊讀取結果整個丟掉（Opus 交叉審 12-09 P3-2）
  const seqAtRead = applySeq;
  try {
    const value = await readSiteDisplay(deps);
    if (applySeq !== seqAtRead) return;
    await applySeasonal(value);
  } catch {
    // 季節裝飾是附加效果，失敗就算了。
  }
}

/** 測試用：清掉 setter。 */
export function _resetSeasonalForTest(): void {
  setter = null;
  applySeq = 0;
}
