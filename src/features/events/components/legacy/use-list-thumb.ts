import { useState } from 'preact/hooks';

/**
 * 列表縮圖載入失敗時換下一個候選（縮圖 B 案：小圖 → 主圖）。
 * 失敗過的網址記在 state；候選換了（活動換封面）自然重新嘗試新網址。
 * `keepLast`：全部失敗時仍回傳最後一個（保留該位置原本「不隱藏」的行為）；否則回空字串由呼叫端隱藏。
 */
export function useListThumb(
  candidates: readonly string[],
  keepLast = false,
): { src: string; onError: () => void } {
  const [failed, setFailed] = useState<readonly string[]>([]);
  const next = candidates.find((url) => !failed.includes(url));
  const src = next ?? (keepLast ? candidates[candidates.length - 1] ?? '' : '');
  const onError = () => {
    if (!src) return;
    setFailed((prev) => (prev.includes(src) ? prev : [...prev, src]));
  };
  return { src, onError };
}
