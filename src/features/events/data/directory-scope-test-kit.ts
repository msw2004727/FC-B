/** 測試用：真的名錄模組搭配假的登入者、Callable 與開關。 */
import { act } from '@testing-library/preact';
import type { MemberSearchScope } from '@/features/profile/data/member-search-scope';

export const kitUser = (uid: string, name: string, role = 'user') => ({ uid, name, displayName: name, pictureUrl: '', role });
export const allList = () => ({ users: [kitUser('s', '路人甲'), kitUser('f', '好友甲')], scope: 'all' as MemberSearchScope });
export const friendList = () => ({ users: [kitUser('f', '好友甲')], scope: 'connections' as MemberSearchScope });

export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

export async function tick(): Promise<void> {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}
