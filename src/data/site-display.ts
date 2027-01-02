/**
 * 站台顯示設定（抽屜「站台顯示設定」，站長 12-09：畫面元素開關都放這裡，純手動，不做日期自動）。
 * 文件 `siteThemes/siteDisplay`，欄位：
 *   - `xmas`：聖誕上下橫幅（未設定＝關）
 *   - `snow`：下雪效果（未設定＝關）
 *   - `newYear`：跨年風格（未設定＝關；與聖誕風格擇一，開一個另一個同時關）
 *   - `fireworks`：煙火效果（未設定＝關）
 *   主題（xmas、newYear）與效果（snow、fireworks）彼此獨立、可交叉使用（站長 2026-12-28；取代「下雪是聖誕子開關」）。
 *   效果一律預設關、手動開，可同時全開，沒有主題也能開（站長 12-28）。
 *   - `xmasSnow`：12-13 的舊欄位（預設開），不再讀寫；沿用會讓沒開過的效果自己出現
 *   - `contactFab`：首頁右下聯絡站長光球（未設定＝開）
 *   - `pwaFab`：首頁左下加到主畫面光球（未設定＝開）
 *   - `dailyAppPrompt`：首頁每日提示下載 App（未設定＝關，獨立於光球）
 *   - `updatedAt`、`updatedBy`
 * Rules（FC firestore.rules `match /siteThemes/{themeId}`）：公開可讀；isAdmin() 或 admin.themes.entry 可建立／更新；不可刪除。
 * 首頁只能延後 import 本檔（入口預算）；同一分頁只讀一次文件（sessionStorage），同時多處呼叫共用同一次讀取。
 */
import type { Firestore } from 'firebase/firestore';
import { getFirebaseCore } from '@/data/firebase';
import { loadFirestoreSdk, type FirestoreSdk } from '@/data/firestore-sdk';

export const SITE_DISPLAY_COLLECTION = 'siteThemes';
export const SITE_DISPLAY_DOC_ID = 'siteDisplay';
export const SITE_DISPLAY_FIELDS = ['xmas', 'newYear', 'snow', 'fireworks', 'contactFab', 'pwaFab', 'dailyAppPrompt'] as const;
export type SiteDisplayField = (typeof SITE_DISPLAY_FIELDS)[number];
export type SiteDisplay = Record<SiteDisplayField, boolean>;

/** 文件不存在或欄位不是 boolean 時的值：主題與效果都預設關，兩顆光球維持原本的「有」。 */
export const SITE_DISPLAY_DEFAULTS: Readonly<SiteDisplay> = Object.freeze({ xmas: false, newYear: false, snow: false, fireworks: false, contactFab: true, pwaFab: true, dailyAppPrompt: false });
export const SITE_DISPLAY_CACHE_KEY = 'toosterx_site_display_v1';
/** 跨分頁記住上次讀到的值（localStorage）：首頁光球開頁先照它顯示，背景讀到最新值再更正（站長 12-09 選「記住上次設定先顯示」）。 */
export const SITE_DISPLAY_LAST_KEY = 'toosterx_site_display_last_v1';

/** 上線後才新增的欄位：舊快取沒有它們時用預設值，不當成壞掉。 */
const LATER_FIELDS: readonly SiteDisplayField[] = ['newYear', 'snow', 'fireworks', 'dailyAppPrompt'];

/** 切換一個開關時實際要寫的欄位：兩個主題畫在同一個位置，開一個就同時關另一個；效果只動自己。 */
export function siteDisplayPatch(field: SiteDisplayField, value: boolean): Partial<SiteDisplay> {
  if (value && field === 'xmas') return { xmas: true, newYear: false };
  if (value && field === 'newYear') return { newYear: true, xmas: false };
  return { [field]: value };
}

export function parseSiteDisplay(data: unknown): SiteDisplay {
  const raw = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const out = { ...SITE_DISPLAY_DEFAULTS };
  for (const f of SITE_DISPLAY_FIELDS) {
    if (typeof raw[f] === 'boolean') out[f] = raw[f] as boolean;
  }
  // 還沒更新的舊後台分頁只會寫 xmas，可能留下兩個主題都開：以跨年為準，畫面與後台開關一致。
  if (out.newYear) out.xmas = false;
  return out;
}

