import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { isLikelyMiniAppUserAgent } from '@/data/login-redirect';
import { recordShortcutLaunch, stripShortcutParam } from '@/features/pwa/shortcut-launch';

type Card = typeof import('./ShortcutHomeCard').ShortcutHomeCard;

/** 首頁「加到手機桌面」卡片（站長 12-01 選 4B）。入口只放這個載入器：只有 LINE MINI App 內才下載卡片程式。 */
export function ShortcutHomeCardLoader(): JSX.Element | null {
  const [Comp, setComp] = useState<Card | null>(null);
  useEffect(() => {
    // 從捷徑開啟就記下來（30 天內不出卡片）。網址參數可能還包在 liff.state 裡，在 LIFF 處理前就讀。
    if (typeof location !== 'undefined' && recordShortcutLaunch(location.search, Date.now())) {
      const clean = stripShortcutParam(location.href);
      if (clean !== null) history.replaceState(history.state, '', clean);
    }
    if (typeof navigator === 'undefined' || !isLikelyMiniAppUserAgent(navigator.userAgent || '')) return undefined;
    let off = false;
    const id = setTimeout(async () => {
      try {
        const m = await import('./ShortcutHomeCard');
        if (!off && (await m.homeCardShouldShow()) && !off) setComp(() => m.ShortcutHomeCard);
      } catch {
        /* 下載失敗就不顯示 */
      }
    }, 1500);
    return () => {
      off = true;
      clearTimeout(id);
    };
  }, []);
  return Comp ? <Comp onClose={() => setComp(null)} /> : null;
}
