// 俱樂部小組畫面的翻譯：字典放 locales-lazy/，跟著俱樂部詳情頁按需載入，不進首頁主程式與預載的 i18n 包。
// 7 語系一致性由 scripts/check-i18n.mjs 檢查（namespace「clubs:lazy」）。key 以 `subgroups.`（小組）、`joinReview.`（成員頁入隊審核、申請端被擋提示）、`memberCard.`（成員卡標頭「成員管理／完成」鈕，退修 r3）、`compTab.`（俱樂部「賽事」頁籤，第二期）或 `clubActivity.`（活動清單角標、賽事狀態、頁首勝率與課程格）開頭。
import { useEffect, useMemo, useState } from 'preact/hooks';
import { getCurrentLocale, useT } from '@/i18n/i18n';
import type { Locale } from '@/i18n/locales';

type Dict = Record<string, string>;
export type SubgroupT = (key: string, params?: Record<string, string | number>) => string;

const loaders = import.meta.glob<Record<string, unknown>>('./locales-lazy/*.json', { import: 'default' });
const cache = new Map<Locale, Dict>();
const inflight = new Map<Locale, Promise<Dict>>();

function flatten(obj: Record<string, unknown>, prefix = '', out: Dict = {}): Dict {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v as Record<string, unknown>, key, out);
    else out[key] = String(v);
  }
  return out;
}

export function loadSubgroupDict(locale: Locale): Promise<Dict> {
  const cached = cache.get(locale);
  if (cached) return Promise.resolve(cached);
  const existing = inflight.get(locale);
  if (existing) return existing;
  const loader = loaders[`./locales-lazy/${locale}.json`] ?? loaders['./locales-lazy/zh-TW.json'];
  if (!loader) return Promise.reject(new Error(`[subgroup-i18n] 缺字典：${locale}`));
  const p = (async () => {
    try {
      const dict = flatten(await loader());
      cache.set(locale, dict);
      return dict;
    } finally {
      inflight.delete(locale);
    }
  })();
  inflight.set(locale, p);
  return p;
}

export function makeSubgroupT(dict: Dict): SubgroupT {
  return (key, params) => {
    const raw = dict[key] ?? key;
    if (!params) return raw;
    return raw.replace(/\{(\w+)\}/g, (match, name: string) => {
      const v = params[name];
      return v !== undefined && v !== null ? String(v) : match;
    });
  };
}

/** 依目前語系載入小組字典；載入前回 null（呼叫端先不畫小組入口），切換語系時重載。 */
export function useSubgroupT(enabled: boolean): SubgroupT | null {
  useT();
  const locale = getCurrentLocale();
  const [state, setState] = useState<{ locale: Locale; dict: Dict } | null>(() => {
    const dict = cache.get(locale);
    return dict ? { locale, dict } : null;
  });

  useEffect(() => {
    if (!enabled || state?.locale === locale) return undefined;
    let alive = true;
    loadSubgroupDict(locale).then(
      (dict) => {
        if (alive) setState({ locale, dict });
      },
      () => {
        // eslint-disable-next-line no-console
        console.error('[subgroup-i18n] 字典載入失敗');
      },
    );
    return () => {
      alive = false;
    };
    // state 只用來判斷是否已是目前語系；不列入相依避免重跑。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, locale]);

  return useMemo(() => (state ? makeSubgroupT(state.dict) : null), [state]);
}

/** 測試用：清掉字典快取。 */
export function _resetSubgroupDictForTest(): void {
  cache.clear();
  inflight.clear();
}
