type CreateResume = typeof import('./create-resume');

/**
 * 開團接續程式的延遲載入。
 * 分塊重載守門攔下錯誤時 import() 會回 undefined＝正在整頁重新載入：等著就好；重載取消才算失敗。
 */
export async function loadCreateResume(
  load: () => Promise<CreateResume | undefined> = () => import('./create-resume'),
): Promise<CreateResume> {
  const m = await load();
  if (m) return m;
  // 動態取用（本來就在入口檔，不會另外下載）：靜態引用會讓打包把它拆成獨立的首頁預載檔。
  await (await import('@/core/chunk-reload')).waitForChunkReloadCancelled();
  throw new Error('create-resume unavailable');
}
