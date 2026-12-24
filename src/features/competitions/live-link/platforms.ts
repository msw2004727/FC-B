// 場次直播連結的平台登記表（站長 12-09）。後端 functions-cp/src/cp/live-platforms.ts 有同內容的一份，
// 加平台＝兩邊各加一筆，並在兩邊的對照測試補上同一組網址。
// 存進資料庫的只有 { p: 平台鍵, id: 已驗證的 ID }；畫面一律用這裡的樣板重組網址，
// 主辦貼的原始字串不會進 iframe 或連結（R-CODE-002）。

export type LivePlatformKey = 'youtube' | 'discord' | 'xbotgo';

export interface LiveLink {
  p: LivePlatformKey;
  id: string;
  /** 主辦填的名稱（選填，最多 LINK_NAME_MAX 字）。 */
  n?: string;
}

/** 摘要 lv：每個平台只放第一個連結；c＝該平台的數量（2 個以上才有）。 */
export interface SummaryLiveLink {
  p: LivePlatformKey;
  id: string;
  c?: number;
}

/** 精華（場次文件 hl）：只收 YouTube。 */
export interface HighlightItem {
  id: string;
  n?: string;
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
  /** 嵌入網址會靜音自動播放（彈窗顯示「已靜音」提示） */
  muted?: boolean;
  openUrl: (id: string) => string;
}

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const DISCORD_CODE = /^[A-Za-z0-9-]{2,32}$/;
// XbotGo 短網址 s.xbotgo.com/j/<code>：範例 t16k6j 為 6 碼英數，代碼分大小寫（改大寫會轉到錯誤頁），
// 未見 - 或 _；放寬到 4～16 碼留給日後加長。cloud.xbotgo.net 長網址帶 userId 等參數，不收。
const XBOTGO_CODE = /^[A-Za-z0-9]{4,16}$/;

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
    muted: true,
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
  {
    // 站長 12-13 選站內播放：短網址 302 到 cloud.xbotgo.net/live，兩層都沒有 X-Frame-Options／CSP，無頭 Chromium 實測可嵌入
    key: 'xbotgo',
    label: 'XbotGo',
    mode: 'embed',
    hosts: ['s.xbotgo.com'],
    parse: (u) => {
      const seg = segs(u);
      return seg.length === 2 && seg[0] === 'j' ? seg[1]! : null;
    },
    idOk: (id) => XBOTGO_CODE.test(id),
    embedUrl: (id) => `https://s.xbotgo.com/j/${id}`,
    openUrl: (id) => `https://s.xbotgo.com/j/${id}`,
  },
]);

// 上限與後端 functions-cp live-platforms.ts 相同。
export const LIVE_LINKS_MAX = 10;
export const HIGHLIGHTS_MAX = 12;
export const LINK_NAME_MAX = 20;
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

/** 主辦貼的精華網址：同一套解析，只收 YouTube。 */
export function parseHighlightUrl(raw: string): LiveLink | null {
  const link = parseLiveUrl(raw);
  return link?.p === 'youtube' ? link : null;
}

/** 精華的嵌入網址：使用者點了才載，所以自動播放、不靜音。 */
export function highlightEmbedUrl(id: string): string {
  return `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0`;
}

/** YouTube 封面固定樣板（只用驗過的 ID 組）。 */
export function ytCover(id: string): string {
  return `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
}

function storedName(raw: unknown): { n?: string } {
  return typeof raw === 'string' && raw !== '' && [...raw].length <= LINK_NAME_MAX ? { n: raw } : {};
}

function validLink(x: unknown): LiveLink | null {
  if (!x || typeof x !== 'object') return null;
  const { p, id } = x as { p?: unknown; id?: unknown };
  const plat = platformOf(p);
  return plat && typeof id === 'string' && plat.idOk(id) ? { p: plat.key, id } : null;
}

/**
 * 讀取端（場次文件 live）：資料庫來的值再驗一次，不合格、同平台同 ID 重複的丟掉。
 * 同平台可多筆。結果要和後端 storedLiveLinks 一致，它是主辦儲存時 expected 的比對對象。
 */
export function liveLinksOf(raw: unknown): LiveLink[] {
  if (!Array.isArray(raw)) return [];
  const out: LiveLink[] = [];
  for (const x of raw.slice(0, LIVE_LINKS_MAX)) {
    const link = validLink(x);
    if (link && !out.some((o) => o.p === link.p && o.id === link.id)) out.push({ ...link, ...storedName((x as { n?: unknown }).n) });
  }
  return out;
}

/** 讀取端（摘要 lv）：每平台一筆；c 只在 2～10 的整數時帶。舊前端只挑 p、id，多一個 c 不影響。 */
export function summaryLiveOf(raw: unknown): SummaryLiveLink[] {
  if (!Array.isArray(raw)) return [];
  const out: SummaryLiveLink[] = [];
  for (const x of raw.slice(0, LIVE_LINKS_MAX)) {
    const link = validLink(x);
    if (!link || out.some((o) => o.p === link.p)) continue;
    const c = (x as { c?: unknown }).c;
    out.push(typeof c === 'number' && Number.isInteger(c) && c >= 2 ? { ...link, c: Math.min(c, LIVE_LINKS_MAX) } : link);
  }
  return out;
}

/** 讀取端（場次文件 hl）。 */
export function highlightsOf(raw: unknown): HighlightItem[] {
  if (!Array.isArray(raw)) return [];
  const out: HighlightItem[] = [];
  const ok = platformOf('youtube')!.idOk;
  for (const x of raw.slice(0, HIGHLIGHTS_MAX)) {
    if (!x || typeof x !== 'object') continue;
    const { id, n } = x as { id?: unknown; n?: unknown };
    if (typeof id === 'string' && ok(id) && !out.some((o) => o.id === id)) out.push({ id, ...storedName(n) });
  }
  return out;
}

/** 摘要 hn：沒有精華就是 0。 */
export function highlightCountOf(raw: unknown): number {
  return typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? Math.min(raw, HIGHLIGHTS_MAX) : 0;
}

export const FAN_LIVE_MAX = 20;

/** 觀眾直播數量（場次 fan、摘要 fn）：沒有或型別不對就是 0。 */
export function fanCountOf(raw: unknown): number {
  return typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? Math.min(raw, FAN_LIVE_MAX) : 0;
}

/** 回填主辦面板：把存的 { p, id } 轉回可讀網址。 */
export function liveLinkUrl(link: LiveLink): string {
  const plat = platformOf(link.p);
  return plat && plat.idOk(link.id) ? plat.openUrl(link.id) : '';
}
