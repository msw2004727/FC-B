// M-052：新版本更新提示與安全重載（照 A `app.js:1148-1272`）
// - 檢查彈窗開啟、表單輸入編輯中、非安全主頁等狀態
// - 不安全時不自動重載，改顯示 A 的 `#sw-reload-deferred-prompt`（「有新版本可用／現在更新／稍後」）
// - 視覺特效在 update-prompt-fx（動態 import）。載入失敗改由 index.html 內嵌段（scripts/boot-guard.js 的 window.__fcbBar）套同一個外觀；
//   那段也沒有時才留這份最簡外觀，不得讓提示框消失。
// - UPD-3P 方案乙（站長 2026-11-12 選定）：底部單行停靠在導覽列上方，沒有說明行；顯示期間 body 加
//   `fcb-update-open`，主內容底部空白與吐司一起上推（app-shell.css、toast-host.css）。
//   取代：原本離底 72px、兩行加按鈕列，蓋住活動詳情的報名鈕與最後一段內容。

import { t } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';
import { isRouteLoadPending } from './route-load-pending';
import { isSubmitting } from './submit-guard';

const SAFE_PATHS = new Set(['/', '/activities', '/teams', '/profile']);
/**
 * 只給 chunk 載入失敗路徑：路由還在載入時重載一次最可靠。活動詳情（顧問 §3.255 C′；id 形狀同 share-link PUBLIC_ID），
 * 加上逐頁列出、完整比對的六頁（顧問 2026-12-28；取代：只有活動詳情，其他頁缺檔要自己按重新載入）。
 * 不放簽到、刪除帳號、登入與其他後台頁；不可改成前綴比對。
 */
const CHUNK_RELOAD_EXTRA_PATH = /^\/(events\/[A-Za-z0-9_-]{1,120}|tournaments|my-activities|inbox|profile\/qr|team-manage|admin\/roles)$/;

const MODAL_OPEN_SELECTOR = [
  '.modal.open',
  '.modal-overlay.open',
  '#modal-overlay.open',
  '#app-confirm-modal.open',
  '#uid-qr-modal.open',
  '#scan-result-modal.open',
  '#scan-family-modal.open',
  '#mobile-line-login-hint-modal.open',
  '#pwa-android-modal.open',
  '#pwa-ios-modal.open',
  '.pwa-modal-overlay.open',
  '.pwa-modal-overlay.show',
  '.pwa-modal-overlay.visible',
  '#create-event-type-sheet',
  '.edu-session-form-overlay',
  '.edu-cp-form-v2',
  '.ui-modal-backdrop',
  '[role="dialog"][aria-modal="true"]',
  '[role="alertdialog"][aria-modal="true"]',
].join(',');

export interface ReloadSafetyDecision {
  safe: boolean;
  reason?: string;
}

export interface ReloadSafetyOptions {
  ignoreModalSafety?: boolean;
  ignorePageSafety?: boolean;
  doc?: Document | null;
  currentPath?: string;
  /** chunk 載入失敗路徑專用：CHUNK_RELOAD_EXTRA_PATH 也算安全頁。SW 更新路徑不得帶這個選項。 */
  chunkFailure?: boolean;
}

