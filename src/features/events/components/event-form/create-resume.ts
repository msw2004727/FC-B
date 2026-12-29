/**
 * 「我要開團」的等待與登入後接續（首頁 useCreateEventEntry 動態載入）。
 * 記號是首頁網址的 fcbCreate=<毫秒時間>：跨頁跳去登入、換瀏覽器時跟著網址走。
 * 從廣告進站時後面多一段 fcbAd=<短代號>；確認登入後就從網址拿掉，之後只在記憶體。
 * 原則：寧可讓使用者再按一次，也不在他沒預期的時候跳出開團。
 */
import { isIosApp } from '@/core/android-app';
import { isChunkReloadScheduled, waitForChunkReloadCancelled } from '@/core/chunk-reload';
import { createLanding } from '@/core/create-landing';
import { emit } from '@/core/events';
import { tally } from '@/core/tally';
import { isViewerPermissionsLoaded } from '@/features/admin-users/data/viewer-ready';
import type { ViewerView } from '@/features/profile/data/viewer';
import {
  hasHandoffParam,
  hasLoginCancelParams,
  hasLoginRedirectParams,
  isAutoLoginSuppressedThisPage,
} from '@/data/login-redirect';
import { codeFromUtm, knownCode } from './entry-codes';

const PARAM = 'fcbCreate';
const AD_PARAM = 'fcbAd';
const USED_KEY = 'fcb:create-used';
/** 登入框、同意框取消時送出（提示框在入口檔，只送事件，不載入本檔）。 */
const VOID_EVENT = 'fcb:create-void';
const TTL_MS = 10 * 60_000;
const DATA_WAIT_MS = 15_000;
/** 下一步的程式最多下載這麼久，免得一直轉圈。 */
const PREPARE_WAIT_MS = 30_000;
/** 彈窗關掉後歷史紀錄晚一步才退掉，給它收尾的時間。 */
const OVERLAY_GRACE_MS = 1_500;
/** 結束後再盯一下：返回鍵可能把舊記號帶回網址。 */
const LINGER_MS = 3_000;
const TICK_MS = 200;

export interface CreateJobDeps {
  viewer(): ViewerView;
  allowed(): boolean;
  /** 資料載完卻不能開團時的提示。 */
  refuse(): void;
  /** 載入失敗的提示。 */
  fail(): void;
  /** 下一步需要的程式先下載好。 */
  prepare(): Promise<unknown>;
  open(): void;
  busy(value: boolean): void;
}

export interface CreateJob {
  /** true＝已開出下一步。 */
  done: Promise<boolean>;
  /** leave：元件卸載（換頁才作廢）；replace：使用者又按了一次，舊記號作廢。 */
  dispose(reason: 'leave' | 'replace'): void;
}

const writtenHere = new Set<string>();
const dead = new Set<string>();
const jobs = new Set<(shared?: boolean) => void>();
/** 記號 → 短代號：代號從網址拿掉後，首頁原地重掛仍接得上。 */
const adOf = new Map<string, string>();

