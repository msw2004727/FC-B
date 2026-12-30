// 使用次數統計的延後載入部分：讀開關、計數、分類、送出。入口與規則見 tally.ts。
// 鍵名由路由樣板與函式名稱推導，必須都在 usage-catalog.json（測試核對），後端只收目錄內的鍵。

import { getLastKnownAuthUid, inspectQaAccount } from '@/data/auth';
import { readReviewerUid } from '@/data/reviewer-mode';
import { isAndroidApp, isIosApp } from './android-app';
import { createLanding } from './create-landing';
import whyUrl from './tally-why.json?url&no-inline';
import type { TallyDeps, TallyItem, TallySink } from './tally';

/** 本機只存 { f: 首次日（新裝置才有）, d: 最近使用日, t: 最近活動時間 }，日期為台北日。不送出。 */
const DEVICE_KEY = 'fcb:usage';
const STAGING_HOST = 'next.toosterx.com';
const ENDPOINT = 'https://asia-east1-fc-football-6c8dc.cloudfunctions.net/usageBatch';
const FLUSH_KEYS = 40;
/** 與後端單包上限相同；只有等 QA 判定而不能送時才會碰到。 */
const MAX_KEYS = 60;
const MAX_COUNT = 500;
const FLUSH_MS = 60_000;
const VISIT_GAP_MS = 1_800_000;
/** 廣告次數的上限，與後端單包相同。 */
const AD_KEYS = 8;
const AD_COUNT = 5;

let deps: TallyDeps;
let stopped = false;
let table: Record<string, number> = {};
/** 廣告開團的次數（鍵＝短代號_步驟）：不進 table，另放請求的 a 欄。 */
let adTable: Record<string, number> = {};
let adsOn = false;
/** 這次廣告開團走到第幾步、哪一天。只在記憶體，不寫任何儲存空間。 */
let ad: { code: string; no: number; day: string } | null = null;
/** 目前這張表屬於誰。unknown 之後變成確定身分時直接改記。 */
let owner = 'unknown';
let timer: ReturnType<typeof setTimeout> | undefined;
/** 已確認不是 QA 的帳號；checking＝正在查的帳號。 */
let cleared: string | null = null;
let checking: string | null = null;

function stop(forget: boolean): void {
  stopped = true;
  table = {};
  adTable = {};
  ad = null;
  clearTimeout(timer);
  try {
    if (forget) {
      localStorage.removeItem(DEVICE_KEY);
      sessionStorage.removeItem(FLOW_KEY);
    }
  } catch {
    /* 沒有儲存空間 */
  }
}

// ── 身分與平台 ────────────────────────────────────────

/** 登入中但還沒確認不是 QA：先不送。 */
function isHeld(): boolean {
  const uid = getLastKnownAuthUid();
  return !!uid && uid !== cleared;
}

function checkQa(uid: string): void {
  if (checking === uid) return;
  checking = uid;
  void inspectQaAccount(uid).then(({ kind }) => {
    if (checking !== uid) return;
    checking = null;
    if (getLastKnownAuthUid() !== uid) return;
    if (kind !== 'regular') {
      stop(kind === 'qa');
      return;
    }
    cleared = uid;
    // 等判定期間累積的次數立刻記到這個身分，免得馬上登出時被算成訪客。
    if (owner === 'unknown') owner = identity();
  });
}

function identity(): string {
  const uid = getLastKnownAuthUid();
  if (uid === undefined) return 'unknown';
  if (uid === null) return 'guest';
  if (uid !== cleared) {
    checkQa(uid);
    return 'unknown';
  }
  const role = deps.roleOf(uid);
  if (role === null) return 'unknown';
  return role === 'admin' || role === 'super_admin' ? 'staff' : 'member';
}

/** Android App 要排在桌面捷徑前面：兩者的顯示模式相同。 */
export function platform(): string {
  const ua = navigator.userAgent;
  if (/ Line\//i.test(ua)) return 'line';
  if (isAndroidApp()) return 'android';
  if (isIosApp()) return 'ios';
  if (matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone) return 'pwa';
  return /iP(hone|ad|od)/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1) ? 'web_ios' : 'web';
}

// ── 計數與送出 ────────────────────────────────────────

