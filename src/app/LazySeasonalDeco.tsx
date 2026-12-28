import type { ComponentType, JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';

/**
 * 季節裝飾（主題與效果）的延後載入點：入口只留這幾行，開關讀取與各元件都在 seasonal-gate 之後的 chunk。
 * 本檔不得靜態 import seasonal-gate 或裝飾元件。
 */
export function LazySeasonalDeco(): JSX.Element {
  const [decos, setDecos] = useState<ComponentType[]>([]);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const mod = await import('@/features/seasonal/seasonal-gate');
        await mod.startSeasonal((list) => {
          if (alive) setDecos(list);
        });
      } catch {
        // 閘門下載失敗就不顯示裝飾。
      }
    })();
    return () => {
      alive = false;
    };
  }, []);
  return <>{decos.map((Deco) => <Deco />)}</>;
}
