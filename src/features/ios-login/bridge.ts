// iOS App 用 LINE SDK 登入後，把網站的登入憑證交進來的唯一入口。只在 iOS App 內載入（App.tsx）。
// App 只能從主頁框呼叫：begin 拿一次性票 → LINE 登入 → finish 交票與憑證。
// 票只用來確認「同一頁、同一次登入」，不是安全邊界。憑證、票與錯誤內容一律不記錄、不回傳。

type Reason = 'unavailable' | 'signed_in' | 'busy' | 'bad_ticket' | 'expired' | 'failed';
type BeginResult = { ok: true; ticket: string } | { ok: false; reason: Reason };
type FinishResult = { ok: true } | { ok: false; reason: Reason };

const SITE_ORIGIN = 'https://toosterx.com';
export const TICKET_TTL_MS = 6 * 60 * 1000;

let current: { ticket: string; generation: number; expiresAt: number } | null = null;

const inPlace = (): boolean => window.top === window && location.origin === SITE_ORIGIN;

function newTicket(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function begin(): Promise<BeginResult> {
  current = null;
  if (!inPlace()) return { ok: false, reason: 'unavailable' };
  try {
    const auth = await import('@/data/auth');
    const start = await auth.prepareAppSignIn();
    if (!start.ok) return start;
    // 用時間戳比對到期：切到 LINE 時網頁會暫停，計時器不可靠
    current = { ticket: newTicket(), generation: start.generation, expiresAt: Date.now() + TICKET_TTL_MS };
    return { ok: true, ticket: current.ticket };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}

async function finish(ticket: unknown, token: unknown): Promise<FinishResult> {
  // 任何等待之前先作廢票，不論成敗
  const held = current;
  current = null;
  if (!held || ticket !== held.ticket) return { ok: false, reason: 'bad_ticket' };
  if (Date.now() >= held.expiresAt) return { ok: false, reason: 'expired' };
  if (!inPlace()) return { ok: false, reason: 'unavailable' };
  if (typeof token !== 'string' || token === '') return { ok: false, reason: 'failed' };
  try {
    const auth = await import('@/data/auth');
    await auth.signInWithAppToken(token, held.generation);
    return { ok: true };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

export function installIosLogin(): void {
  Object.defineProperty(window, 'fcbIosLogin', { value: Object.freeze({ begin, finish }), configurable: true });
}
