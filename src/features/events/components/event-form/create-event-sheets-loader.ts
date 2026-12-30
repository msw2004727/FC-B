/**
 * 開團彈窗的延遲載入：按「我要開團」才用得到，不放進首頁入口。
 * 有建立權限的人在瀏覽器空閒時先載好；載好後 get 可同步取得，點擊當下就開彈窗。
 */

export type CreateEventSheets = typeof import('./create-event-sheets');

let loaded: CreateEventSheets | null = null;
let loading: Promise<CreateEventSheets> | null = null;

export function getCreateEventSheets(): CreateEventSheets | null {
  return loaded;
}

/** 取得（單例）彈窗模組；失敗時清掉快取以便重試（L-08）。 */
export function loadCreateEventSheets(): Promise<CreateEventSheets> {
  if (!loading) {
    // 解構：分塊重載守門攔下錯誤時 import() 會回 undefined，這裡要算失敗。
    const promise = import('./create-event-sheets').then(
      ({ CreateEventTypeSheet, IntensityPickSheet }) => {
        loaded = { CreateEventTypeSheet, IntensityPickSheet };
        return loaded;
      },
    );
    loading = promise;
    promise.catch(() => {
      if (loading === promise) loading = null;
    });
  }
  return loading;
}

/** 瀏覽器空閒時預載；回傳取消函式。預載失敗不打擾使用者，點擊時會重試。 */
export function scheduleCreateEventSheetsPrefetch(): () => void {
  const idleWindow = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  const run = (): void => {
    loadCreateEventSheets().catch(() => undefined);
  };
  if (typeof idleWindow.requestIdleCallback === 'function') {
    const id = idleWindow.requestIdleCallback(run, { timeout: 4000 });
    return () => idleWindow.cancelIdleCallback?.(id);
  }
  const timer = setTimeout(run, 2000);
  return () => clearTimeout(timer);
}
