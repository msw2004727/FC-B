/**
 * 活動詳情與報名名單的讀取層。
 *
 * 契約重點：
 *  - R-ID-010：先解析 publicId（先 `events/{id}`，再 `where('id','==',id)`）。
 *    解析時已讀到的文件直接沿用，不再對同一份活動文件 getDoc 第二次。子集合一律以 docId 為父路徑。
 *  - `id`（public eventId）與 `_docId`（Firestore docId）可能不同（R-ID-008 舊資料），
 *    本層同時回傳兩者，顯示與比對用 `event.id`，路徑用 `eventDocId`。
 *  - 只讀 `events/{docId}` 與 `events/{docId}/registrations`；不做 collectionGroup、不 fallback root。
 */

import { getFirebase } from '@/data/firebase';
import { registrations, resolveEventDocSnapshot } from '@/data/paths';
import { isReviewerMode, readReviewerUid } from '@/data/reviewer-mode';

import type { EventDoc, RegistrationDoc } from './types';

export interface LoadedEventDetail {
  /** Firestore 文件內容；`_docId` 已補上實際 docId。 */
  event: EventDoc;
  /** Firestore 實際 docId（子集合父路徑用）。 */
  eventDocId: string;
}

/**
 * 依 public eventId 載入活動詳情。
 *
 * 公開讀取：活動文件 Rules 是 `allow read: if true`。解析在 `resolveEventDocSnapshot`，
 * 只取 app＋firestore，不讀報名子集合。
 *
 * @returns `null` 表示 publicId 無法解析（直接文件與 where 都沒有）。
 */
export async function loadEventDetail(publicId: string): Promise<LoadedEventDetail | null> {
  const resolved = await resolveEventDocSnapshot(publicId);
  if (resolved === null) return null;

  const data = resolved.data as EventDoc;
  return {
    event: { ...data, _docId: resolved.docId },
    eventDocId: resolved.docId,
  };
}

/**
 * 讀取 `events/{docId}/registrations` 子集合。
 *
 * 只讀子集合，不做 root fallback（R-REG-014）。
 * Rules 是 `allow read: if isAuth()`（子集合與根集合同條件）。
 * 要等完整 Firebase context（auth 已註冊）再查；只拿 app＋firestore 會在憑證還沒附上時變成權限錯誤。
 * 因此維持 `getFirebase()`。
 * 審查帳號（3b D6，顧問 §3.1786）：Rules 只放行 userId 等於自己的報名，整場查詢會被拒，
 * 所以只查本人那幾筆（名單只會有自己）；一般使用者的查詢不變。
 */
export async function loadEventRegistrations(eventDocId: string): Promise<RegistrationDoc[]> {
  const [{ collection, getDocs, query, where }, ctx] = await Promise.all([
    import('firebase/firestore'),
    getFirebase(),
  ]);

  const ref = collection(ctx.db, registrations(eventDocId));
  const reviewerUid = isReviewerMode() ? readReviewerUid() : null;
  const snap = await getDocs(reviewerUid === null ? query(ref) : query(ref, where('userId', '==', reviewerUid)));
  const out: RegistrationDoc[] = [];
  snap.forEach((child) => {
    const data = child.data() as RegistrationDoc;
    out.push({ ...data, _docId: child.id });
  });
  return out;
}
