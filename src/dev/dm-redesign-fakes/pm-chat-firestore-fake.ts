// 截圖台：PM_CHAT_ENABLED=true 時 DmDock 會換上 Firestore 版私訊群組 API；這裡沿用截圖台先掛好的記憶體版，不連 Firestore。
import { getPmChatApi, type PmChatApi } from '../../features/inbox/data/pm-chat-api';

export function createFirestorePmChatApi(_uid: string): PmChatApi {
  return getPmChatApi();
}
