/**
 * 活動取消或刪除成功後，讓列表馬上對得上（顧問 §3.2705）。
 * 活動列表、首頁、俱樂部頁共用 events-repo，30 秒內會沿用上一份進行中清單，畫面也會先畫上次的資料；
 * 不處理的話，剛取消的活動回到列表仍是「開放中」，還可能和「已取消」那筆同時出現。
 * 只由取消、刪除流程延後載入，不進首頁入口。
 */
import { EVENTS_SNAPSHOT_STORAGE_KEY } from './events-snapshot-cache';
import type { EventDoc } from './types';
import { takeLastEvents } from './use-events';

function patch(events: EventDoc[], docId: string, outcome: 'cancelled' | 'deleted'): void {
  const index = events.findIndex(event => event._docId === docId);
  if (index < 0) return;
  if (outcome === 'deleted') events.splice(index, 1);
  else events[index] = { ...events[index]!, status: 'cancelled' };
}

/** 伺服器已經成功，這裡出任何錯都不可讓取消或刪除看起來失敗，所以整段不往外丟。 */
export async function syncEventLists(docId: string, outcome: 'cancelled' | 'deleted'): Promise<void> {
  try {
    // events-repo 只能動態載入；靜態 import 會讓打包把它併進首頁入口。
    (await import('./events-repo')).getEventsRepo().dropEvent(docId);
    const shown = takeLastEvents();
    if (shown) patch(shown, docId, outcome);
    const stored = JSON.parse(localStorage.getItem(EVENTS_SNAPSHOT_STORAGE_KEY) ?? 'null') as { events?: EventDoc[] } | null;
    if (!stored || !Array.isArray(stored.events)) return;
    patch(stored.events, docId, outcome);
    // 只改這一場；儲存時間與帳號照舊，不可讓舊快照看起來比較新。
    localStorage.setItem(EVENTS_SNAPSHOT_STORAGE_KEY, JSON.stringify(stored));
  } catch {
    /* 略過，伺服器資料回來就會換掉 */
  }
}