function readUsed(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(USED_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

/** 缺檔重載後接續：重載前已經算過第幾步（create-landing.ts 記在歷史紀錄），不重複算。 */
function countedSteps(): number {
  return (history.state as { fcbStep?: number } | null)?.fcbStep ?? 0;
}

function isDead(value: string): boolean {
  return dead.has(value) || readUsed().includes(value);
}

/**
 * 用過或作廢：同一個時間值之後一律不再接續。shared＝false 只算這一頁，不影響正在登入的另一個分頁。
 * 過期、未來或格式不對的本來就不會接續，也只算這一頁，不存進本機。
 */
function kill(value: string, shared = true): void {
  dead.add(value);
  if (!shared || !isFresh(value)) return;
  try {
    const keep = readUsed().filter((v) => v !== value && Date.now() - Number(v) <= TTL_MS);
    localStorage.setItem(USED_KEY, JSON.stringify([...keep, value]));
  } catch {
    /* 存不了：這一頁仍記得 */
  }
}

/** 首頁寫的記號：13 位數的毫秒時間，而且還在期限內。 */
function isFresh(value: string): boolean {
  const age = Date.now() - Number(value);
  return /^\d{13}$/.test(value) && age >= 0 && age <= TTL_MS;
}

function marks(): string[] {
  return new URLSearchParams(location.search).getAll(PARAM);
}

/** 只換掉 fcbCreate 與 fcbAd，其他參數不重新編碼，hash 與 history state 照帶。 */
function rewriteMark(value: string | null, ad: string | null = null): void {
  const parts = location.search.slice(1).split('&').filter((part) => {
    const params = new URLSearchParams(part);
    return part !== '' && !params.has(PARAM) && !params.has(AD_PARAM);
  });
  // 兩段要相鄰：createMarkQuery 與 index.html 只認這個順序。
  if (value !== null) parts.push(`${PARAM}=${value}`);
  if (ad !== null) parts.push(`${AD_PARAM}=${ad}`);
  const search = parts.length ? `?${parts.join('&')}` : '';
  try {
    history.replaceState(history.state, '', `${location.pathname}${search}${location.hash}`);
  } catch {
    /* 歷史紀錄受限：放棄改網址 */
  }
}

/** 登入回跳、分享入口或轉交還在處理中（和 App 同一套判斷：單獨的 code 不算，沒有人會去清它）。 */
function isLoginReturn(href: string): boolean {
  return hasLoginRedirectParams(href) || hasHandoffParam(href);
}

type Popup = 'none' | 'wait' | 'other' | 'closing';

const LOGIN_DIALOG = '#mobile-line-login-hint-modal';

function isShown(el: Element): boolean {
  if (el.closest('[aria-hidden="true"]')) return false;
  for (let node: Element | null = el; node; node = node.parentElement) {
    if (getComputedStyle(node).display === 'none') return false;
  }
  return true;
}

/** wait＝登入流程的框；other＝其他任何彈窗或抽屜。 */
function popupState(): Popup {
  const shown = [...document.querySelectorAll('[aria-modal="true"]')].filter(isShown);
  const has = (el: Element, selector: string): boolean =>
    el.closest(selector) !== null || el.querySelector(selector) !== null;
  const loginOpen = shown.some((el) => has(el, LOGIN_DIALOG));
  const foreign = shown.some((el) => !has(el, LOGIN_DIALOG)
    // 全文頁是從登入框或同意框打開的
    && !(loginOpen && has(el, '.ios-notice')));
  if (foreign) return 'other';
  if (shown.length) return 'wait';
  const state = history.state as { __overlay?: unknown } | null;
  return state?.__overlay === undefined ? 'none' : 'closing';
}

interface Plan {
  deps: CreateJobDeps;
  /** null＝沒有記號，只是按下後在等資料。 */
  mark: string | null;
  /** 開頁時的網址；本頁按鈕寫的記號不需要。 */
  bootHref: string | null;
  /** 從哪一則廣告進站（短代號）；不是廣告為 null。 */
  ad?: string | null;
  /** 確定是訪客時做一次（按下後等待、從專用網址進站）。 */
  onGuest?: () => void;
}

function run({ deps, mark, bootHref, ad = null, onGuest }: Plan): CreateJob {
  const path = location.pathname;
  const startedAt = Date.now();
  const carried = mark !== null && !writtenHere.has(mark);
  let uid: string | null = null;
  let dataSince = 0;
  let closingSince = 0;
  let preparingSince = 0;
  let prepared: 'no' | 'loading' | 'reloading' | 'yes' = 'no';
  let over = false;
  let resolve!: (opened: boolean) => void;
  const done = new Promise<boolean>((ok) => { resolve = ok; });
  const counted = countedSteps();
  let consent: typeof import('@/features/ios-login/consent') | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  let lingerUntil = 0;

  if (isIosApp()) {
    void import('@/features/ios-login/consent').then((m) => { consent = m; }, () => undefined);
  }

  function stop(): void {
    over = true;
    clearInterval(timer);
    jobs.delete(voidNow);
    window.removeEventListener('pageshow', onPageShow);
  }

  function finish(opened: boolean): void {
    if (lingerUntil) return;
    lingerUntil = Date.now() + LINGER_MS;
    jobs.delete(voidNow);
    deps.busy(false);
    resolve(opened);
    if (mark === null) stop();
  }

  /** keepUrl：不是使用者放棄，是程式沒載到；之後按「重新載入」仍要接續。 */
  function voidNow(shared = true, keepUrl = false): void {
    if (!keepUrl) createLanding.url = '';
    if (mark !== null) {
      kill(mark, shared);
      if (marks().includes(mark)) rewriteMark(null);
    }
    finish(false);
  }

  /** 從 LINE 授權頁按返回、整頁從快取復原：當作不登入了。 */
  function onPageShow(event: PageTransitionEvent): void {
    if (event.persisted && !deps.viewer().uid) voidNow();
  }

  /** 回傳 false＝繼續等。 */
  function step(): void {
    const now = Date.now();
    if (location.pathname !== path) return voidNow();

    if (mark !== null) {
      if (bootHref !== null && hasHandoffParam(bootHref)) return;
      const age = now - Number(mark);
      if (!(age >= 0 && age <= TTL_MS)) return voidNow();
      // 回跳參數還沒處理完：只等，不改網址。
      if (isLoginReturn(location.href)) return;
      const found = marks();
      if (found.length !== 1 || found[0] !== mark || isDead(mark)) return voidNow();
      // 在 LINE 授權頁取消：就算別的分頁已登入也不接續。
      if (bootHref !== null && hasLoginCancelParams(bootHref)) return voidNow();
    }

    const viewer = deps.viewer();
    if (!viewer.uid) {
      if (uid !== null) return voidNow(); // 登出
      if (viewer.authPending) {
        if (mark === null && now - startedAt > DATA_WAIT_MS) { deps.fail(); voidNow(); }
        return;
      }
      if (mark === null) {
        finish(false);
        onGuest?.();
        return;
      }
      // 畫面已顯示登入失敗：之後另外按登入也不接續。
      // 但那是缺檔、正要整頁重載時除外：等重載；重載取消才算失敗。
      if (document.querySelector('.app-login-alert')) return isChunkReloadScheduled() ? undefined : voidNow(true, true);
      if (onGuest) {
        const ask = onGuest;
        onGuest = undefined;
        // 剛取消授權或正在登出：App 不會理自動登入，這裡也停在首頁。
        if (isAutoLoginSuppressedThisPage()) voidNow();
        else ask();
        return;
      }
      const takeover = (window as Window & { __fcbLiffStateConsumed?: boolean })
        .__fcbLiffStateConsumed === true;
      if (carried && bootHref !== null && !takeover
        && (!isLoginReturn(bootHref) || isAutoLoginSuppressedThisPage())) voidNow(false);
      return;
    }

    if (uid !== null && viewer.uid !== uid) return voidNow(); // 換帳號
    if (uid === null) {
      uid = viewer.uid;
      dataSince = now;
      if (ad !== null && mark !== null) {
        if (counted < 2) tally(`ad_${ad}_2`);
        adOf.set(mark, ad);
        // 重新整理就沒有代號，不會再算一次。
        rewriteMark(mark);
      }
    }

    const popup = popupState();
    if (popup === 'other') return voidNow();
    if (popup === 'closing') {
      closingSince ||= now;
      if (now - closingSince > OVERLAY_GRACE_MS) voidNow();
      return;
    }
    closingSince = 0;

    if (!isViewerPermissionsLoaded(viewer)) {
      deps.busy(true);
      if (now - dataSince > DATA_WAIT_MS) { deps.fail(); voidNow(); }
      return;
    }
    if (popup === 'wait') return;

    if (isIosApp() && consent?.confirmedIosConsentUid() !== uid) {
      // 同意框開著時等使用者選；讀不到狀態則和資料一樣有上限。
      if (consent?.getIosConsentStatus() === 'required') dataSince = now;
      else if (now - dataSince > DATA_WAIT_MS) { deps.fail(); voidNow(); }
      return;
    }
    // 下載期限在背景也照算。
    if (prepared === 'loading' && now - preparingSince > PREPARE_WAIT_MS) {
      deps.fail();
      return voidNow();
    }
    if (document.visibilityState !== 'visible') return;
    if (!deps.allowed()) {
      deps.refuse();
      return voidNow();
    }
    if (prepared === 'no') {
      prepared = 'loading';
      preparingSince = now;
      deps.busy(true);
      void deps.prepare().then(
        () => {
          // 背景分頁的計時器可能沒跑到：下載完也核對期限（交給 step 收尾）。
          if (Date.now() - preparingSince <= PREPARE_WAIT_MS) prepared = 'yes';
          if (!lingerUntil && !over) step();
        },
        async () => {
          prepared = 'reloading';
          // 正在整頁重新載入：記號留著，載好再接續；重載取消才算失敗。
          await waitForChunkReloadCancelled();
          if (!lingerUntil && !over) { deps.fail(); voidNow(true, true); }
        },
      );
      return;
    }
    if (prepared !== 'yes') return;

    if (mark !== null) {
      // 彈窗畫出來之前網址記號已拿掉，另外留一個標記讓自動彈窗讓路。
      document.documentElement.setAttribute('data-fcb-creating', '');
      kill(mark);
      rewriteMark(null);
    }
    deps.open();
    if (ad !== null) tally(`ad_${ad}_3`);
    finish(true);
  }

  timer = setInterval(() => {
    if (!lingerUntil) return step();
    if (mark !== null && location.pathname === path && marks().includes(mark)
      && !isLoginReturn(location.href)) rewriteMark(null);
    if (Date.now() > lingerUntil) stop();
  }, TICK_MS);
  if (mark !== null) {
    jobs.add(voidNow);
    window.addEventListener('pageshow', onPageShow);
  }

  return {
    done,
    dispose(reason) {
      if (!over && !lingerUntil) {
        if (reason === 'replace' || location.pathname !== path) voidNow();
        else {
          lingerUntil = 1;
          resolve(false);
        }
      }
      stop();
    },
  };
}

if (typeof window !== 'undefined') {
  window.addEventListener(VOID_EVENT, () => {
    createLanding.url = '';
    // 網址上的記號一併作廢（可能還沒有人在等它）。
    for (const value of marks()) kill(value);
    for (const voidNow of jobs) voidNow();
    if (marks().length) rewriteMark(null);
  });
}

function newMark(ad: string | null = null): string {
  let value = Date.now();
  while (isDead(String(value)) || writtenHere.has(String(value))) value += 1;
  const mark = String(value);
  writtenHere.add(mark);
  rewriteMark(mark, ad);
  return mark;
}

/** 訪客按下「我要開團」：寫記號、要求登入、等登入完成。 */
export function loginThenResume(deps: CreateJobDeps): CreateJob {
  const mark = newMark();
  const job = run({ deps, mark, bootHref: null });
  emit('auth:login-request', {});
  return job;
}

/** 按下時登入狀態或會員資料還沒好：等到能判斷為止。 */
export function waitForViewer(deps: CreateJobDeps, onGuest: () => void): CreateJob {
  return run({ deps, mark: null, bootHref: null, onGuest });
}

/**
 * 從專用網址進站（core/create-landing.ts）：已登入直接開；確定是訪客才自動要求登入，只要求一次。
 * 之後取消、返回、重新整理都只剩首頁網址，不會再走到這裡。
 */
export function startFromLanding(deps: CreateJobDeps): CreateJob | null {
  if (hasHandoffParam(location.href)) return null;
  const ad = codeFromUtm(location.search);
  if (ad !== null && !countedSteps()) tally(`ad_${ad}_1`);
  return run({
    deps,
    mark: newMark(ad),
    ad,
    bootHref: null,
    onGuest: () => emit('auth:login-request', { auto: true }),
  });
}

/** 還沒接手就離開了首頁：那個網址上的記號作廢，按返回回來也不再接續。轉交頁不動。 */
export function voidMarks(href: string, bootHref: string): void {
  if (hasHandoffParam(href) || hasHandoffParam(bootHref)) return;
  for (const value of new URL(href).searchParams.getAll(PARAM)) kill(value);
}

/** 首頁開頁時網址帶著記號。 */
export function resumeFromUrl(deps: CreateJobDeps, bootHref: string): CreateJob | null {
  // 轉交頁的記號要留給主畫面 App，這裡完全不碰。
  if (hasHandoffParam(bootHref) || hasHandoffParam(location.href)) return null;
  const found = marks();
  if (!found.length) return null;
  const mark = found[0]!;
  if (found.length !== 1 || !/^\d{13}$/.test(mark) || isDead(mark)) {
    if (!isLoginReturn(location.href)) rewriteMark(null);
    return null;
  }
  const ad = knownCode(new URLSearchParams(location.search).getAll(AD_PARAM)) ?? adOf.get(mark) ?? null;
  return run({ deps, mark, ad, bootHref });
}

/** 測試用：清掉本頁記住的記號。 */
export function _resetCreateResumeForTest(): void {
  writtenHere.clear();
  dead.clear();
  jobs.clear();
  adOf.clear();
}
