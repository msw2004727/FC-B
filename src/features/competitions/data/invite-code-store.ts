// 邀請代碼的本機記憶（站長 12-08：未使用的邀請要能再複製連結）。
// 後端只存雜湊、代碼只在 createInvite／rotateInvite 回傳一次，所以只能記在產生的那支裝置。
// localStorage 鍵 fcb:cpInvite:{cid}:{ivId}，值 {"c":代碼,"e":到期毫秒}。fcb: 前綴不和舊站 A 衝突。
// 代碼不得寫進 console、錯誤訊息、toast 或任何回報；這裡讀寫失敗一律安靜當沒有。
// 清理：人員頁讀回邀請清單後，這場不在 open 清單的（用掉、撤銷）刪掉；任何賽事已過期的也刪掉。
// 另一台裝置換新連結後這裡的代碼就舊了：有 codeHash 時比對 sha256，不符就刪，畫面改出「換新連結」。

const PREFIX = 'fcb:cpInvite:';
const CODE_RE = /^[A-Za-z0-9_-]{22}$/;
const HEX64_RE = /^[0-9a-f]{64}$/;

function store(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function keyOf(cid: string, ivId: string): string {
  return `${PREFIX}${cid}:${ivId}`;
}

interface Saved {
  c: string;
  e: number | null;
}

function parse(raw: string | null): Saved | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<Saved>;
    if (typeof value.c !== 'string' || !CODE_RE.test(value.c)) return null;
    const e = typeof value.e === 'number' && Number.isFinite(value.e) ? value.e : null;
    return { c: value.c, e };
  } catch {
    return null;
  }
}

export function rememberInviteCode(cid: string, ivId: string, code: string, expiresAt: number | null): void {
  if (!cid || !ivId || !CODE_RE.test(code)) return;
  try {
    store()?.setItem(keyOf(cid, ivId), JSON.stringify({ c: code, e: expiresAt }));
  } catch {
    // 無痕或滿了：這張邀請之後只能換新連結。
  }
}

export function forgetInviteCode(cid: string, ivId: string): void {
  try {
    store()?.removeItem(keyOf(cid, ivId));
  } catch {
    // 忽略
  }
}

/** 這張邀請在本機的代碼。形狀不對或已過期當沒有並刪掉。 */
export function recallInviteCode(cid: string, ivId: string, now: number): string | null {
  let raw: string | null = null;
  try {
    raw = store()?.getItem(keyOf(cid, ivId)) ?? null;
  } catch {
    return null;
  }
  if (raw == null) return null;
  const saved = parse(raw);
  if (!saved || (saved.e != null && saved.e <= now)) {
    forgetInviteCode(cid, ivId);
    return null;
  }
  return saved.c;
}

/** 這場不在 open 清單的鍵刪掉；所有賽事已過期或壞掉的鍵也刪掉。 */
export function pruneInviteCodes(cid: string, openIds: ReadonlySet<string>, now: number): void {
  const s = store();
  if (!s) return;
  try {
    const own = `${PREFIX}${cid}:`;
    const drop: string[] = [];
    for (let i = 0; i < s.length; i += 1) {
      const key = s.key(i);
      if (!key || !key.startsWith(PREFIX)) continue;
      if (key.startsWith(own) && !openIds.has(key.slice(own.length))) {
        drop.push(key);
        continue;
      }
      const saved = parse(s.getItem(key));
      if (!saved || (saved.e != null && saved.e <= now)) drop.push(key);
    }
    for (const key of drop) s.removeItem(key);
  } catch {
    // 忽略
  }
}

/** sha256(code) 是否等於文件上的 codeHash。沒有雜湊或瀏覽器不支援時回 null（無法判斷）。 */
export async function inviteCodeMatchesHash(code: string, codeHash: string | null): Promise<boolean | null> {
  if (!codeHash || !HEX64_RE.test(codeHash)) return null;
  const subtle = typeof crypto === 'undefined' ? undefined : crypto.subtle;
  if (!subtle) return null;
  try {
    const digest = await subtle.digest('SHA-256', new TextEncoder().encode(code));
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    return hex === codeHash;
  } catch {
    return null;
  }
}

/**
 * 人員頁用：回傳 open 邀請中本機有有效代碼的 ivId → 代碼。
 * 先清理，再逐張讀；雜湊比對不符（另一台裝置換過連結）就刪掉。
 */
export async function savedInviteCodes(
  cid: string,
  invites: readonly { id: string; status: string; codeHash?: string | null }[],
  now: number,
): Promise<Map<string, string>> {
  const open = invites.filter((row) => row.status === 'open');
  pruneInviteCodes(cid, new Set(open.map((row) => row.id)), now);
  const out = new Map<string, string>();
  for (const row of open) {
    const code = recallInviteCode(cid, row.id, now);
    if (!code) continue;
    const match = await inviteCodeMatchesHash(code, row.codeHash ?? null);
    if (match === false) {
      forgetInviteCode(cid, row.id);
      continue;
    }
    out.set(row.id, code);
  }
  return out;
}
