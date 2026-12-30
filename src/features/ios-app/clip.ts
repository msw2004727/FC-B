// 送給 App 的文字與時間整理（行事曆、小工具共用）。
// App 端按 UTF-16 長度檢查文字上限；截字以「看到的一個字」為單位，不切壞 emoji。
// 只在 iOS App（iOS 17 起）執行，Intl.Segmenter 一定有；沒有時退回逐字元。

export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const parts = typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter().segment(text.slice(0, max + 64)), (part) => part.segment)
    : Array.from(text.slice(0, max + 1));
  let out = '';
  for (const part of parts) {
    if (out.length + part.length > max) break;
    out += part;
  }
  return out;
}

/** App 端把空白與控制字元視為「沒有字」，範圍比 trim() 大（NEL、零寬空白）。 */
export const tidy = (value: unknown): string =>
  // eslint-disable-next-line no-control-regex
  String(value ?? '').replace(/^[\s\u0000-\u001F\u007F-\u009F\u200B]+|[\s\u0000-\u001F\u007F-\u009F\u200B]+$/g, '');

/** 網站的時間解析不跨日（23:00~01:00 會得到較早的結束）；App 不收早於開始的結束。 */
export const nextDayIfEarlier = (start: number, end: number): number =>
  end < start ? end + 24 * 60 * 60 * 1000 : end;
