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

/** 每次都重讀（no-store）：移除的網站下次進首頁或開頁就失效。不丟錯；讀不到回空清單。 */
export async function loadInAppHosts(): Promise<ReadonlySet<string>> {
  return (await readInAppHosts()) ?? NONE;
}

/** 同上，但讀不到回 null：後台要分得出「讀不到」和「沒核准」。 */
export async function readInAppHosts(): Promise<ReadonlySet<string> | null> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), IN_APP_HOSTS_TIMEOUT_MS);
  try {
    const res = await fetch('/runtime-config.json', { cache: 'no-store', credentials: 'same-origin', signal: abort.signal });
    if (!res.ok) return null;
    return parseInAppHosts(((await res.json()) as { inAppHosts?: unknown } | null)?.inAppHosts);
  } catch {
    return null;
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

interface InAppBanner { linkUrl?: string; inAppUrl?: string; _docId?: string }

/** 同意的網址和目前連結完全相同，而且網站在清單裡，才在 App 內開。 */
export function bannerInApp(banner: InAppBanner, hosts: ReadonlySet<string>): boolean {
  return !!banner.linkUrl && banner.inAppUrl === banner.linkUrl && canOpenInApp(banner.linkUrl, hosts);
}

/** 可以在 App 內開就換到站內頁並回 true；不行回 false，由呼叫端開外部。 */
export type OpenInApp = (banner: InAppBanner) => boolean;

/** 首頁輪播用：讀完清單才放進去，之前點一律開外部。整段放這裡，首頁少載一點。 */
export async function fill(ref: { current?: OpenInApp }, location: { route: (path: string) => void }): Promise<void> {
  const hosts = await loadInAppHosts();
  ref.current = (banner) => {
    const ok = bannerInApp(banner, hosts);
    // 網址只帶橫幅代號。
    if (ok) location.route(`/w/${banner._docId}`);
    return ok;
  };
}
