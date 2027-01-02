// 「下載 App」彈窗的開關：第一次點才下載彈窗分塊（光球、側邊選單、推播列共用）。
import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ROUTE_LOAD_FAILED_MSG } from '@/core/unavailable';
import { toast } from '@/ui/Toast';

type StoreModalComponent = typeof import('./StoreModal').StoreModal;

/** show(onShown)：彈窗到了、即將顯示時呼叫 onShown；底下的面板在這時才收，畫面不空一下，返回鍵紀錄也直接沿用。 */
export function useStoreModal(exclusive = false): { show: (onShown?: () => void) => void; modal: JSX.Element | null } {
  const [Store, setStore] = useState<StoreModalComponent | null>(null);
  const [open, setOpen] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const show = (onShown?: () => void): void => {
    import('./StoreModal').then(
      (m) => {
        if (!alive.current) return;
        setStore(() => m.StoreModal);
        setOpen(true);
        onShown?.();
      },
      () => {
        if (alive.current) toast.show({ message: ROUTE_LOAD_FAILED_MSG, tone: 'error' });
      },
    );
  };
  return { show, modal: Store ? <Store exclusive={exclusive} open={open} onClose={() => setOpen(false)} /> : null };
}
