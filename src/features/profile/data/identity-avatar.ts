// 卡 1C：第二身份頭像上傳／清除。
// 照 A `firebase-crud.js#uploadSecondaryIdentityAvatar` + `_uploadImageWithRef` +
// `_normalizeStorageBucketName` + `clearSecondaryIdentityAvatar`。
//
// - `firebase/storage` 只動態 import，不進首屏。
// - Storage 路徑照 A：`images/users/{uid}/identities/secondary/avatar_{ms}`。
// - FC `storage.rules#isSecondaryIdentityUpload()` 只允許此路徑，且 delete 一律被拒，
//   所以「清除頭像」只呼叫 `commitSecondaryIdentityAvatar({ clear: true })`、不刪 Storage 檔。
// - bucket 依 `getStorageUploadTargets()` 順序嘗試；成功取 url / fullPath / bucket 後呼叫
//   `commitSecondaryIdentityAvatar`（三缺一就 throw，照 A）。

import { getStorageUploadTargets } from '@/data/storage';
import { commitSecondaryIdentityAvatar } from './profile-writes';

/** 照 A `_normalizeStorageBucketName`：去 `gs://` 前綴與結尾斜線。 */
export function normalizeStorageBucketName(value: string): string {
  return String(value || '')
    .trim()
    .replace(/^gs:\/\//i, '')
    .replace(/\/+$/g, '');
}

export const SECONDARY_AVATAR_ACCEPT =
  'image/jpeg,image/png,image/webp,image/heic,image/heif';
export const SECONDARY_AVATAR_MAX_BYTES = 5 * 1024 * 1024;

/** 照 A `_isAllowedImageFile`：MIME 或副檔名任一符合即可，含 HEIC／HEIF。 */
export function isAllowedSecondaryAvatarFile(file: {
  name?: string | null;
  type?: string | null;
}): boolean {
  const types = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
  const extensions = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'];
  const mime = String(file.type || '').toLowerCase();
  const ext = String(file.name || '').split('.').pop()?.toLowerCase() || '';
  return types.includes(mime) || extensions.includes(ext);
}

export interface UploadedAvatar {
  avatarUrl: string;
  avatarStoragePath: string;
  avatarStorageBucket: string;
}

/**
 * 照 A `_uploadImageWithRef`：依 bucket 順序嘗試上傳，回傳提交要用的三欄；三缺一 throw。
 * 主頭像與第二身份共用。`errors` 依序收每個 bucket 的失敗原因。
 */
export async function uploadAvatarDataUrl(
  fullPath: string,
  dataUrl: string,
  cacheControl: string,
  errors: unknown[] = [],
): Promise<UploadedAvatar> {
  if (!dataUrl) throw new Error('Missing dataUrl');

  const targets = await getStorageUploadTargets();
  if (targets.length === 0) throw new Error('Storage not initialized');

  const contentType = String(/^data:([^;,]+)/.exec(dataUrl)?.[1] || '').trim();
  const metadata: { cacheControl: string; contentType?: string } = { cacheControl };
  if (contentType) metadata.contentType = contentType;

  const { ref, uploadString, getDownloadURL } = await import('firebase/storage');

  for (const target of targets) {
    try {
      const storageRef = ref(target.service, fullPath);
      const snapshot = await uploadString(storageRef, dataUrl, 'data_url', metadata);
      const url = await getDownloadURL(snapshot.ref);
      const avatarStoragePath = snapshot.ref.fullPath;
      const bucket = normalizeStorageBucketName(
        target.bucket || snapshot.ref.bucket || '',
      );
      if (!url || !avatarStoragePath || !bucket) {
        throw new Error('Avatar upload metadata missing');
      }
      return { avatarUrl: url, avatarStoragePath, avatarStorageBucket: bucket };
    } catch (err) {
      errors.push(err);
    }
  }

  const lastError = errors[errors.length - 1];
  throw lastError instanceof Error ? lastError : new Error('Storage upload failed');
}

/** 照 A `uploadSecondaryIdentityAvatar`：上傳成功後 commit 三欄。 */
export async function uploadSecondaryIdentityAvatarDataUrl(
  uid: string,
  dataUrl: string,
  now: () => number = Date.now,
): Promise<string> {
  const safeUid = String(uid || '').trim();
  if (!safeUid) throw new Error('Missing current user uid');

  const uploaded = await uploadAvatarDataUrl(
    `images/users/${safeUid}/identities/secondary/avatar_${now()}`,
    dataUrl,
    'public, max-age=31536000',
  );
  await commitSecondaryIdentityAvatar(uploaded);
  return uploaded.avatarUrl;
}

/** 照 A `clearSecondaryIdentityAvatar`：只呼叫 Callable，不刪 Storage。 */
export async function clearSecondaryIdentityAvatar(): Promise<void> {
  await commitSecondaryIdentityAvatar({ clear: true });
}