function flush(): void {
  clearTimeout(timer);
  timer = undefined;
  const hasAds = Object.keys(adTable).length > 0;
  if (stopped || (!hasAds && !Object.keys(table).length)) return;
  if (owner === 'unknown') {
    owner = identity();
    if (owner === 'unknown' && isHeld()) {
      timer = setTimeout(guard(flush), FLUSH_MS);
      return;
    }
  }
  const n = table;
  const a = hasAds ? adTable : undefined;
  table = {}; // 先清空再送：連續觸發也不會送兩次
  adTable = {};
  const url = location.hostname === STAGING_HOST ? `${ENDPOINT}Stg` : ENDPOINT;
  const body = JSON.stringify({ v: 1, p: platform(), w: owner, n, a });
  let sent = false;
  try {
    sent = navigator.sendBeacon(url, body);
  } catch {
    /* 不支援 */
  }
  if (!sent) void fetch(url, { method: 'POST', body, mode: 'no-cors', keepalive: true }).catch(() => undefined);
}

function count(key: string, forAds = false): void {
  if (stopped) return;
  if (readReviewerUid() !== null) {
    stop(true);
    return;
  }
  const now = identity();
  if (owner !== 'unknown' && now !== owner) flush();
  owner = now;
  const into = forAds ? adTable : table;
  if (!(key in into) && Object.keys(into).length >= (forAds ? AD_KEYS : MAX_KEYS)) return;
  into[key] = Math.min((into[key] ?? 0) + 1, forAds ? AD_COUNT : MAX_COUNT);
  if (Object.keys(table).length >= FLUSH_KEYS) flush();
  else timer ??= setTimeout(guard(flush), FLUSH_MS);
}

function guard<A extends unknown[]>(fn: (...args: A) => void): (...args: A) => void {
  return (...args) => {
    try {
      fn(...args);
    } catch {
      /* 統計失敗不影響主流程 */
    }
  };
}

// ── 鍵名 ──────────────────────────────────────────────

/** 一支函式有多種動作時，鍵名前綴。 */
const FN_PREFIX: Record<string, string> = {
  accountDeletionAdmin: 'deladmin',
  accountDeletionSelf: 'delself',
  adminManageUser: 'admin_user',
  cpEntry: 'cp',
  cpHost: 'cp',
  cpParticipant: 'cp',
  iosAppConsent: 'ios_consent',
  iosPushDevice: 'ios_push',
  lineLoginHandoff: 'handoff',
  pmGroupAction: 'group',
  savePermissionConfig: 'permcfg',
  socialAction: 'social',
  subgroupInvite: 'subinvite',
};
/** 推導不出來的例外。 */
const ALIAS: Record<string, string> = {
  accountDeletionStatusLookup: 'delstatus_lookup',
  commitMainIdentityAvatar: 'save_main_avatar',
  commitSecondaryIdentityAvatar: 'save_second_avatar',
  enqueuePrivilegedLineNotification: 'enqueue_line',
  registerWebPushSubscription: 'web_push_on',
  unregisterWebPushSubscription: 'web_push_off',
  'cpParticipant.requestMyDataRemoval': 'cp_remove_my_data',
};
/** 關鍵動作的被拒原因（伺服器代碼 → 鍵名結尾；_ 是鍵名中段）放在 tally-why.json，第一次被拒才下載。用 fetch 讀：失敗不會觸發載入守門的重整。 */
type Reasons = Record<string, Record<string, string>>;
let why: Promise<Reasons> | undefined;

const snake = (s: string): string => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

