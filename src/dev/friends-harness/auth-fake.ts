// 截圖台：登入者固定是假 UID（store.ME），不碰 LIFF／Firebase Auth。
import { ME } from './store';

export * from '../../data/auth';

const USER = { uid: ME, displayName: '我自己', pictureUrl: null };

export async function getCurrentUser() {
  return USER;
}
export function getLastKnownAuthUid(): string {
  return ME;
}
export function onAuthChanged(cb: (user: typeof USER | null) => void): () => void {
  setTimeout(() => cb(USER), 0);
  return () => undefined;
}
