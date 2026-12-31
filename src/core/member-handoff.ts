/**
 * 從一個後台頁帶一位會員到另一頁：只放在記憶體，取一次就沒了。
 * 不放網址、不落地；只給延遲載入的頁面 import。
 */
export type MemberHandoffTarget = 'restrict' | 'message';

const HANDOFF_TTL_MS = 30_000;

interface MemberHandoff {
  ownerUid: string;
  to: MemberHandoffTarget;
  uid: string;
}

let offered: (MemberHandoff & { at: number }) | null = null;

export function offerMember(handoff: MemberHandoff): void {
  offered = { ...handoff, at: Date.now() };
}

/** 不論成不成功都清掉；帳號不同、目的不同、超過 30 秒回 null。 */
export function takeMember(ownerUid: string, to: MemberHandoffTarget): string | null {
  const found = offered;
  offered = null;
  if (!found || found.ownerUid !== ownerUid || found.to !== to) return null;
  if (Date.now() - found.at > HANDOFF_TTL_MS) return null;
  return found.uid;
}
