// 首頁搜尋框（站長 12-09：放在「我的下一場活動」上方）。入口分塊只有這顆按鈕；搜尋頁、比對與索引點下去才下載。
// 外觀像輸入框但不是 input：首頁不彈鍵盤、iPhone 不會聚焦放大。
import type { ComponentType, JSX } from 'preact';
import { useState } from 'preact/hooks';
import { useLegacyT } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';
import './home-search-bar.css';

type PageComp = ComponentType<{ onClose: () => void; onOpenFilter: () => void }>;

/** onOpenFilter：搜尋頁「用條件找活動」→ 關搜尋頁、開首頁既有的找活動篩選。 */
export function HomeSearchEntry({ onOpenFilter }: { onOpenFilter: () => void }): JSX.Element {
  const lt = useLegacyT();
  const [Page, setPage] = useState<PageComp | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const onOpen = (): void => {
    if (Page) return setOpen(true);
    if (busy) return;
    setBusy(true);
    import('./HomeSearchPage').then(
      (m) => {
        setPage(() => m.HomeSearchLazy);
        setOpen(true);
        setBusy(false);
      },
      () => {
        setBusy(false);
        toast.show({ message: lt('搜尋載入失敗，請稍後再試', '搜尋載入失敗，請稍後再試') });
      },
    );
  };
  return (
    <>
      <button class="hs-bar" type="button" aria-haspopup="dialog" aria-busy={busy} onClick={onOpen}>
        {busy ? (
          <span class="busy-spinner" aria-hidden="true" />
        ) : (
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
        )}
        <span>{lt('搜尋活動、賽事、俱樂部、場地', '搜尋活動、賽事、俱樂部、場地')}</span>
      </button>
      {open && Page ? (
        <Page
          onClose={() => setOpen(false)}
          onOpenFilter={() => {
            setOpen(false);
            onOpenFilter();
          }}
        />
      ) : null}
    </>
  );
}
