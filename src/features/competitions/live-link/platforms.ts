// 場次直播連結的平台登記表（站長 12-09）。後端 functions-cp/src/cp/live-platforms.ts 有同內容的一份，
// 加平台＝兩邊各加一筆，並在兩邊的對照測試補上同一組網址。
// 存進資料庫的只有 { p: 平台鍵, id: 已驗證的 ID }；畫面一律用這裡的樣板重組網址，
// 主辦貼的原始字串不會進 iframe 或連結（R-CODE-002）。

export type LivePlatformKey = 'youtube' | 'discord';

export interface LiveLink {
  p: LivePlatformKey;
  id: string;
}

export interface LivePlatform {
  key: LivePlatformKey;
  label: string;
  /** embed：站內彈窗播放；external：平台不允許嵌入，彈窗說明後開新視窗 */
  mode: 'embed' | 'external';
  hosts: readonly string[];
  parse: (u: URL) => string | null;
  idOk: (id: string) => boolean;
  embedUrl?: (id: string) => string;
  openUrl: (id: string) => string;
}

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const DISCORD_CODE = /^[A-Za-z0-9-]{2,32}$/;

function segs(u: URL): string[] {
  return u.pathname.split('/').filter(Boolean);
}

export const PLATFORMS: readonly LivePlatform[] = Object.freeze([
  {
    key: 'youtube',
    label: 'YouTube',
    mode: 'embed',
    hosts: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'],
    parse: (u) => {
      const seg = segs(u);
      if (u.hostname === 'youtu.be') return seg.length === 1 ? seg[0]! : null;
      if (seg.length === 1 && seg[0] === 'watch') return u.searchParams.get('v');
      if (seg.length === 2 && ['live', 'shorts', 'embed'].includes(seg[0]!)) return seg[1]!;
      return null;
    },
    idOk: (id) => YT_ID.test(id),
    // 隱私加強模式；靜音才能自動播放（Chrome、iOS 規定），playsinline 讓 iPhone 不強制全螢幕
    embedUrl: (id) => `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=1&playsinline=1&rel=0`,
    openUrl: (id) => `https://www.youtube.com/watch?v=${id}`,
  },
  {
    key: 'discord',
    label: 'Discord',
    mode: 'external',
    hosts: ['discord.gg', 'discord.com', 'www.discord.com'],
    parse: (u) => {
      const seg = segs(u);
      if (u.hostname === 'discord.gg') return seg.length === 1 ? seg[0]! : null;
      return seg.length === 2 && seg[0] === 'invite' ? seg[1]! : null;
    },
    idOk: (id) => DISCORD_CODE.test(id),
    openUrl: (id) => `https://discord.gg/${id}`,
  },
]);

export const LIVE_LINKS_MAX = PLATFORMS.length;
/** 與後端 functions-cp live-platforms.ts 的 LIVE_URL_MAX 相同。 */
export const LIVE_URL_MAX = 300;

export function platformOf(key: unknown): LivePlatform | null {
  return PLATFORMS.find((p) => p.key === key) ?? null;
}

/** 主辦貼的網址 → 已驗證連結；只收 https、無帳密、無埠號、網域完全相符。 */
export function parseLiveUrl(raw: string): LiveLink | null {
  if (raw.length > LIVE_URL_MAX * 2) return null;
  const s = raw.normalize('NFKC').trim();
  if (!s || s.length > LIVE_URL_MAX) return null;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase();
  const plat = PLATFORMS.find((p) => p.hosts.includes(host));
  if (!plat) return null;
  const id = plat.parse(u);
  return id && plat.idOk(id) ? { p: plat.key, id } : null;
}

/** 讀取端：資料庫來的值再驗一次，不合格、重複平台的丟掉。 */
export function liveLinksOf(raw: unknown): LiveLink[] {
  if (!Array.isArray(raw)) return [];
  const out: LiveLink[] = [];
  for (const x of raw.slice(0, LIVE_LINKS_MAX)) {
    if (!x || typeof x !== 'object') continue;
    const { p, id } = x as { p?: unknown; id?: unknown };
    const plat = platformOf(p);
    if (plat && typeof id === 'string' && plat.idOk(id) && !out.some((o) => o.p === plat.key)) out.push({ p: plat.key, id });
  }
  return out;
}

/** 回填主辦面板：把存的 { p, id } 轉回可讀網址。 */
export function liveLinkUrl(link: LiveLink): string {
  const plat = platformOf(link.p);
  return plat && plat.idOk(link.id) ? plat.openUrl(link.id) : '';
}
