import { getStorageUploadTargets } from '@/data/storage';
import { lt } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';
import type { EventImageVariants } from './event-create';

export const DEFAULT_EVENT_COVER_URL =
  'https://toosterx.com/LOGO/Nocoverimage%20set.png';

/** 新建活動沒上傳圖片時用的封面（站長 12-30 附圖，8:3）。俱樂部與舊活動仍用上面那張。 */
export const NEW_EVENT_COVER_PATH = '/LOGO/event-default-cover.jpg';

/** 照 A _uploadImage：依 bucket 順序上傳，全部失敗時提示並回 null。 */
export async function uploadImageDataUrl(
  dataUrl: string,
  path: string,
  now: () => number = Date.now,
): Promise<string | null> {
  try {
    const [{ ref, uploadString, getDownloadURL }, targets] = await Promise.all([
      import('firebase/storage'),
      getStorageUploadTargets(),
    ]);
    const metadata: { cacheControl: string; contentType?: string } = {
      cacheControl: 'public, max-age=31536000',
    };
    const contentType = /^data:([^;,]+)/.exec(dataUrl)?.[1]?.trim();
    if (contentType) metadata.contentType = contentType;

    for (const target of targets) {
      try {
        const imageRef = ref(target.service, `images/${path}_${now()}`);
        const snapshot = await uploadString(imageRef, dataUrl, 'data_url', metadata);
        return await getDownloadURL(snapshot.ref);
      } catch {
        // 照 A _uploadImage：目前 bucket 失敗後試下一個。
      }
    }
  } catch {
    // 照 A _uploadImage：SDK／初始化錯誤同樣回 null。
  }

  toast.show({
    message: lt('圖片上傳失敗，請稍後重試', '圖片上傳失敗，請稍後重試'),
    tone: 'error',
  });
  return null;
}

/**
 * 列表小圖整段（產生＋上傳＋換 bucket）的時限。沿用賽事封面 cover-upload.ts 的自計時做法：
 * 不改 SDK 的 maxUploadRetryTime（設在共用的 FirebaseStorage instance 上，預設約 10 分鐘，改了會影響全站上傳），
 * 改用 Promise.race 自己計時。小圖用可取消的 uploadBytesResumable，逾時就 cancel，不在背景繼續傳。
 */
export const LIST_THUMB_TIMEOUT_MS = 8_000;

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

type ListThumbResult = Pick<EventImageVariants, 'list' | 'listOf'> | undefined;

/**
 * 列表小圖（縮圖 B 案）：封面上傳成功後，從同一張裁好的封面產生 144×144 小圖並上傳。
 * 回傳 { list, listOf }（listOf = 這張小圖對應的封面網址，讀取端核對用）。
 * 任何一步失敗或超過 LIST_THUMB_TIMEOUT_MS 都回 undefined，不提示、不擋送出。
 */
async function uploadEventListThumb(
  eventId: string,
  coverDataUrl: string,
  coverUrl: string,
): Promise<ListThumbResult> {
  let expired = false;
  let task: { cancel(): boolean } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      expired = true;
      task?.cancel();
      resolve(undefined);
    }, LIST_THUMB_TIMEOUT_MS);
  });

  const run = async (): Promise<ListThumbResult> => {
    const { makeListThumb } = await import('./event-list-thumb');
    const thumb = await makeListThumb(coverDataUrl);
    if (expired) return undefined;
    const [{ ref, uploadBytesResumable, getDownloadURL }, targets] = await Promise.all([
      import('firebase/storage'),
      getStorageUploadTargets(),
    ]);
    const contentType = /^data:([^;,]+)/.exec(thumb)?.[1]?.trim();
    const metadata = { cacheControl: 'public, max-age=31536000', ...(contentType ? { contentType } : {}) };
    const bytes = dataUrlToBytes(thumb);
    for (const target of targets) {
      // 逾時後不再開下一個 bucket。
      if (expired) return undefined;
      try {
        const upload = uploadBytesResumable(
          ref(target.service, `images/events/${eventId}_list_${Date.now()}`),
          bytes,
          metadata,
        );
        task = upload;
        const snapshot = await upload;
        task = null;
        if (expired) return undefined;
        const list = await getDownloadURL(snapshot.ref);
        return expired ? undefined : { list, listOf: coverUrl };
      } catch {
        // 這個 bucket 失敗（含逾時取消）就試下一個；逾時後由迴圈開頭結束。
        task = null;
      }
    }
    return undefined;
  };

  try {
    return await Promise.race([run(), deadline]);
  } catch {
    // 小圖產生或載入失敗：靜默略過，列表照舊用封面。
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 照 A _uploadEventImageVariants，只保留 cover 與 homeNext；
 * 新站另外在 cover 這次上傳成功後補 list／listOf（依序：封面成功才產生小圖，不留無用檔）。
 */
export async function uploadEventImageVariants(
  eventId: string,
  variants: EventImageVariants | undefined,
): Promise<EventImageVariants | undefined> {
  if (!variants) return undefined;
  const uploaded: EventImageVariants = {};

  for (const key of ['cover', 'homeNext'] as const) {
    const value = variants[key];
    if (!value) continue;
    if (value.startsWith('data:')) {
      const url = await uploadImageDataUrl(value, `events/${eventId}_${key}`);
      if (url) uploaded[key] = url;
    } else {
      uploaded[key] = value;
    }
  }

  const coverSource = variants.cover;
  if (coverSource?.startsWith('data:') && uploaded.cover) {
    const thumb = await uploadEventListThumb(eventId, coverSource, uploaded.cover);
    if (thumb) Object.assign(uploaded, thumb);
  }

  return uploaded.cover || uploaded.homeNext ? uploaded : undefined;
}

/** 照 A handleCreateEvent：cover → 現有主圖 → homeNext。 */
export function pickEventImage(
  image: string,
  variants: EventImageVariants | undefined,
): string {
  return variants?.cover || image || variants?.homeNext || '';
}

/**
 * 照 A _resolveEventCoverImage。
 * 刻意偏離 A：不用 document.baseURI，避免 next 子網域收掉後壞圖。
 */
export function resolveEventCoverImage(image: string): string {
  return image.trim() || `https://toosterx.com${NEW_EVENT_COVER_PATH}`;
}
