// 封鎖與檢舉畫面的翻譯：字典放 locales-lazy/，跟著用到的畫面按需載入，不進首頁主程式；7 語系一致性由 scripts/check-i18n.mjs 檢查（namespace「moderation:lazy」）；key 只准在 src/features/moderation/ 內引用。
import { useEffect, useMemo, useState } from 'preact/hooks';
import { getCurrentLocale, useT } from '@/i18n/i18n';
import type { Locale } from '@/i18n/locales';

type Dict = Record<string, string>;
export type ModerationT = (key: string, params?: Record<string, string | number>) => string;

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

export function loadModerationDict(locale: Locale): Promise<Dict> {
  const cached = cache.get(locale);
  if (cached) return Promise.resolve(cached);
  const existing = inflight.get(locale);
  if (existing) return existing;
  const loader = loaders[`./locales-lazy/${locale}.json`] ?? loaders['./locales-lazy/zh-TW.json'];
  if (!loader) return Promise.reject(new Error(`[moderation-i18n] 缺字典：${locale}`));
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

export function makeModerationT(dict: Dict): ModerationT {
  return (key, params) => {
    const raw = dict[key] ?? key;
    if (!params) return raw;
    return raw.replace(/\{(\w+)\}/g, (match, name: string) => {
      const v = params[name];
      return v !== undefined && v !== null ? String(v) : match;
    });
  };
}

/** 依目前語系載入封鎖／檢舉字典；載入前回 null（呼叫端先不畫入口），切換語系時重載。 */
export function useModerationT(enabled = true): ModerationT | null {
  useT();
  const locale = getCurrentLocale();
  const [state, setState] = useState<{ locale: Locale; dict: Dict } | null>(() => {
    const dict = cache.get(locale);
    return dict ? { locale, dict } : null;
  });

  useEffect(() => {
    if (!enabled || state?.locale === locale) return undefined;
    let alive = true;
    loadModerationDict(locale).then(
      (dict) => {
        if (alive) setState({ locale, dict });
      },
      () => {
        // eslint-disable-next-line no-console
        console.error('[moderation-i18n] 字典載入失敗');
      },
    );
    return () => {
      alive = false;
    };
    // state 只用來判斷是否已是目前語系；不列入相依避免重跑。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, locale]);

  return useMemo(() => (state ? makeModerationT(state.dict) : null), [state]);
}

/** 命令式流程（確認框、toast）用：依目前語系載入後回傳翻譯函式。 */
export async function getModerationT(): Promise<ModerationT> {
  const dict = await loadModerationDict(getCurrentLocale());
  return makeModerationT(dict);
}

/** 測試用：清掉字典快取。 */
export function _resetModerationDictForTest(): void {
  cache.clear();
  inflight.clear();
}
