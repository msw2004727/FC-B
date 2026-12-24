// 是不是用 Apple 建立的會員：只看登入憑證上由後端寫入的標記。讀不到一律當成不是。

import type { User } from 'firebase/auth';

export async function isAppleUser(user: User): Promise<boolean> {
  try {
    const { getIdTokenResult } = await import('firebase/auth');
    return (await getIdTokenResult(user)).claims['authSource'] === 'apple';
  } catch {
    return false;
  }
}
