// 外連共用同一個分頁（視窗名稱 toosterx_external）。
// 必須在點擊事件裡同步呼叫，不能先 await，否則瀏覽器會擋彈窗。

import { isLikelyMiniAppUserAgent } from '@/data/login-redirect';
import { isIosApp } from './android-app';
import { markLeaving } from './leaving';

export const EXTERNAL_WINDOW_NAME = 'toosterx_external';

export interface ExternalLiffClient {
  isInClient: () => boolean;
  openWindow: (params: { url: string; external: boolean }) => void;
}

type LiffGetter = () => ExternalLiffClient | null;

let getLiff: LiffGetter = () => null;

/** LIFF 已初始化後由 liff-init 註冊。沒註冊或尚未完成時回 null，點擊路徑不 await。 */
export function setExternalLiffGetter(getter: LiffGetter): void {
  getLiff = getter;
}

function assignLocation(url: string): void {
  window.location.assign(url);
}

/** jsdom 的 location.assign 不可覆寫。測試換成這個；正式路徑仍是 window.location.assign。 */
let assignImpl: (url: string) => void = assignLocation;

export function _setLocationAssignForTest(fn: ((url: string) => void) | null): void {
  assignImpl = fn ?? assignLocation;
}

export function _resetOpenExternalForTest(): void {
  getLiff = () => null;
  assignImpl = assignLocation;
}

/** 同分頁整頁換頁：先標記離站，載入守門才不會把被取消的下載當成失敗。 */
function leaveTo(url: string): void {
  markLeaving();
  assignImpl(url);
}

function httpUrl(value: string): URL | null {
  try {
    const url = new URL(String(value ?? '').trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url;
  } catch {
    return null;
  }
}

/** line.me、*.line.me（含 liff.line.me、miniapp.line.me）、lin.ee。 */
function isLineOwnedHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'line.me' || host.endsWith('.line.me') || host === 'lin.ee';
}

/**
 * 在 hash 前接上 openExternalBrowser=1。
 * 不用 URLSearchParams：那會把 %20 編成 +、把 ?a 編成 ?a=。
 */
function addOpenExternalBrowser(href: string): string {
  const hashAt = href.indexOf('#');
  const beforeHash = hashAt === -1 ? href : href.slice(0, hashAt);
  const hash = hashAt === -1 ? '' : href.slice(hashAt);
  const joiner = beforeHash.includes('?') ? '&' : '?';
  return `${beforeHash}${joiner}openExternalBrowser=1${hash}`;
}

function lineUserAgent(): boolean {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent || '';
  return /\bLine\//i.test(ua);
}

function readLiff(): ExternalLiffClient | null {
  try {
    return getLiff();
  } catch {
    return null;
  }
}

function inMiniApp(liff: ExternalLiffClient): boolean {
  try {
    return liff.isInClient() === true;
  } catch {
    return false;
  }
}

/** 電腦瀏覽器。iPad 的 Safari 自稱 Mac，用觸控點分辨；LINE 內與 iPhone App 都不算。 */
export function isDesktopBrowser(): boolean {
  const ua = navigator.userAgent || '';
  if (isIosApp() || lineUserAgent() || /Android|Mobile/i.test(ua)) return false;
  if (/Macintosh/.test(ua)) return !(navigator.maxTouchPoints > 1);
  return /Windows NT|X11|CrOS/.test(ua);
}

/**
 * 另開站外網址；回 false＝確定被瀏覽器擋下。
 * iPhone App 會丟掉 window.open 的站外網址，改成同頁換頁：App 交給系統開並取消換頁，網頁留在原地。
 * 所以不標記離站，否則 10 秒內的檔案載入失敗與自動更新會被當成離站中。
 * 手機與 LINE 內開成功也可能回 null，只有電腦的 null 才算被擋。
 */
export function openWindow(url: string, name: string): boolean {
  if (isIosApp()) {
    assignImpl(url);
    return true;
  }
  // 不帶 noopener 特性字串，具名視窗才能重用；開完立刻清 opener。
  const opened = window.open(url, name);
  try {
    if (opened) opened.opener = null;
  } catch {
    // 跨來源時有些瀏覽器不允許寫 opener。開窗已經完成。
  }
  return opened !== null || !isDesktopBrowser();
}

