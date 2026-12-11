import type { ComponentType, JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';

/**
 * 季節裝飾（聖誕上下邊條）的延後載入點：入口只留這幾行，開關讀取與裝飾 SVG 都在 seasonal-gate 之後的 chunk。
 * 本檔不得靜態 import seasonal-gate 或裝飾元件。
 */
export function LazySeasonalDeco(): JSX.Element | null {
  const [Deco, setDeco] = useState<ComponentType | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const mod = await import('@/features/seasonal/seasonal-gate');
        await mod.startSeasonal((c) => {
          if (alive) setDeco(() => c);
        });
      } catch {
        // 閘門下載失敗就不顯示裝飾。
      }
    })();
    return () => {
      alive = false;
    };
  }, []);
  return Deco ? <Deco /> : null;
}
