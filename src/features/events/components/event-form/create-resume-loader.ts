type CreateResume = typeof import('./create-resume');

/** 等「已排的整頁重載」被取消；沒有排就馬上結束。動態取用（本來就在入口檔，不會另外下載）：靜態引用會讓打包把它拆成獨立的首頁預載檔。 */
export async function reloadCancelled(): Promise<void> {
  await (await import('@/core/chunk-reload')).waitForChunkReloadCancelled();
}

/**
 * 開團接續程式的延遲載入。
 * 分塊重載守門攔下錯誤時 import() 會回 undefined＝正在整頁重新載入：等著就好；重載取消才算失敗。
 */
export async function loadCreateResume(
  load: () => Promise<CreateResume | undefined> = () => import('./create-resume'),
): Promise<CreateResume> {
  const m = await load();
  if (m) return m;
  await reloadCancelled();
  throw new Error('create-resume unavailable');
}

/**
 * 打開開團表單時下載（首頁、活動頁、俱樂部詳情共用）；回傳取消函式，元件卸載或關掉後什麼都不做。
 * 缺檔、已排整頁重載時先等：真的重載了就不必提示；重載取消才 warn 一次並 close。
 * 等待中已換到別頁（舊頁可能還掛著）只 close，不在別頁提示。
 * 取代：一缺檔就提示並關閉，之後又自動重載。放在這裡是因為另開一個三頁共用的檔會改變打包，首頁多下載約 1.3 KB。
 */
export function openEventForm<Form>(load: () => Promise<Form>, ready: (form: Form) => void, warn: () => void, close: () => void): () => void {
  const path = location.pathname;
  let active = true;
  load().then(
    (form) => {
      if (active) ready(form);
    },
    async () => {
      await reloadCancelled();
      if (!active) return;
      if (location.pathname === path) warn();
      close();
    },
  );
  return () => {
    active = false;
  };
}
