import { getFirebase } from '@/data/firebase';
import { pickSignupGate, type SignupGateData } from './signup-gate';

/**
 * 報名主按鈕需要的使用者個人資料。
 * 照 A `ApiService.getCurrentUser()` 讀 users/{uid}（B 使用者文件 ID == uid）。
 */
export interface SignupProfile {
  /** users/{uid}.gender，非字串視為 '' */
  gender: string;
  /** users/{uid}.birthday，非字串視為 '' */
  birthday: string;
  /** users/{uid}.exp，非有限數字視為 0（ASSUMPTION: A 有 `user.points` fallback，本單只讀 exp） */
  exp: number;
  /** users/{uid}.lineNotify?.bound === true */
  lineNotifyBound: boolean;
  /**
   * 報名資料門檻要看的原始欄位（未正規化，與伺服器看同一份）。
   * 文件不存在、讀取失敗或舊呼叫端省略時沒有這欄：不擋，交給伺服器裁定。
   */
  gate?: SignupGateData;
}

/**
 * 讀 users/{uid}；文件不存在回空值物件；讀取失敗 reject。
 * Firestore 動態載入照 `companions.ts` 寫法。
 */
export async function loadSignupProfile(uid: string): Promise<SignupProfile> {
  const empty: SignupProfile = { gender: '', birthday: '', exp: 0, lineNotifyBound: false };
  const [{ doc, getDoc }, { db }] = await Promise.all([
    import('firebase/firestore'),
    getFirebase(),
  ]);
  const snapshot = await getDoc(doc(db, 'users', uid));
  if (!snapshot.exists()) return empty;
  const raw: unknown = snapshot.data();
  if (!raw || typeof raw !== 'object') return empty;
  const data = raw as Record<string, unknown>;

  const gender = typeof data.gender === 'string' ? data.gender : '';
  const birthday = typeof data.birthday === 'string' ? data.birthday : '';
  const rawExp = data.exp;
  const exp = typeof rawExp === 'number' && Number.isFinite(rawExp) ? rawExp : 0;

  const lineNotify = data.lineNotify;
  const lineNotifyBound =
    !!lineNotify
    && typeof lineNotify === 'object'
    && 'bound' in lineNotify
    && (lineNotify as { bound?: unknown }).bound === true;

  return { gender, birthday, exp, lineNotifyBound, gate: pickSignupGate(data) };
}
