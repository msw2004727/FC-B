import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { ContactOwnerEntryProps } from './ContactOwnerEntry';

type Entry = typeof import('./ContactOwnerEntry').ContactOwnerEntry;

/**
 * 「站台顯示設定」的首頁右下光球開關（站長 12-09）：手機記得上次的設定就照它立刻決定顯示與否，背景讀到最新值再更正；
 * 從沒讀過就等讀到才出現（不閃）。浮球元件與設定模組都延後下載、同時進行（元件移出首頁主程式省入口預算）。
 * 設定模組下載失敗照原本顯示；浮球 chunk 下載失敗就不顯示（與原本主程式載入失敗時一樣什麼都沒有）。
 */
export function ContactOwnerGate(props: ContactOwnerEntryProps): JSX.Element | null {
  const [Comp, setComp] = useState<Entry | null>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    let alive = true;
    let unwatch: (() => void) | undefined;
    void (async () => {
      const entry = import('./ContactOwnerEntry');
      entry.catch(() => undefined); // 先接住：等設定模組期間浮球 chunk 失敗或已卸載時，不留未處理的 rejection（避免誤報客戶端錯誤）
      const sd = await import('@/data/site-display').catch(() => null);
      if (!alive) return;
      if (sd) unwatch = sd.watchSiteDisplayFlag('contactFab', setOn);
      else setOn(true);
      const m = await entry;
      if (alive) setComp(() => m.ContactOwnerEntry);
    })().catch(() => undefined);
    return () => {
      alive = false;
      unwatch?.();
    };
  }, []);
  return Comp && on ? <Comp {...props} /> : null;
}
