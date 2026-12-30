// 是不是用 Apple 建立的會員：只看登入憑證上由後端寫入的標記。讀不到一律當成不是。

import type { User } from 'firebase/auth';
import { useEffect, useState } from 'preact/hooks';

import { isIosApp } from '@/core/android-app';

import { getFirebase } from './firebase';

/** null＝讀不到。 */
async function readMark(user: User): Promise<boolean | null> {
  try {
    const { getIdTokenResult } = await import('firebase/auth');
    return (await getIdTokenResult(user)).claims['authSource'] === 'apple';
  } catch {
    return null;
  }
}

export async function isAppleUser(user: User): Promise<boolean> {
  return (await readMark(user)) === true;
}

/** 讀到過的結果；標記建立後不會變，再進頁面不必重讀。讀不到不記，下次再試。 */
let known: { uid: string; apple: boolean } | null = null;

/** 憑證過期又連不上時不讓畫面一直等。 */
const MARK_WAIT_MS = 3000;

async function loadMark(uid: string): Promise<boolean> {
  try {
    const user = (await getFirebase()).auth.currentUser;
    const apple = user?.uid === uid ? await readMark(user) : null;
    if (apple !== null) known = { uid, apple };
    return apple === true;
  } catch {
    return false;
  }
}

/** 畫面用：不在 iOS App 直接回否，什麼都不讀。 */
export async function isAppleMember(uid: string): Promise<boolean> {
  if (!isIosApp()) return false;
  if (known?.uid === uid) return known.apple;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), MARK_WAIT_MS); });
  return Promise.race([loadMark(uid), late]).finally(() => clearTimeout(timer));
}

function initialMark(uid: string): boolean | null {
  if (!isIosApp()) return false;
  return known?.uid === uid ? known.apple : null;
}

/** null＝還不知道（只會在 iOS App 內出現），這時先不畫只給某一種會員看的東西。 */
export function useAppleMember(uid: string): boolean | null {
  const [state, setState] = useState(() => ({ uid, apple: initialMark(uid) }));
  const apple = state.uid === uid ? state.apple : initialMark(uid);
  useEffect(() => {
    if (apple !== null) return undefined;
    let alive = true;
    void isAppleMember(uid).then((value) => { if (alive) setState({ uid, apple: value }); });
    return () => { alive = false; };
  }, [uid, apple]);
  return apple;
}
