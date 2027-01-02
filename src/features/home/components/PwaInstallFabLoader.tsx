import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';

type Fab = typeof import('./PwaInstallFab').PwaInstallFab;

/** 首頁「加到主畫面」浮球：主程式只排程下載，判斷與畫面都在延後 chunk。不顯示就什麼都不畫；下載失敗靜默略過。
 *  「站台顯示設定」的首頁左下光球開關（站長 12-09）：記得上次的設定先照它，背景讀到最新值再更正；
 *  設定模組下載失敗照原本顯示。 */
export function PwaInstallFabLoader(): JSX.Element | null {
  const [Prompt, setPrompt] = useState<typeof import('./DailyAppPrompt').DailyAppPrompt | null>(null);
  const [Comp, setComp] = useState<Fab | null>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    let off = false;
    let stop: (() => void) | undefined;
    let unwatch: (() => void) | undefined;
    const id = setTimeout(async () => {
      try {
        const [m, sd] = await Promise.all([
          import('./PwaInstallFab'),
          import('@/data/site-display').catch(() => null),
        ]);
        if (off) return;
        if (sd) setPrompt(() => m.DailyAppPrompt);
        if (sd) unwatch = sd.watchSiteDisplayFlag('pwaFab', setOn);
        else setOn(true);
        stop = m.whenPwaFabShouldShow(() => setComp(() => m.PwaInstallFab));
      } catch {
        /* 靜默 */
      }
    }, 1500);
    return () => {
      off = true;
      clearTimeout(id);
      stop?.();
      unwatch?.();
    };
  }, []);
  return <>{Prompt && <Prompt />}{Comp && on && <Comp />}</>;
}
