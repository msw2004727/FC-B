// 收件匣入隊申請提醒（club-unify §10.11）的翻譯：字典放 locales-lazy/，只跟著收件匣頁載入，不進首頁主程式與預載的 i18n 包。
// 繁中直接打包在收件匣頁（只有三句）；其他語系按需載入。7 語系一致性由 scripts/check-i18n.mjs 檢查。key 一律 `teamJoin.` 開頭。
import { useEffect, useMemo, useState } from 'preact/hooks';
import { getCurrentLocale, useT } from '@/i18n/i18n';
import type { Locale } from '@/i18n/locales';
import zhTW from './locales-lazy/zh-TW.json';

type Dict = Record<string, string>;
export type TeamJoinInboxT = (key: string, params?: Record<string, string>) => string;

const loaders = import.meta.glob<Record<string, unknown>>(
  ['./locales-lazy/*.json', '!./locales-lazy/zh-TW.json'],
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

function makeT(dict: Dict): TeamJoinInboxT {
  return (key, params) => {
    const raw = dict[key] ?? ZH_TW[key] ?? key;
    if (!params) return raw;
    return raw.replace(/\{(\w+)\}/g, (m: string, name: string) => params[name] ?? m);
  };
}

/** 目前語系的字典；其他語系載入前先用繁中，載入失敗也維持繁中。 */
export function useTeamJoinInboxT(): TeamJoinInboxT {
  useT();
  const locale = getCurrentLocale();
  const [, setLoaded] = useState(0);
  const dict = cache.get(locale);

  useEffect(() => {
    if (cache.has(locale)) return undefined;
    const loader = loaders[`./locales-lazy/${locale}.json`];
    if (!loader) return undefined;
    let alive = true;
    loader().then(
      (data) => {
        cache.set(locale, flatten(data as Record<string, unknown>));
        if (alive) setLoaded((v) => v + 1);
      },
      () => {
        // eslint-disable-next-line no-console
        console.error('[team-join-i18n] 字典載入失敗');
      },
    );
    return () => {
      alive = false;
    };
  }, [locale]);

  return useMemo(() => makeT(dict ?? ZH_TW), [dict]);
}
