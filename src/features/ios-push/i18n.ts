// iPhone App 推播畫面的翻譯：字典放 locales-lazy/，只在 App 內、有推播功能時才下載。key 只准在本目錄內引用。
// 繁中跟著本檔一起到；其他語系按需載入，載入前與失敗時維持繁中。7 語系一致性由 scripts/check-i18n.mjs 檢查。
import { useEffect, useState } from 'preact/hooks';

import { getCurrentLocale, useT } from '@/i18n/i18n';
import type { Locale } from '@/i18n/locales';

import zhTW from './locales-lazy/zh-TW.json';

export type IosPushKey = keyof typeof zhTW;
type Dict = Record<IosPushKey, string>;

const loaders = import.meta.glob<Dict>(
  ['./locales-lazy/*.json', '!./locales-lazy/zh-TW.json'],
  { import: 'default' },
);
const cache = new Map<Locale, Dict>([['zh-TW', zhTW]]);

async function load(locale: Locale): Promise<Dict> {
  const cached = cache.get(locale);
  const loader = loaders[`./locales-lazy/${locale}.json`];
  if (cached || !loader) return cached ?? zhTW;
  try {
    const dict = await loader();
    cache.set(locale, dict);
    return dict;
  } catch {
    return zhTW;
  }
}

/** 畫面以外（點通知的提示）用。 */
export const iosPushText = async (key: IosPushKey): Promise<string> => (await load(getCurrentLocale()))[key];

export function useIosPushT(): (key: IosPushKey) => string {
  useT();
  const locale = getCurrentLocale();
  const [, setLoaded] = useState(0);
  useEffect(() => {
    if (cache.has(locale)) return undefined;
    let alive = true;
    void load(locale).then(() => { if (alive) setLoaded((v) => v + 1); });
    return () => { alive = false; };
  }, [locale]);
  return (key) => (cache.get(locale) ?? zhTW)[key];
}
