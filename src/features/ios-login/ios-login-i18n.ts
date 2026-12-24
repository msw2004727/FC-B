// iOS App 登入框的翻譯：字典放 locales-lazy/，只跟著登入框分塊載入，不進入口。key 只准在本目錄內引用。
// 繁中直接打包在登入框分塊；其他語系按需載入，載入前與失敗時維持繁中。7 語系一致性由 scripts/check-i18n.mjs 檢查。
import { useEffect, useState } from 'preact/hooks';

import { getCurrentLocale, useT } from '@/i18n/i18n';
import type { Locale } from '@/i18n/locales';

import zhTW from './locales-lazy/zh-TW.json';

export type IosLoginKey = keyof typeof zhTW;

const loaders = import.meta.glob<Record<IosLoginKey, string>>(
  ['./locales-lazy/*.json', '!./locales-lazy/zh-TW.json'],
  { import: 'default' },
);
const cache = new Map<Locale, Record<IosLoginKey, string>>([['zh-TW', zhTW]]);

export function useIosLoginT(): (key: IosLoginKey) => string {
  useT();
  const locale = getCurrentLocale();
  const [, setLoaded] = useState(0);

  useEffect(() => {
    const loader = loaders[`./locales-lazy/${locale}.json`];
    if (cache.has(locale) || !loader) return undefined;
    let alive = true;
    loader().then(
      (dict) => {
        cache.set(locale, dict);
        if (alive) setLoaded((v) => v + 1);
      },
      () => {
        // eslint-disable-next-line no-console
        console.error('[ios-login-i18n] 字典載入失敗');
      },
    );
    return () => { alive = false; };
  }, [locale]);

  return (key) => (cache.get(locale) ?? zhTW)[key];
}