function openNamed(url: string): void {
  openWindow(url, EXTERNAL_WINDOW_NAME);
}

/** 分享到 LINE。line.me/R/share 只支援手機，電腦會被轉到 LINE 官網，改用網頁版分享頁（連結另帶，文字裡不重複）。 */
export function lineShareUrl(text: string, url: string): string {
  if (!isDesktopBrowser()) return `https://line.me/R/share?text=${encodeURIComponent(text)}`;
  const words = text.replace(url, '').trim();
  return `https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(url)}&text=${encodeURIComponent(words)}`;
}

/** 已處理、非左鍵、或修飾鍵：留給瀏覽器（另開分頁、選取文字）。 */
export function shouldLeaveAnchorClick(event: {
  defaultPrevented?: boolean;
  button?: number;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}): boolean {
  return Boolean(
    event.defaultPrevented
    || event.button !== 0
    || event.ctrlKey
    || event.metaKey
    || event.shiftKey
    || event.altKey,
  );
}

/**
 * 只開 http(s)。其他協定什麼都不做。
 * LINE 自家網址留在 LINE：同分頁 assign，不加 openExternalBrowser、不呼叫 openWindow external。
 * 與目前頁面同源：站內頁，同分頁 assign，不當外連。
 * Mini App（LIFF 已初始化且 isInClient）走 liff.openWindow external；丟錯則退回一般開法。
 * LINE 內建瀏覽器、或還不能判斷是不是 Mini App：網址加 openExternalBrowser=1 後開具名視窗。
 * 一般瀏覽器：同一個具名視窗。iPhone App 見 openWindow。
 */
export function openExternal(url: string): void {
  const raw = String(url ?? '').trim();
  const parsed = httpUrl(raw);
  if (!parsed) return;

  // LINE 自家網址只在 LINE 裡（內建瀏覽器／Mini App）留在原層；一般瀏覽器照外連開共用分頁，不把本站換掉（Opus 複審 P2-1）。
  if ((isLineOwnedHost(parsed.hostname) && lineUserAgent()) || parsed.origin === location.origin) {
    leaveTo(raw);
    return;
  }

  const safe = parsed.href;
  const liff = readLiff();
  if (liff && inMiniApp(liff)) {
    try {
      liff.openWindow({ url: safe, external: true });
      return;
    } catch {
      openNamed(safe);
      return;
    }
  }

  // 尚未初始化時無法呼叫 isInClient，走 LINE 內建瀏覽器這條，不在點擊時 await init。
  if (lineUserAgent()) {
    openNamed(addOpenExternalBrowser(raw));
    return;
  }
  openNamed(safe);
}

/** http(s) 錨點改走 openExternal；line:、LINE 自家網址、同源連結不攔。修飾鍵與非左鍵保留瀏覽器另開。 */
export function openHttpAnchor(
  event: {
    preventDefault: () => void;
    defaultPrevented?: boolean;
    button?: number;
    ctrlKey?: boolean;
    metaKey?: boolean;
    shiftKey?: boolean;
    altKey?: boolean;
  },
  href: string,
): void {
  if (shouldLeaveAnchorClick(event)) return;
  const parsed = httpUrl(href);
  if (!parsed) return;
  if (parsed.origin === location.origin) return;
  if (isLineOwnedHost(parsed.hostname) && lineUserAgent()) {
    // 留給瀏覽器自己同分頁換頁，但要先標記離站。同源連結由路由接手，不標記。
    markLeaving();
    return;
  }
  event.preventDefault();
  openExternal(href);
}

function staticPageInNewTab(): boolean {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent || '';
  if (isLikelyMiniAppUserAgent(ua)) return true;
  try {
    if (
      typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(display-mode: standalone)').matches
    ) {
      return true;
    }
  } catch {
    /* ignore */
  }
  try {
    const nav = navigator as Navigator & { standalone?: boolean };
    if (nav.standalone === true) return true;
  } catch {
    /* ignore */
  }
  return false;
}

/**
 * 說明書、角色說明、隱私、條款。
 * Mini App 或 PWA 全螢幕沒有站內返回，維持另開；其他環境整頁過去。
 */
export function openStaticPage(path: string): void {
  if (staticPageInNewTab()) {
    window.open(path, '_blank', 'noopener,noreferrer');
    return;
  }
  leaveTo(path);
}