function readStored(storage: Storage, key: string): SiteDisplay | null {
  try {
    const v = storage.getItem(key);
    if (!v) return null;
    const obj = JSON.parse(v) as unknown;
    if (!obj || typeof obj !== 'object') return null;
    // 本機存的值一律是所有欄位都寫齊（writeSiteDisplayCache）；缺欄位或型別不對視為壞掉，重讀（Flash 初審 P2）。
    // 例外：LATER_FIELDS 上線前寫的快取沒有這些欄，缺少時用預設值，不因此多讀一次。
    const rec = obj as Record<string, unknown>;
    if (!SITE_DISPLAY_FIELDS.every((f) => typeof rec[f] === 'boolean' || (LATER_FIELDS.includes(f) && !(f in rec)))) return null;
    return parseSiteDisplay(obj);
  } catch {
    return null;
  }
}

function readCache(): SiteDisplay | null {
  return typeof sessionStorage === 'undefined' ? null : readStored(sessionStorage, SITE_DISPLAY_CACHE_KEY);
}

function readLast(): SiteDisplay | null {
  return typeof localStorage === 'undefined' ? null : readStored(localStorage, SITE_DISPLAY_LAST_KEY);
}

/** 每次寫快取遞增：讀取途中後台已寫過新值，舊讀取結果就不寫回（避免蓋掉後台剛切的值）。 */
let cacheGen = 0;

export function writeSiteDisplayCache(value: SiteDisplay): void {
  cacheGen += 1;
  const json = JSON.stringify(parseSiteDisplay(value));
  try {
    sessionStorage.setItem(SITE_DISPLAY_CACHE_KEY, json);
  } catch {
    // 無痕或停用 storage：下次重讀即可。
  }
  try {
    localStorage.setItem(SITE_DISPLAY_LAST_KEY, json);
  } catch {
    // 同上：沒有上次的值就等讀到再顯示。
  }
}

export interface SiteDisplayReadDeps {
  getFirebase?: () => Promise<{ db: Firestore }>;
  loadSdk?: () => Promise<FirestoreSdk>;
}

let inflight: Promise<SiteDisplay> | null = null;

/** 先看本分頁快取，沒有才讀一次文件；同時多處呼叫共用同一次讀取。讀取失敗丟錯、不寫快取（呼叫端自己決定失敗時的顯示）。 */
export function readSiteDisplay(deps: SiteDisplayReadDeps = {}): Promise<SiteDisplay> {
  const cached = readCache();
  if (cached) return Promise.resolve(cached);
  if (inflight) return inflight;
  const genAtRead = cacheGen;
  const p = (async () => {
    const [{ db }, sdk] = await Promise.all([
      (deps.getFirebase ?? getFirebaseCore)(),
      (deps.loadSdk ?? loadFirestoreSdk)(),
    ]);
    const snap = await sdk.getDoc(sdk.doc(db, SITE_DISPLAY_COLLECTION, SITE_DISPLAY_DOC_ID));
    const value = parseSiteDisplay(snap.exists() ? snap.data() : null);
    if (cacheGen !== genAtRead) return readCache() ?? value;
    writeSiteDisplayCache(value);
    return value;
  })();
  inflight = p;
  p.then(
    () => {
      if (inflight === p) inflight = null;
    },
    () => {
      if (inflight === p) inflight = null;
    },
  );
  return p;
}

/**
 * 首頁光球用：有上次的值就先同步回呼一次（不用等讀取，已登入者首次讀取要排在 Auth 還原後 2～8 秒），
 * 背景讀到最新值與目前不同時再回呼一次。沒有上次的值就等讀到才回呼（不閃）。
 * 讀取失敗：有上次的值就維持，沒有就回預設值（光球照原本顯示）。回傳取消函式（卸載時呼叫，之後不再回呼）。
 */
export function watchSiteDisplayFlag(
  field: SiteDisplayField,
  onChange: (on: boolean) => void,
  deps: SiteDisplayReadDeps = {},
): () => void {
  let alive = true;
  const last = readLast();
  let current: boolean | undefined = last ? last[field] : undefined;
  if (current !== undefined) onChange(current);
  void (async () => {
    let next: boolean;
    try {
      next = (await readSiteDisplay(deps))[field];
    } catch {
      next = current ?? SITE_DISPLAY_DEFAULTS[field];
    }
    if (alive && next !== current) {
      current = next;
      onChange(next);
    }
  })();
  return () => {
    alive = false;
  };
}

/** 測試用：清掉進行中的讀取與世代計數。 */
export function _resetSiteDisplayForTest(): void {
  inflight = null;
  cacheGen = 0;
}
