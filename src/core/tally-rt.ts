// 使用次數統計的延後載入部分：讀開關、計數、分類、送出。入口與規則見 tally.ts。
// 鍵名由路由樣板與函式名稱推導，必須都在 usage-catalog.json（測試核對），後端只收目錄內的鍵。

import { getLastKnownAuthUid, inspectQaAccount } from '@/data/auth';
import { readReviewerUid } from '@/data/reviewer-mode';
import { isAndroidApp } from './android-app';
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

let deps: TallyDeps;
let stopped = false;
let table: Record<string, number> = {};
/** 目前這張表屬於誰。unknown 之後變成確定身分時直接改記。 */
let owner = 'unknown';
let timer: ReturnType<typeof setTimeout> | undefined;
/** 已確認不是 QA 的帳號；checking＝正在查的帳號。 */
let cleared: string | null = null;
let checking: string | null = null;

function stop(forget: boolean): void {
  stopped = true;
  table = {};
  clearTimeout(timer);
  try {
    if (forget) localStorage.removeItem(DEVICE_KEY);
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
  if (matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone) return 'pwa';
  return /iP(hone|ad|od)/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1) ? 'web_ios' : 'web';
}

// ── 計數與送出 ────────────────────────────────────────

function flush(): void {
  clearTimeout(timer);
  timer = undefined;
  if (stopped || !Object.keys(table).length) return;
  if (owner === 'unknown') {
    owner = identity();
    if (owner === 'unknown' && isHeld()) {
      timer = setTimeout(guard(flush), FLUSH_MS);
      return;
    }
  }
  const n = table;
  table = {}; // 先清空再送：連續觸發也不會送兩次
  const url = location.hostname === STAGING_HOST ? `${ENDPOINT}Stg` : ENDPOINT;
  const body = JSON.stringify({ v: 1, p: platform(), w: owner, n });
  let sent = false;
  try {
    sent = navigator.sendBeacon(url, body);
  } catch {
    /* 不支援 */
  }
  if (!sent) void fetch(url, { method: 'POST', body, mode: 'no-cors', keepalive: true }).catch(() => undefined);
}

function count(key: string): void {
  if (stopped) return;
  if (readReviewerUid() !== null) {
    stop(true);
    return;
  }
  const now = identity();
  if (owner !== 'unknown' && now !== owner) flush();
  owner = now;
  if (!(key in table) && Object.keys(table).length >= MAX_KEYS) return;
  table[key] = Math.min((table[key] ?? 0) + 1, MAX_COUNT);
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
  lineLoginHandoff: 'handoff',
  pmGroupAction: 'group',
  socialAction: 'social',
  subgroupInvite: 'subinvite',
};
/** 推導不出來的例外。 */
const ALIAS: Record<string, string> = {
  commitSecondaryIdentityAvatar: 'save_second_avatar',
  enqueuePrivilegedLineNotification: 'enqueue_line',
  registerWebPushSubscription: 'web_push_on',
  unregisterWebPushSubscription: 'web_push_off',
  'cpParticipant.requestMyDataRemoval': 'cp_remove_my_data',
};
/** 關鍵動作的被拒原因：伺服器代碼 → 鍵名結尾；_ 是鍵名中段。不在表內記 other。 */
const REASONS: Record<string, Record<string, string>> = {
  registerForEvent: { _: 'signup', ALREADY_REGISTERED: 'dup', REG_NOT_OPEN: 'not_open', EVENT_ENDED: 'ended', EVENT_CANCELLED: 'ended', GENDER_RESTRICTED: 'limit', AGE_RESTRICTED: 'limit', TEAM_RESTRICTED: 'limit', PROFILE_INCOMPLETE: 'profile', BIRTHDAY_REQUIRED: 'profile' },
  cancelRegistration: { _: 'cancel', EVENT_STARTED: 'started', EVENT_ENDED: 'started', ALREADY_CANCELLED: 'dup', REG_NOT_FOUND: 'missing' },
  'cpEntry.registerEntry': { _: 'cp_entry', REG_NOT_OPEN: 'not_open', REG_CLOSED: 'not_open', ENTRY_EXISTS: 'dup', DIVISION_FULL: 'full', DIVISION_APPROVED_FULL: 'full', NOT_CLUB_REP: 'no_right', NOT_CLUB_STAFF: 'no_right' },
  'cpEntry.joinRoster': { _: 'cp_join', ROSTER_FULL: 'full', ROSTERS_LOCKED: 'locked', AGE_NOT_ELIGIBLE: 'age', BIRTHDAY_REQUIRED: 'age', ALREADY_IN_ROSTER: 'dup' },
  'cpEntry.confirmRoster': { _: 'cp_confirm', ROSTER_SIZE: 'size', ROSTER_NEEDS_FIX: 'fix', ROSTERS_LOCKED: 'locked' },
  'cpEntry.lockRosters': { _: 'cp_lock', ENTRIES_PENDING: 'pending', ROSTERS_SHORT: 'short', ROSTERS_NEED_FIX: 'fix', SLOTS_UNFILLED: 'slots' },
  'cpHost.create': { _: 'cp_create', HOST_QUOTA_ACTIVE: 'quota', HOST_QUOTA_30D: 'quota', CLUB_QUOTA_ACTIVE: 'quota', HOST_DISABLED: 'off', BANNED_WORD: 'word', SCHEDULE_ORDER: 'schedule', SCHEDULE_PAST: 'schedule' },
  'cpHost.publish': { _: 'cp_publish', FIELD_REQUIRED: 'field', DIVISION_REQUIRED: 'field', SCHEDULE_PAST: 'schedule' },
  'cpHost.generateSchedule': { _: 'cp_sched', SCHEDULE_UNPLACED: 'unplaced', SCHEDULE_EXISTS: 'exists', TOO_MANY_MATCHES: 'many', ROSTERS_NOT_LOCKED: 'unlocked' },
  'cpHost.recordResult': { _: 'cp_result', REV_CONFLICT: 'conflict', SCORE_MISMATCH: 'score', MATCH_STATE: 'state', TEAMS_PENDING: 'pending' },
  'cpParticipant.acceptInvite': { _: 'cp_invite', INVITE_EXPIRED: 'expired', INVITE_USED: 'used', INVITE_REVOKED: 'revoked', INVITE_INVALID: 'invalid' },
  createUserTeam: { _: 'club_create', USER_TEAM_OWNER_LIMIT: 'owner', TEAM_MEMBERSHIP_LIMIT: 'member', TEAM_CREATE_CAPABILITY_DISABLED: 'off', CREATE_USER_TEAM_INVALID_FIELD: 'field' },
  reviewTeamJoin: { _: 'club_review', TEAM_JOIN_REQUEST_NOT_PENDING: 'done', TEAM_JOIN_REVIEW_CONFLICT: 'done', TEAM_JOIN_REVIEW_DENIED: 'no_right' },
  deliverToInbox: { _: 'deliver', JOIN_REQUEST_PENDING: 'join_pending', JOIN_REQUEST_COOLDOWN: 'join_cooldown' },
  'subgroupInvite.accept': { _: 'subinvite', INVITE_EXPIRED: 'expired', INVITE_REVOKED: 'revoked', SUBGROUP_FULL: 'full', NOT_MEMBER: 'not_member' },
  'socialAction.request': { _: 'friend', REQ_TODAY: 'today', RATE_DAY: 'rate', RATE_MINUTE: 'rate', PEER_UNAVAILABLE: 'peer', GRAPH_FULL: 'full' },
  'pmGroupAction.create': { _: 'group', GROUP_LIMIT: 'limit', RATE_CREATE: 'rate', INVALID_MEMBERS: 'members', CANNOT_JOIN: 'members' },
  forcePromoteWaitlist: { _: 'promote', CAPACITY_EXCEEDED: 'full', REGISTRATION_NOT_WAITLISTED: 'state' },
  'accountDeletionSelf.submit': { _: 'delself', ACCOUNT_NOT_ELIGIBLE: 'not_ok', DAILY_CAP: 'rate', RATE_LIMITED: 'rate', ALREADY_PROCESSING: 'dup' },
  submitReport: { _: 'report', REPORTS_PAUSED: 'off', REPORT_RATE_LIMITED: 'rate', REPORT_SELF: 'self' },
};