export function pageKey(pattern: string): string {
  if (pattern === '/') return 'home';
  // 橫幅網頁先併入「其他頁面」：獨立的鍵要後端目錄先上。
  if (pattern === '/w/:id') return 'other';
  return snake(pattern.replace(/[:?]/g, '')).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

/** 動作全名：有多種動作的函式是「函式.動作」，其他就是函式名。 */
function actionName(fn: string, [action, op, role, restriction, profile]: readonly unknown[]): string {
  if (!FN_PREFIX[fn]) return fn;
  if (fn === 'adminManageUser') return `${fn}.${role ? 'role' : restriction ? 'restriction' : profile ? 'profile' : ''}`;
  return `${fn}.${String(action ?? op ?? '')}`;
}

function actionKey(full: string): string {
  const [fn = '', sub] = full.split('.');
  return ALIAS[full] ?? (sub === undefined ? snake(fn) : `${FN_PREFIX[fn]}_${snake(sub)}`);
}

// ── 伺服器動作結果（批次 0 對照表第 2 節）────────────────

const REJECTED = new Set([
  'failed-precondition',
  'permission-denied',
  'already-exists',
  'not-found',
  'invalid-argument',
  'resource-exhausted',
  'out-of-range',
  'unauthenticated',
]);
/** 賽事出口：這些代碼是程式或版本問題，不是規則拒絕。 */
const CP_SYSTEM = new Set([
  'UNKNOWN',
  'INTERNAL',
  'UNKNOWN_FIELD',
  'UNKNOWN_ACTION',
  'MAIN_DB_UNAVAILABLE',
  'HOST_PERMISSION_UNAVAILABLE',
]);
const isCode = (v: unknown): v is string => typeof v === 'string' && /^[A-Z][A-Z0-9_]{2,63}$/.test(v);

function countResult(fn: string, sub: readonly unknown[], info: readonly unknown[], at: number): void {
  const [demo, dedupA, dedupB, ok, success, cancelled, resumed, status, waitlisted] = info;
  if (demo === true) return;
  const full = actionName(fn, sub);
  if (dedupA === true || dedupB === true) {
    // 重複送出不計動作，但報名與取消算到達。
    step(STEPS[`ac_${actionKey(full)}_ok`] ?? '', at);
    return;
  }
  const rejected =
    [ok, success, cancelled, resumed].includes(false) ||
    (full === 'subgroupInvite.peek' && status !== 'OK' && status !== 'ALREADY_MEMBER');
  const reached = emit(`ac_${actionKey(full)}_${rejected ? 'rej' : 'ok'}`, at);
  // 只在活動報名走到第 4 步時記，才能和第 4 步相減得到正取。
  if (reached && waitlisted && fn === 'registerForEvent') count('fx_signup_waitlist');
}

/** 伺服器收到後才檢查文字的動作 → 種類；其他入口在送出前檢查時就記了（text-check/gate.ts）。 */
const HELD_BY_SERVER: Record<string, string> = {
  createUserTeam: 'tb_team',
  editPrivateMessage: 'tb_message',
  pmGroupAction: 'tb_message',
  sendPrivateMessage: 'tb_message',
};

function countError(fn: string, sub: readonly unknown[], info: readonly unknown[]): void {
  const [[code, reason, details, message] = [], [detailsCode, detailsReason] = []] = info as unknown[][];
  const full = actionName(fn, sub);
  const rejected = /^cp[A-Z]/.test(fn)
    ? isCode(reason) && !CP_SYSTEM.has(reason)
    : typeof code === 'string' && REJECTED.has(code.replace(/^functions\//, ''));
  count(`ac_${actionKey(full)}_${rejected ? 'rej' : 'err'}`);
  if (!rejected) return;
  const held = HELD_BY_SERVER[fn];
  if (held && (detailsCode === 'CONTENT_BLOCKED' || detailsCode === 'CONTENT_REVISE')) count(held);
  const hit = [reason, details, detailsCode, detailsReason, message].find(isCode);
  why ??= fetch(whyUrl).then((res) => res.json() as Promise<Reasons>);
  void why
    .then((all) => {
      const reasons = all[full];
      if (reasons) count(`rs_${reasons._}_${(hit && reasons[hit]) || 'other'}`);
    })
    // 這次讀不到就不記原因，下次被拒再試。
    .catch(() => (why = undefined));
}

// ── 流程 ──────────────────────────────────────────────

/** 這個分頁的流程進度：t＝最近活動，l＝最近一次登入是手動或自動，其他是「流程名 → 走到第幾步」。只在開關開著時寫。 */
const FLOW_KEY = 'fcb:flow';
type Flow = { t: number; l?: string } & Record<string, number | string | undefined>;
let flow: Flow | undefined;

/** 其他事件 → 流程步驟；鍵名是「事件」，值是「流程_步驟」。 */
const STEPS: Record<string, string> = {
  pv_events_id: 'signup_1',
  pv_teams_id: 'join_club_1',
  pv_competitions_cid: 'cp_entry_1',
  pv_competitions_manage: 'cp_create_1',
  pv_checkin: 'checkin_1',
  ac_register_for_event_ok: 'signup_4',
  ac_cancel_registration_ok: 'cancel_3',
  ac_cp_register_entry_ok: 'cp_entry_5',
  ac_cp_create_ok: 'cp_create_3',
  ac_cp_publish_ok: 'cp_create_4',
  wr_event_create_ok: 'create_event_5',
  wr_event_create_batch_ok: 'create_event_5',
  wr_attendance_save_ok: 'checkin_4',
  wr_profile_first_ok: 'login_4',
};

/** 取得目前進度並更新活動時間；超過 30 分鐘沒動作或跨台北日就重新開始。任何事件都算動作。 */
function progress(at: number): Flow {
  if (!flow) {
    try {
      flow = JSON.parse(sessionStorage.getItem(FLOW_KEY)!) as Flow;
    } catch {
      /* 沒有儲存空間或內容壞掉：只記在記憶體 */
    }
  }
  if (!flow || !(at - flow.t < VISIT_GAP_MS) || taipeiDay(at) !== taipeiDay(flow.t)) flow = { t: at };
  flow.t = at;
  return flow;
}

function save(): void {
  try {
    if (flow && !stopped && readReviewerUid() === null) sessionStorage.setItem(FLOW_KEY, JSON.stringify(flow));
  } catch {
    /* 同上 */
  }
}

/** 按順序到達的步驟各計一次。 */
function step(name: string, at: number): boolean {
  const flow = progress(at);
  let [, id = '', no = ''] = /^(.+)_(.)$/.exec(name) ?? [];
  if (id.endsWith('login')) {
    if (no === '1') flow.l = id;
    else if (no === '2') id = flow.l ?? id;
  }
  const hit = +no === ((flow[id] as number) || 0) + 1;
  if (hit) {
    flow[id] = +no;
    count(`fl_${id}_${no}`);
    // 接著就會跳去 LINE：馬上送，不賭離站事件來得及。
    if (no === '1' && id.endsWith('login')) flush();
  }
  save();
  return hit;
}

// ── 廣告開團 ──────────────────────────────────────────

/** ad_<短代號>_<1～3>：進站、已登入、開出表單；ad_end：表單關掉了。 */
function adEvent(key: string, at: number): void {
  const [, code, step] = /^ad_([a-z0-9]+)_([123])$/.exec(key) ?? [];
  if (!code || !adsOn) {
    ad = null;
    return;
  }
  const no = +step!;
  // 登入回來是新的一頁，會直接從第 2 步開始。
  if (no > 1 && ad?.code === code && no <= ad.no) return;
  ad = { code, no, day: taipeiDay(at) };
  createLanding.step = no;
  count(`${code}_${no}`, true);
}

/** 建立成功：同一天、從廣告開出的那張表單才算，只算一次。 */
function adDone(at: number): void {
  if (ad?.no === 3 && ad.day === taipeiDay(at)) count(`${ad.code}_4`, true);
  ad = null;
}

function emit(key: string, at: number): boolean {
  count(key);
  if (STEPS[key] === 'create_event_5') adDone(at);
  const next = STEPS[key];
  return !!next && step(next, at);
}

// ── 停留、裝置與造訪 ──────────────────────────────────

let page = '';
let shownAt = 0;

/** 結算目前頁面的可見停留。同一次瀏覽只計一次，切回來不補。 */
function settle(at: number): void {
  const stay = at - shownAt;
  if (page && page !== 'other' && shownAt) {
    count(`st_${page.slice(0, 35)}_${stay < 10_000 ? 'a' : stay < 60_000 ? 'b' : 'c'}`);
  }
  page = '';
  shownAt = 0;
}

interface Device {
  f?: string;
  d: string;
  t: number;
}

const taipeiDay = (at: number): string => new Date(at + 28_800_000).toISOString().slice(0, 10);

function readDevice(): Device | null {
  const raw = localStorage.getItem(DEVICE_KEY);
  if (raw === null) return null;
  try {
    const v = JSON.parse(raw) as Device | null;
    if (v && typeof v.d === 'string' && typeof v.t === 'number') return v;
  } catch {
    /* 內容壞掉：當成今天已用過，重寫一份，不算新裝置 */
  }
  return { d: taipeiDay(Date.now()), t: Date.now() };
}

/** 使用者有活動：換頁、回到畫面。先寫本機再計，寫不進去就不計（否則每次都會被當成新裝置）。 */
function touch(at: number): void {
  try {
    const old = readDevice();
    const today = taipeiDay(at);
    const first = old ? old.f : deps.firstRun() ? today : undefined;
    localStorage.setItem(DEVICE_KEY, JSON.stringify({ f: first, d: today, t: at }));
    const newDay = old?.d !== today;
    if (!old) count(first ? 'dev_new' : 'dev_existing');
    if (newDay) count('dev_day');
    if (newDay || at - old.t > VISIT_GAP_MS) count('visit');
    if (old?.f && newDay) {
      const gap = Math.round((Date.parse(today) - Date.parse(old.f)) / 86_400_000);
      if (gap === 1 || gap === 7) count(`ret_${gap}`);
    }
  } catch {
    /* 沒有儲存空間：不計裝置，其他照計 */
  }
}

/** 離開畫面時只更新最近活動時間。 */
function rememberActive(at: number): void {
  try {
    const old = readDevice();
    if (old) localStorage.setItem(DEVICE_KEY, JSON.stringify({ ...old, t: at }));
  } catch {
    /* 同上 */
  }
}

// ── 事件入口 ──────────────────────────────────────────

/** 測試帳號登入頁不計。 */
const SKIP_PAGES = new Set(['qa_login', 'review_login']);

function openPage(pattern: string, at: number): void {
  settle(at);
  const key = pageKey(pattern);
  if (SKIP_PAGES.has(key)) return;
  touch(at);
  emit(`pv_${key}`, at);
  page = key;
  shownAt = document.hidden ? 0 : at;
}

function handle([kind, at, name, sub = [], info = []]: TallyItem): void {
  // 送出前檢查與暖機是背景步驟，不是會員的動作；目錄也沒有它的鍵。
  if (stopped || name === 'checkPublicText') return;
  if (kind === 'k' && name.startsWith('ad_')) return adEvent(name, at);
  // 換到別頁、或另外按了「我要開團」：不再算這一則廣告。
  if (kind === 'p' ? name !== '/' : name === 'fl_create_event_1') ad = null;
  progress(at);
  if (kind === 'p') openPage(name, at);
  else if (kind === 'r') countResult(name, sub, info, at);
  else if (kind === 'e') countError(name, sub, info);
  else if (name.startsWith('fl_')) step(name.slice(3), at);
  else emit(name, at);
}

function leave(): void {
  if (stopped) return;
  const now = Date.now();
  if (page) rememberActive(now);
  progress(now);
  settle(now);
  save();
  flush();
}

function show(): void {
  if (stopped) return;
  const now = Date.now();
  progress(now);
  touch(now);
  if (page && !shownAt) shownAt = now;
}

function isAutomated(): boolean {
  return navigator.webdriver || /bot|crawl|spider|lighthouse/i.test(navigator.userAgent);
}

/**
 * 讀開關；不該送就丟錯，由入口關閉佇列。讀不到設定時不刪本機紀錄。
 * 回傳之後事件的收件者。
 */
export async function boot(
  given: TallyDeps,
  queued: TallyItem[],
): Promise<TallySink> {
  deps = given;
  const res = await fetch('/runtime-config.json', { cache: 'no-store' });
  if (!res.ok) throw new Error('config');
  const { usage, ads } = (await res.json()) as { usage?: unknown; ads?: unknown };
  const isOn = (value: unknown): boolean => value === 'on' || (value === 'staging' && location.hostname === STAGING_HOST);
  const on = isOn(usage);
  adsOn = isOn(ads);
  if (!on || readReviewerUid() !== null || isAutomated()) {
    stop(true);
    throw new Error('off');
  }
  const take = guard(handle);
  queued.splice(0).forEach((item) => take(item));
  document.addEventListener('visibilitychange', guard(() => (document.hidden ? leave() : show())));
  addEventListener('pagehide', guard(leave));
  if (document.hidden) guard(leave)();
  return { push: take };
}
