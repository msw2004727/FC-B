// 「公開文字送出前檢查」三句提示的字典。key 只准在本目錄內引用；7 語系一致性由 scripts/check-i18n.mjs 檢查。
import type { Locale } from '@/i18n/locales';

import type { TextHoldCode } from './gate';
import zhTW from './locales-lazy/zh-TW.json';

export type TextHoldDict = Record<TextHoldCode, string>;

const loaders = import.meta.glob<TextHoldDict>(
  ['./locales-lazy/*.json', '!./locales-lazy/zh-TW.json'],
  { import: 'default' },
);
const dicts = new Map<Locale, TextHoldDict>([['zh-TW', zhTW]]);

export const FALLBACK_DICT: TextHoldDict = zhTW;

export function loadedDict(locale: Locale): TextHoldDict | undefined {
  return dicts.get(locale);
}

/** 載不到會丟錯，由呼叫端退回繁中；下次會再試。 */
export async function loadDict(locale: Locale): Promise<TextHoldDict> {
  const ready = dicts.get(locale);
  if (ready) return ready;
  const dict = await loaders[`./locales-lazy/${locale}.json`]?.();
  // 換版守門攔下載入失敗時會回空值。
  if (!dict) throw new Error(`text-check dict missing: ${locale}`);
  dicts.set(locale, dict);
  return dict;
}

export function _resetTextHoldDictForTest(): void {
  dicts.clear();
  dicts.set('zh-TW', zhTW);
}
