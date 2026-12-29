// 賽事頁站內區塊的下載（只給 TournamentsPage 用；為什麼是例外見該檔 InAppCompetitionsLoader）。
import type { ComponentType } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { isChunkReloadScheduled, waitForChunkReloadCancelled } from '@/core/chunk-reload';
import { beginRouteLoad } from '@/core/route-load-pending';

/**
 * 掛載時下載一次。`main` 為 true 且還沒下載完時算「路由正在載入」，缺檔就由守門自動重載。
 * 守門已排重載時先不回報，重載被取消才呼叫 `onMissing`；守門沒接手就直接呼叫。
 */
export function useMainSection<P>(
  load: () => Promise<ComponentType<P> | undefined>,
  main: boolean,
  onMissing: () => void,
): ComponentType<P> | null {
  const [Section, setSection] = useState<ComponentType<P> | null>(null);
  const loading = useRef(true);
  const endLoad = useRef<(() => void) | null>(null);
  // 離頁、卸載、切到外部要立刻結束：用 layout effect，不等畫面畫完。結束函式只移除自己那一筆，可重複呼叫。
  useLayoutEffect(() => {
    if (!main || !loading.current) return undefined;
    const end = beginRouteLoad();
    endLoad.current = end;
    return end;
  }, [main]);
  useEffect(() => {
    let alive = true;
    const run = async (): Promise<void> => {
      let Next: ComponentType<P> | undefined;
      try {
        Next = await load();
      } catch {
        // 載入失敗，或守門已排重載時 Vite 回空值（取屬性會丟錯）：由下面分辨。
      }
      loading.current = false;
      endLoad.current?.();
      if (!Next && isChunkReloadScheduled()) await waitForChunkReloadCancelled();
      if (!alive) return;
      if (Next) setSection(() => Next);
      else onMissing();
    };
    void run();
    return () => {
      alive = false;
    };
  }, []);
  return Section;
}
