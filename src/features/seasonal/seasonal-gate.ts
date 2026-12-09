// 季節裝飾閘門（由 App 殼層的 LazySeasonalDeco 延後載入）：讀聖誕開關，打開才再動態載入裝飾 SVG／CSS。
// 開關關閉時本檔之外什麼都不下載。本檔不得靜態 import ./xmas/XmasDeco。
import type { ComponentType } from 'preact';
import type { Firestore } from 'firebase/firestore';
import { getFirebaseCore } from '@/data/firebase';
import { loadFirestoreSdk, type FirestoreSdk } from '@/data/firestore-sdk';
import { SEASONAL_CACHE_KEY, SEASONAL_COLLECTION, SEASONAL_DOC_ID, SEASONAL_FIELD } from './seasonal-config';

type DecoSetter = (component: ComponentType | null) => void;

let setter: DecoSetter | null = null;
/** 每次 applyXmas 的序號：動態載入完成時已有更新的呼叫就不套用（避免先開後關被舊的「開」蓋回）。 */
let applySeq = 0;

export interface SeasonalReadDeps {
  getFirebase?: () => Promise<{ db: Firestore }>;
  loadSdk?: () => Promise<FirestoreSdk>;
}

function readCache(): boolean | null {
  try {
    const v = sessionStorage.getItem(SEASONAL_CACHE_KEY);
    return v === '1' ? true : v === '0' ? false : null;
  } catch {
    return null;
  }
}

export function writeSeasonalCache(on: boolean): void {
  try {
    sessionStorage.setItem(SEASONAL_CACHE_KEY, on ? '1' : '0');
  } catch {
    // 無痕或停用 storage：下次重讀即可。
  }
}

/** 讀開關：先看本分頁快取，沒有才讀一次文件。文件不存在或欄位不是 true 一律視為關。讀取失敗丟錯、不寫快取。
 *  isStale：讀回來時已過期（讀取期間後台切換過）就不寫快取。 */
export async function readXmasEnabled(deps: SeasonalReadDeps = {}, isStale?: () => boolean): Promise<boolean> {
  const cached = readCache();
  if (cached !== null) return cached;
  const [{ db }, sdk] = await Promise.all([
    (deps.getFirebase ?? getFirebaseCore)(),
    (deps.loadSdk ?? loadFirestoreSdk)(),
  ]);
  const snap = await sdk.getDoc(sdk.doc(db, SEASONAL_COLLECTION, SEASONAL_DOC_ID));
  const on = snap.exists() && (snap.data() as Record<string, unknown>)[SEASONAL_FIELD] === true;
  if (!isStale?.()) writeSeasonalCache(on);
  return on;
}

/** 顯示或收起裝飾；打開時才動態載入裝飾 chunk。後台切換開關後也呼叫這支，讓畫面立刻跟著變。 */
export async function applyXmas(on: boolean): Promise<void> {
  const seq = ++applySeq;
  if (!on) {
    setter?.(null);
    return;
  }
  const mod = await import('./xmas/XmasDeco');
  if (seq !== applySeq) return;
  setter?.(mod.XmasDeco);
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

/** 聖誕檔期（台北時間 12/1～1/5，含頭尾）：窗外不讀開關、視為關，省掉全年每分頁 1 次讀取（顧問 §3.1534 第 4 點）。
 *  後台頁不受限：管理員在窗外切開關照樣寫入，本分頁也照樣顯示，方便預先確認。 */
export function inXmasWindow(now: Date): boolean {
  const tpe = new Date(now.getTime() + 8 * 3600 * 1000);
  const m = tpe.getUTCMonth() + 1;
  const d = tpe.getUTCDate();
  return m === 12 || (m === 1 && d <= 5);
}

/** App 殼層進入點：登記畫面 setter，等首頁忙完（idle）再讀開關。讀取或下載失敗就不顯示裝飾，不影響畫面。 */
export async function startSeasonal(set: DecoSetter): Promise<void> {
  setter = set;
  if (!inXmasWindow(new Date())) return;
  await whenIdle();
  // 讀取期間後台若切換過（applyXmas 已被呼叫），以那次為準，舊讀取結果整個丟掉（Opus 交叉審 12-09 P3-2）
  const seqAtRead = applySeq;
  const stale = (): boolean => applySeq !== seqAtRead;
  try {
    const on = await readXmasEnabled({}, stale);
    if (stale()) return;
    await applyXmas(on);
  } catch {
    // 季節裝飾是附加效果，失敗就算了。
  }
}

/** 測試用：清掉 setter。 */
export function _resetSeasonalForTest(): void {
  setter = null;
  applySeq = 0;
}
