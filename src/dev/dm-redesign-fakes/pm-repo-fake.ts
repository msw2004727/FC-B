// 截圖台：私訊訂閱換成固定資料；送出仍走原本的 sendPrivateMessage（callFn 已換成假的）。
import { MEI_CONVERSATION_ID, MEI_MESSAGES, MESSAGES, THREADS } from './data';

export * from '../../features/inbox/data/pm-repo';
import type { PmMessage, PmThread } from '../../features/inbox/data/pm-repo';

export function subscribeConversation(
  _uid: string,
  cid: string,
  onChange: (messages: PmMessage[]) => void,
): () => void {
  const list = cid === MEI_CONVERSATION_ID ? MEI_MESSAGES : MESSAGES;
  // ?slow=1：模擬後端慢，截「訊息載入中...」。
  const slow = new URLSearchParams(window.location.search).get('slow') === '1';
  const timer = setTimeout(() => onChange(list as PmMessage[]), slow ? 60000 : 30);
  return () => clearTimeout(timer);
}

export function subscribeThreads(_uid: string, onChange: (threads: PmThread[]) => void): () => void {
  const timer = setTimeout(() => onChange(THREADS as PmThread[]), 30);
  return () => clearTimeout(timer);
}

export async function markConversationRead(): Promise<{ readCount: number; hasMore: boolean }> {
  return { readCount: 0, hasMore: false };
}
