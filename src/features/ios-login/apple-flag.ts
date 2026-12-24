// 登入框要不要顯示 Apple 登入。App 沒有 toosterxAppleLogin 就不顯示，也不讀設定。
// 開關是 public/runtime-config.json 的 iosAppleLogin：讀到不是 true 就不顯示。
// 讀取失敗時照樣顯示、下次再讀（後端仍會擋），免得一次斷網就讓 Apple 會員找不到登入鈕。

export const APPLE_FLAG_TIMEOUT_MS = 5000;

/** null＝還沒讀過。 */
let shown: boolean | null = null;
/** 讀成功過，這一頁不再讀。 */
let settled = false;
/** 後端說沒開：這一頁都不顯示。 */
let paused = false;
let reading: Promise<void> | null = null;
const listeners = new Set<() => void>();

export interface AppleHandler { postMessage(message: { type: 'apple' }): Promise<unknown> }

export function appleHandler(): AppleHandler | null {
  const handler = (window as { webkit?: { messageHandlers?: { toosterxAppleLogin?: AppleHandler } } })
    .webkit?.messageHandlers?.toosterxAppleLogin;
  return typeof handler?.postMessage === 'function' ? handler : null;
}

export const isAppleOffered = (): boolean => !paused && shown === true && appleHandler() !== null;

export function subscribeAppleFlag(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function changed(): void {
  for (const listener of listeners) listener();
}

async function read(): Promise<void> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), APPLE_FLAG_TIMEOUT_MS);
  try {
    const res = await fetch('/runtime-config.json', { cache: 'no-store', credentials: 'same-origin', signal: abort.signal });
    if (!res.ok) throw new Error('runtime-config');
    shown = ((await res.json()) as { iosAppleLogin?: unknown } | null)?.iosAppleLogin === true;
    settled = true;
  } catch {
    shown = true;
  } finally {
    clearTimeout(timer);
  }
}

/** App 啟動時與每次開登入框時呼叫；讀成功過就不再讀。 */
export function loadAppleFlag(): Promise<void> {
  if (settled || paused || !appleHandler()) return Promise.resolve();
  reading ??= read().then(() => {
    reading = null;
    changed();
  });
  return reading;
}

export function pauseApple(): void {
  paused = true;
  changed();
}
