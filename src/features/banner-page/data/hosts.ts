// 橫幅可以在 App 內開啟的網站清單：public/runtime-config.json 的 inAppHosts，寫完整主機名、逐字比對。
// 讀不到、格式錯、不在清單一律當成沒核准，照舊開外部瀏覽器。
// 同一份清單在建置時寫進 CSP 的 frame-src（vite.config.ts）。

export const IN_APP_HOSTS_TIMEOUT_MS = 5000;
const HOST = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const NONE: ReadonlySet<string> = new Set();

export function parseInAppHosts(raw: unknown): ReadonlySet<string> {
  if (!Array.isArray(raw) || !raw.every((host) => typeof host === 'string' && HOST.test(host) && !isOwnHost(host))) return NONE;
  return new Set(raw as string[]);
}

export function isOwnHost(host: string): boolean {
  return host === location.hostname || /(^|\.)(toosterx\.com|pages\.dev)$/.test(host);
}

/** 每次都重讀（no-store）：移除的網站下次進首頁或開頁就失效。不丟錯。 */
export async function loadInAppHosts(): Promise<ReadonlySet<string>> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), IN_APP_HOSTS_TIMEOUT_MS);
  try {
    const res = await fetch('/runtime-config.json', { cache: 'no-store', credentials: 'same-origin', signal: abort.signal });
    if (!res.ok) return NONE;
    return parseInAppHosts(((await res.json()) as { inAppHosts?: unknown } | null)?.inAppHosts);
  } catch {
    return NONE;
  } finally {
    clearTimeout(timer);
  }
}

/** 只收 https、預設埠、不帶帳密，主機名逐字相同。 */
export function canOpenInApp(url: string, hosts: ReadonlySet<string>): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  return u.protocol === 'https:' && !u.username && !u.password && !u.port && hosts.has(u.hostname) && !isOwnHost(u.hostname);
}
