// 季節裝飾閘門（由 App 殼層的 LazySeasonalDeco 延後載入）：讀「站台顯示設定」的聖誕開關，打開才再動態載入裝飾 SVG／CSS。
// 開關關閉時本檔之外什麼都不下載。本檔不得靜態 import ./xmas/XmasDeco。
// 站長 12-09：純手動開關，不設日期窗（取代顧問 §3.1534 第 4 點的 12/1～1/5 檔期）。
import type { ComponentType } from 'preact';
import { readSiteDisplay, type SiteDisplayReadDeps } from '@/data/site-display';

type DecoSetter = (component: ComponentType | null) => void;

let setter: DecoSetter | null = null;
/** 每次 applyXmas 的序號：動態載入完成時已有更新的呼叫就不套用（避免先開後關被舊的「開」蓋回）。 */
let applySeq = 0;

/** 顯示或收起裝飾；打開時才動態載入裝飾 chunk。後台切換開關後也呼叫這支，讓畫面立刻跟著變。 */
export async function applyXmas(on: boolean, snow = true): Promise<void> {
  const seq = ++applySeq;
  if (!on) {
    setter?.(null);
    return;
  }
  const mod = await import('./xmas/XmasDeco');
  if (seq !== applySeq) return;
  setter?.(snow ? mod.XmasDeco : mod.XmasDecoNoSnow);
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
  // 讀取期間後台若切換過（applyXmas 已被呼叫），以那次為準，舊讀取結果整個丟掉（Opus 交叉審 12-09 P3-2）
  const seqAtRead = applySeq;
  try {
    const { xmas, xmasSnow } = await readSiteDisplay(deps);
    if (applySeq !== seqAtRead) return;
    await applyXmas(xmas, xmasSnow);
  } catch {
    // 季節裝飾是附加效果，失敗就算了。
  }
}

/** 測試用：清掉 setter。 */
export function _resetSeasonalForTest(): void {
  setter = null;
  applySeq = 0;
}