const snake = (s: string): string => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

export function pageKey(pattern: string): string {
  if (pattern === '/') return 'home';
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

function countResult(fn: string, sub: readonly unknown[], info: readonly unknown[]): void {
  const [demo, dedupA, dedupB, ok, success, cancelled, resumed, status] = info;
  if (demo === true || dedupA === true || dedupB === true) return;
  const full = actionName(fn, sub);
  const rejected =
    [ok, success, cancelled, resumed].includes(false) ||
    (full === 'subgroupInvite.peek' && status !== 'OK' && status !== 'ALREADY_MEMBER');
  count(`ac_${actionKey(full)}_${rejected ? 'rej' : 'ok'}`);
}

function countError(fn: string, sub: readonly unknown[], info: readonly unknown[]): void {
  const [[code, reason, details, message] = [], [detailsCode, detailsReason] = []] = info as unknown[][];
  const full = actionName(fn, sub);
  const rejected = /^cp[A-Z]/.test(fn)
    ? isCode(reason) && !CP_SYSTEM.has(reason)
    : typeof code === 'string' && REJECTED.has(code.replace(/^functions\//, ''));
  count(`ac_${actionKey(full)}_${rejected ? 'rej' : 'err'}`);
  const reasons = REASONS[full];
  if (!rejected || !reasons) return;
  const hit = [reason, details, detailsCode, detailsReason, message].find(isCode);
  // 代碼一定是全大寫，不會撞到物件內建的名稱。
  count(`rs_${reasons._}_${(hit && reasons[hit]) || 'other'}`);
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
  count(`pv_${key}`);
  page = key;
  shownAt = document.hidden ? 0 : at;
}

function handle([kind, at, name, sub = [], info = []]: TallyItem): void {
  if (stopped) return;
  if (kind === 'p') openPage(name, at);
  else if (kind === 'r') countResult(name, sub, info);
  else if (kind === 'e') countError(name, sub, info);
  else count(name);
}

function leave(): void {
  if (stopped) return;
  const now = Date.now();
  if (page) rememberActive(now);
  settle(now);
  flush();
}

function show(): void {
  if (stopped) return;
  const now = Date.now();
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
  const { usage } = (await res.json()) as { usage?: unknown };
  const on = usage === 'on' || (usage === 'staging' && location.hostname === STAGING_HOST);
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
