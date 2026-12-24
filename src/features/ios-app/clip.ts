// App 端按 UTF-16 長度檢查文字上限。截字以「看到的一個字」為單位，不切壞 emoji。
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
