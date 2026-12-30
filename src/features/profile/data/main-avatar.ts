// 主頭像上傳／清除（只有 Apple 會員的個人頁會用）。會員文件由後端寫入，這裡不直寫。
// 先上傳到 `images/users/{uid}/identities/main/avatar_{ms}`，再把三欄交給後端核對並生效。

import { callFn } from '@/data/callables';
import { getFirebase } from '@/data/firebase';
import { uploadAvatarDataUrl, type UploadedAvatar } from './identity-avatar';
import { peekOwn, rememberOwn } from './own-profile-memory';
import { patchViewer } from './viewer';

export const MAIN_AVATAR_MAX_BYTES = 20 * 1024 * 1024;

/** 換過新的登入憑證後，每個 bucket 仍拒絕：要請本人重新登入。 */
export class AvatarReloginError extends Error {}

function isDenied(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'storage/unauthorized';
}

async function uploadOnce(uid: string, dataUrl: string): Promise<UploadedAvatar | 'denied'> {
  const errors: unknown[] = [];
  try {
    return await uploadAvatarDataUrl(
      `images/users/${uid}/identities/main/avatar_${Date.now()}`,
      dataUrl,
      'public, max-age=86400',
      errors,
    );
  } catch (error) {
    if (errors.length > 0 && errors.every(isDenied)) return 'denied';
    throw error;
  }
}

async function refreshSignIn(uid: string): Promise<void> {
  const user = (await getFirebase()).auth.currentUser;
  if (user?.uid !== uid) throw new Error('[main-avatar] signed-in user changed');
  await user.getIdToken(true);
}

/** 換掉手上的本人資料；離開個人頁後才完成時，再進來先畫的也要是新頭像。 */
function applySaved(uid: string, pictureUrl: string): void {
  const own = peekOwn(uid, 'profile');
  if (own) rememberOwn(uid, 'profile', { ...own.value, pictureUrl });
  patchViewer(uid, { pictureUrl });
}

/** 回傳後端存好的網址。手上的本人資料在回傳前就換好，接著送出的留言才會和會員文件一致。 */
export async function uploadMainAvatarDataUrl(uid: string, dataUrl: string): Promise<string> {
  if (!uid) throw new Error('[main-avatar] uid is required');
  let uploaded = await uploadOnce(uid, dataUrl);
  if (uploaded === 'denied') {
    await refreshSignIn(uid);
    uploaded = await uploadOnce(uid, dataUrl);
  }
  if (uploaded === 'denied') throw new AvatarReloginError('[main-avatar] upload denied');
  const { avatarUrl } = await callFn('commitMainIdentityAvatar', uploaded);
  applySaved(uid, avatarUrl);
  return avatarUrl;
}

export async function clearMainAvatar(uid: string): Promise<void> {
  await callFn('commitMainIdentityAvatar', { clear: true });
  applySaved(uid, '');
}