/** 照 A `_canSafelyReloadForSwUpdate`（`app.js:1140-1200`）檢查目前是否可安全重載。 */
export function evaluateReloadSafety(options: ReloadSafetyOptions = {}): ReloadSafetyDecision {
  const doc = options.doc !== undefined
    ? options.doc
    : typeof document !== 'undefined'
      ? document
      : null;

  if (!doc) return { safe: true };

  if (doc.body?.classList?.contains('image-cropper-open')) {
    return { safe: false, reason: 'image-cropper-open' };
  }

  if (!options.ignoreModalSafety) {
    const uidQrModal = doc.getElementById('uid-qr-modal');
    if (uidQrModal && uidQrModal.style?.display && uidQrModal.style.display !== 'none') {
      return { safe: false, reason: 'modal-open' };
    }
    // 收合的面板可能常駐在畫面外（私訊抽屜），外層標 aria-hidden，不算開著；開著的彈窗遮罩自己也會標，所以只看外層。
    if ([...doc.querySelectorAll(MODAL_OPEN_SELECTOR)].some((el) => !el.parentElement?.closest('[aria-hidden="true"]'))) {
      return { safe: false, reason: 'modal-open' };
    }
  }

  const profileInfoEdit = doc.getElementById('profile-info-edit');
  if (profileInfoEdit && profileInfoEdit.style.display !== 'none') {
    return { safe: false, reason: 'profile-editing' };
  }

  // 焦點正在表單輸入元件且有內容，或頁面標記 dirty 時視為編輯中
  const active = doc.activeElement;
  if (
    active &&
    (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT')
  ) {
    return { safe: false, reason: 'form-editing' };
  }

  if (isSubmitting() || doc.querySelector('[data-form-dirty="true"], [data-submitting="true"]')) {
    return { safe: false, reason: 'write-pending' };
  }

  if (!options.ignorePageSafety) {
    const rawPath =
      options.currentPath ??
      (typeof window !== 'undefined' ? window.location.pathname : '/');
    const cleanPath = rawPath.split('?')[0]?.split('#')[0] || '/';
    if (!SAFE_PATHS.has(cleanPath)) {
      if (!(options.chunkFailure && CHUNK_RELOAD_EXTRA_PATH.test(cleanPath))) {
        return { safe: false, reason: 'unsafe-page' };
      }
      // 這幾頁只在「路由正在載入」時放行：背景預載或其他動態載入失敗不整頁重載（顧問 §3.263 甲）。
      if (!isRouteLoadPending()) return { safe: false, reason: 'background-load' };
      // 只看 false 那一側：onLine 為 true 不代表真的有網路，但為 false 時重載多半落到瀏覽器離線頁。
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return { safe: false, reason: 'offline' };
    }
  }

  return { safe: true };
}

let promptShown = false;
let pendingReloadFn: (() => void) | null = null;
// 強制提示框顯示期間收到的「SW 有新版等待中」重載函式；強制提示收掉時用它還原一般提示。
let deferredSwReloadFn: (() => void) | null = null;
let promptCleanup: (() => void) | undefined;
let pendingLaterFn: (() => void) | null = null;
// 與 deferredSwReloadFn 成對：還原一般提示時一併帶回「稍後」回呼與 reason。
let deferredSwLaterFn: (() => void) | null = null;
let deferredSwReason: string | undefined;

export interface SwReloadPromptOptions {
  /** 強制更新：不提供「稍後」。已顯示的一般提示框會被升級，已是強制則維持強制。 */
  forced?: boolean;
  /** chunk 載入失敗：中性文案「載入失敗｜重新載入」，不說有新版本（顧問 §3.255 C′）。已有提示框時不換掉它。 */
  chunk?: boolean;
  /** 配合 chunk：標題改用這個字典鍵（還在自動等檔案時是 common.loading）；沒給就寫「載入失敗」。 */
  titleKey?: string;
  /** 一般「有新版本」提示按「稍後」時呼叫（記在分頁，R-UPD-043）。強制與載入失敗提示不用。 */
  onLater?: () => void;
}

/** 提示框顯示期間掛在 body 上；app-shell.css 依此加大主內容底部空白、toast-host.css 把吐司往上移。 */
export const UPDATE_PROMPT_OPEN_CLASS = 'fcb-update-open';

/** 停在底部導覽上方 8px；沒有底部導覽（#bottom-tabs）的頁面離底 16px。fx 樣式以 data-dock 對應同一組位置。 */
const DOCK_NAV = 'calc(var(--bottombar-h, 64px) + 8px + env(safe-area-inset-bottom, 0px))';
const DOCK_BARE = 'calc(16px + env(safe-area-inset-bottom, 0px))';

// 特效檔與內嵌段的外觀都套不上時才看得到的最簡外觀：同位置、同樣單行、同色系，只求看得清楚、按得到。
const PROMPT_CSS =
  'position:fixed;left:50%;transform:translateX(-50%);z-index:100000;width:min(420px, calc(100vw - 32px));' +
  'box-sizing:border-box;background:#111827;color:#fff;border-radius:16px;padding:10px 8px;' +
  'display:flex;align-items:center;gap:6px;font-size:14px;opacity:0';

const TITLE_CSS = 'flex:1;min-width:0;font-weight:700;white-space:nowrap;overflow:hidden';

const BUTTON_CSS =
  'border:0;border-radius:16px;font-weight:700;min-height:40px;padding:0 10px;' +
  'cursor:pointer;white-space:nowrap;flex:0 0 auto;';

/** 字典沒載入（t() 回傳 key 本身）時的 zh-TW 原文：救援路徑不得只顯示鍵名。 */
const COPY_ZH_TW = {
  title: '有新版本可用',
  forcedTitle: '請更新到新版',
  now: '現在更新',
  later: '稍後',
  busy: '目前操作尚未完成，稍後再更新',
  loadFailed: '載入失敗',
  reload: '重新載入',
} as const;

function copy(name: keyof typeof COPY_ZH_TW, key = `swUpdate.${name}`): string {
  const text = t(key);
  return text === key ? COPY_ZH_TW[name] : text;
}

function promptButton(doc: Document, attr: string, label: string, colors: string): HTMLButtonElement {
  const button = doc.createElement('button');
  button.type = 'button';
  button.setAttribute(attr, '');
  button.style.cssText = BUTTON_CSS + colors;
  button.textContent = label;
  return button;
}

function detachPrompt(): void {
  const cleanup = promptCleanup;
  promptCleanup = undefined;
  cleanup?.();
  if (typeof document !== 'undefined') {
    document.getElementById('sw-reload-deferred-prompt')?.remove();
    document.body?.classList.remove(UPDATE_PROMPT_OPEN_CLASS);
  }
  promptShown = false;
  pendingReloadFn = null;
  pendingLaterFn = null;
  deferredSwReloadFn = null;
  deferredSwLaterFn = null;
  deferredSwReason = undefined;
}

/** 收掉強制更新提示框。一般「有新版本」提示（沒有 data-mode=forced）留著。 */
export function dismissForcedUpdatePrompt(): void {
  if (typeof document === 'undefined') return;
  const prompt = document.getElementById('sw-reload-deferred-prompt');
  // 沒有提示框但留有 SW 函式：強制框按「現在更新」後沒進入重載而改延後（見點擊處理），照樣還原。
  if (prompt ? prompt.dataset.mode !== 'forced' : !deferredSwReloadFn) return;
  const swFn = deferredSwReloadFn;
  const laterFn = deferredSwLaterFn;
  const reason = deferredSwReason;
  detachPrompt();
  // 強制期間若有 SW 新版等待中，收掉強制框後還原成一般提示（含「稍後」）。
  if (swFn) showSwReloadPrompt(swFn, reason, laterFn ? { onLater: laterFn } : undefined);
}

function upgradeToForced(prompt: HTMLElement): void {
  prompt.dataset.mode = 'forced';
  prompt.querySelectorAll('[data-sw-reload-later]').forEach((node) => {
    node.remove();
  });
  const title = prompt.querySelector('[data-sw-reload-title]');
  if (title) title.textContent = copy('forcedTitle');
  const now = prompt.querySelector('[data-sw-reload-now]');
  if (now) now.textContent = copy('now');
}

/** 載入失敗提示被 SW 一般提示接手：換回「有新版本可用／現在更新」。 */
function chunkToUpdate(prompt: HTMLElement): void {
  delete prompt.dataset.mode;
  const title = prompt.querySelector('[data-sw-reload-title]');
  if (title) title.textContent = copy('title');
  const now = prompt.querySelector('[data-sw-reload-now]');
  if (now) now.textContent = copy('now');
}

/** 照 A `_showSwReloadPrompt`（`app.js:1203-1264`）顯示底部新版本更新提示框。 */
export function showSwReloadPrompt(
  onReload: () => void,
  reason?: string,
  opts?: SwReloadPromptOptions,
): void {
  const doc = typeof document !== 'undefined' ? document : null;
  if (!doc || !doc.body) return;
  const wantForced = opts?.forced === true;
  const wantChunk = !wantForced && opts?.chunk === true;
  const existing = doc.getElementById('sw-reload-deferred-prompt');
  if (promptShown && existing) {
    // 已有提示框（更新或強制）時它的按鈕也會重載，不換掉 SW 的重載函式。
    if (wantChunk) {
      // 特效套上後標題不再是第一個子元素，要用標記找。
      const title = existing.dataset.mode === 'chunk' && existing.querySelector('[data-sw-reload-title]');
      if (title) title.textContent = copy('loadFailed', opts.titleKey);
      return;
    }
    if (existing.dataset.mode === 'forced' && !wantForced) {
      // 強制提示框已顯示：一般（SW 等待中）呼叫不得換掉強制路徑的重載函式，記下待還原。
      deferredSwReloadFn = onReload;
      deferredSwLaterFn = opts?.onLater ?? null;
      deferredSwReason = reason;
      return;
    }
    // 一般提示升級成強制：舊的重載函式留著，強制提示收掉時還原。
    // 載入失敗提示的函式只是單純重載，不必留著還原。
    if (wantForced && existing.dataset.mode !== 'forced' && existing.dataset.mode !== 'chunk' && pendingReloadFn) {
      deferredSwReloadFn = pendingReloadFn;
      deferredSwLaterFn = pendingLaterFn;
      deferredSwReason = existing.dataset.reason;
    }
    pendingReloadFn = onReload;
    // 強制優先：後來的一般呼叫不得把「稍後」加回去。
    if (wantForced || existing.dataset.mode === 'forced') upgradeToForced(existing);
    else if (existing.dataset.mode === 'chunk') {
      chunkToUpdate(existing);
      pendingLaterFn = opts?.onLater ?? null;
    }
    return;
  }
  pendingReloadFn = onReload;
  pendingLaterFn = !wantForced && !wantChunk ? opts?.onLater ?? null : null;
  promptShown = true;

  const prompt = doc.createElement('div');
  prompt.id = 'sw-reload-deferred-prompt';
  prompt.setAttribute('role', 'status');
  prompt.setAttribute('aria-live', 'polite');
  if (reason) prompt.dataset.reason = reason;
  if (wantForced) prompt.dataset.mode = 'forced';
  else if (wantChunk) prompt.dataset.mode = 'chunk';
  const bare = !doc.getElementById('bottom-tabs');
  if (bare) prompt.dataset.dock = 'bare';
  // 先用最簡外觀、opacity 0。特效套上後才淡入；import 失敗則由內嵌段套同一個外觀再顯示（見 showPlain）。
  prompt.style.cssText = PROMPT_CSS;
  prompt.style.bottom = bare ? DOCK_BARE : DOCK_NAV;

  const title = doc.createElement('div');
  title.setAttribute('data-sw-reload-title', '');
  title.style.cssText = TITLE_CSS;
  title.textContent = wantChunk ? copy('loadFailed', opts.titleKey) : copy(wantForced ? 'forcedTitle' : 'title');
  prompt.append(title, promptButton(doc, 'data-sw-reload-now', copy(wantChunk ? 'reload' : 'now'), 'color:#2b1a08;background:#f3c876'));
  if (!wantForced) {
    prompt.append(promptButton(doc, 'data-sw-reload-later', copy('later'), 'color:#fff;background:#374151'));
  }

  prompt.querySelector('[data-sw-reload-now]')?.addEventListener('click', () => {
    // 使用者主動點「現在更新」：送出中不重載。
    if (isSubmitting() || doc.querySelector('[data-submitting="true"]')) {
      showReloadBusyToast();
      return;
    }
    const fn = pendingReloadFn ?? (() => location.reload());
    const swFn = deferredSwReloadFn;
    const swLaterFn = deferredSwLaterFn;
    const swReason = deferredSwReason;
    detachPrompt();
    // 強制框按下不一定真的重載（寫分頁紀錄失敗會重顯強制框或改延後），SW 一般提示的函式先留著。
    deferredSwReloadFn = swFn;
    deferredSwLaterFn = swLaterFn;
    deferredSwReason = swReason;
    fn();
  });

  prompt.querySelector('[data-sw-reload-later]')?.addEventListener('click', () => {
    const later = pendingLaterFn;
    detachPrompt();
    later?.();
  });

  doc.body.appendChild(prompt);
  doc.body.classList.add(UPDATE_PROMPT_OPEN_CLASS);

  const showPlain = (): void => {
    if (!prompt.isConnected) return;
    try {
      (window as { __fcbBar?: (el: HTMLElement) => void }).__fcbBar?.(prompt);
    } catch {
      // 套不上就留最簡外觀
    }
    prompt.style.opacity = '1';
  };
  // 失敗處理要寫在 then 的第二個參數，不能改成 .catch()：Vite 建置會把 import().then(…) 包進預載函式，
  // 已排重載時它把失敗改成 undefined 往外傳，外面的 .catch() 不會執行，提示列就停在透明。
  void import('./update-prompt-fx').then((m) => {
    if (!prompt.isConnected) return;
    try {
      promptCleanup = m.applyUpdatePromptFx(prompt);
    } catch {
      showPlain();
    }
  }, showPlain);
}

/** 送出中不重整時的吐司「目前操作尚未完成，稍後再更新」（提示框與錯誤畫面「重新嘗試」共用）。 */
export function showReloadBusyToast(): void {
  toast.show({ message: copy('busy'), duration: 3000 });
}

/** chunk 載入失敗時能否自動重載：同 SW 路徑的判斷，另放行 `/events/<id>`。 */
export function canReloadAfterChunkFailure(options: Omit<ReloadSafetyOptions, 'chunkFailure'> = {}): ReloadSafetyDecision {
  return evaluateReloadSafety({ ...options, chunkFailure: true });
}

/** chunk 載入失敗但不能自動重載：顯示中性「載入失敗｜重新載入」，讓使用者自己按。 */
export function showChunkFailurePrompt(onReload: () => void, reason?: string, titleKey?: string): void {
  // 同一個位置的「連線暫時不穩定｜再試一次」收掉，只留一個按鈕。
  document.getElementById('content-stall-hint')?.remove();
  showSwReloadPrompt(onReload, reason, { chunk: true, titleKey });
}

/** 換到別頁後收掉「載入失敗」提示；更新提示不動。 */
export function dismissChunkFailurePrompt(): void {
  if (document.getElementById('sw-reload-deferred-prompt')?.dataset.mode === 'chunk') detachPrompt();
}

export function _resetReloadSafetyForTest(): void {
  detachPrompt();
  if (typeof document === 'undefined') return;
  document.querySelectorAll('style[data-sw-reload-fx-instance]').forEach((node) => {
    node.remove();
  });
}
