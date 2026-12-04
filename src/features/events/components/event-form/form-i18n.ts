/**
 * 建立／編輯活動表單新增文案（站長 11-30 表單重排）的字典。
 * 放在 `features/events/locales-lazy/`：跟著延後載入的表單一起打包，不進首頁主程式
 * （每個功能的 locales/zh-TW.json 會直接打包進入口）。繁中隨表單同步可用，其他語系按需載入；
 * 7 語系一致性由 scripts/check-i18n.mjs 檢查（namespace「events:lazy」）。
 */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { getCurrentLocale, useT } from '@/i18n/i18n';
import type { Locale } from '@/i18n/locales';
import zhTW from '../../locales-lazy/zh-TW.json';

type Dict = Record<string, string>;
export type EventFormT = (key: string, params?: Record<string, string | number>) => string;

const loaders = import.meta.glob<Record<string, unknown>>(
  ['../../locales-lazy/*.json', '!../../locales-lazy/zh-TW.json'],
  { import: 'default' },
);

function flatten(obj: Record<string, unknown>, prefix = '', out: Dict = {}): Dict {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v as Record<string, unknown>, key, out);
    else out[key] = String(v);
  }
  return out;
}

const ZH_TW: Dict = flatten(zhTW as Record<string, unknown>);
const cache = new Map<Locale, Dict>([['zh-TW', ZH_TW]]);
const inflight = new Map<Locale, Promise<Dict>>();

export function loadEventFormDict(locale: Locale): Promise<Dict> {
  const cached = cache.get(locale);
  if (cached) return Promise.resolve(cached);
  const existing = inflight.get(locale);
  if (existing) return existing;
  const loader = loaders[`../../locales-lazy/${locale}.json`];
  if (!loader) return Promise.resolve(ZH_TW);
  const p = loader()
    .then((data) => {
      const dict = flatten(data as Record<string, unknown>);
      cache.set(locale, dict);
      return dict;
    })
    .finally(() => {
      // 成功、失敗都清掉，失敗才能重試。
      inflight.delete(locale);
    });
  inflight.set(locale, p);
  return p;
}

export function makeEventFormT(dict: Dict): EventFormT {
  return (key, params) => {
    const raw = dict[key] ?? ZH_TW[key] ?? key;
    if (!params) return raw;
    return raw.replace(/\{(\w+)\}/g, (m: string, name: string) => {
      const v = params[name];
      return v === undefined ? m : String(v);
    });
  };
}

// 退修 1（Opus 審 P3-3）：表單分塊一載入就先抓目前語系的字典，跟表單畫面平行下載，縮短非繁中語系先閃繁中的時間。
// 這支只在延後載入的表單分塊裡，不增加首頁入口。字典還沒回來前仍先顯示繁中（不顯示 key）。
loadEventFormDict(getCurrentLocale()).catch(() => undefined);

/** 依目前語系取表單字典；切換語系時重載，載入中或失敗先用繁中。 */
export function useEventFormT(): EventFormT {
  useT();
  const locale = getCurrentLocale();
  const [state, setState] = useState<{ locale: Locale; dict: Dict } | null>(() => {
    const cached = cache.get(locale);
    return cached ? { locale, dict: cached } : null;
  });

  useEffect(() => {
    if (state?.locale === locale) return undefined;
    const cached = cache.get(locale);
    if (cached) {
      setState({ locale, dict: cached });
      return undefined;
    }
    let alive = true;
    loadEventFormDict(locale)
      .then((dict) => {
        if (alive) setState({ locale, dict });
      })
      .catch(() => {
        // 保留上一份；沒有上一份就退回繁中。
        if (alive) setState((prev) => prev ?? { locale, dict: ZH_TW });
      });
    return () => {
      alive = false;
    };
    // state 只用來判斷是否已是目前語系；不列入相依避免重跑。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale]);

  return useMemo(() => makeEventFormT(state?.dict ?? ZH_TW), [state]);
}
