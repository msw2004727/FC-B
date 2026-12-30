import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';

type Card = () => JSX.Element | null;

/**
 * 首頁「帳號已刪除完成」卡片的載入器。入口只放這幾行：未登入、本機有刪除紀錄，且首頁畫完後才下載與查詢。
 * 已登入（含登入還在還原）一律不顯示，避免別人用這支手機時看到。
 */
export function DeletionNoticeLoader({ signedIn }: { signedIn: boolean }): JSX.Element | null {
  const [Comp, setComp] = useState<Card | null>(null);
  useEffect(() => {
    if (signedIn) return undefined;
    let off = false;
    const id = setTimeout(async () => {
      try {
        if (!localStorage.getItem('fcb:deletion-lookup')) return;
        const m = await import('@/features/account-deletion/components/DeletionNotice');
        if (!off) setComp(() => m.default);
      } catch {
        /* 儲存空間不可用或下載失敗就不顯示 */
      }
    }, 1500);
    return () => {
      off = true;
      clearTimeout(id);
    };
  }, [signedIn]);
  return !signedIn && Comp ? <Comp /> : null;
}
