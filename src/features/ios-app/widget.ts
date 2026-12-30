// iPhone App「我的下一場活動」小工具的網頁端（格式以 App 的 WidgetPayload.swift 為準）。
// 資料用首頁已讀好的結果；只有報名／取消後、而且使用者放了小工具，才多讀一次。
// 只送白名單欄位。畫面不等回覆，失敗安靜略過。只在 iOS App 內載入。

import { on } from '@/core/events';
import { parseEventDate } from '@/core/event-time';
import {
  loadNextActivityLoad,
  registrationStatusMeta,
  resolveNextActivity,
  type NextActivityResult,
} from '@/features/home/data/next-activity';

import { accountReady, appHas, currentAccount, onAccount, postApp } from './bridge';
import { clip, nextDayIfEarlier, tidy } from './clip';

const TEXT_MAX = 100;
const MERGE_MS = 2000;
/** 同網站的 PUBLIC_ID；App 不收其他樣子的代號。 */
const EVENT_ID = /^[A-Za-z0-9_-]{1,120}$/;

interface WidgetEvent {
  id: string;
  title: string;
  location: string;
  startMs: number;
  endMs?: number;
  status: string;
}

interface WidgetSet extends Record<string, unknown> {
  type: 'widget.set';
  uid: string;
  state: 'event' | 'none';
  savedAt: number;
  event?: WidgetEvent;
}

/** 等 account.set 成功才送得出去的最新一筆。 */
let pending: WidgetSet | null = null;
let account: string | null | undefined;
/** 每次報名、取消、換帳號就加一；舊的重讀結果丟掉。 */
let round = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
/** 剛取消的活動：讀取不完整時又帶回來就不收。 */
const cancelled = new Set<string>();
let started = false;

function flush(): void {
  if (!pending || !accountReady(pending.uid)) return;
  const message = pending;
  pending = null;
  void postApp(message);
}

function accountChanged(): void {
  const now = currentAccount();
  if (now !== account) {
    if (account !== undefined) {
      round += 1;
      clearTimeout(timer);
      cancelled.clear();
    }
    account = now;
    if (pending && pending.uid !== now) pending = null;
  }
  flush();
}

export function startWidget(): void {
  if (started) return;
  started = true;
  account = currentAccount();
  onAccount(accountChanged);
  on('registration:created', ({ userId }) => { void changed(userId); });
  on('registration:cancelled', ({ userId, eventId }) => { void changed(userId, eventId); });
}

function toEvent(result: NextActivityResult): WidgetEvent | null {
  const { event, registration, managedRole } = result;
  const id = String(event.id ?? '');
  const date = parseEventDate(event.date);
  if (!EVENT_ID.test(id) || !date?.hasTime) return null;
  const end = date.explicitEndMs;
  return {
    id,
    title: clip(tidy(event.title) || '未命名活動', TEXT_MAX),
    location: clip(tidy(event.location), TEXT_MAX),
    startMs: date.startMs,
    ...(end === null ? {} : { endMs: nextDayIfEarlier(date.startMs, end) }),
    status: registrationStatusMeta(registration ?? (managedRole ? { managedRole } : null)).key,
  };
}

/** result 是 null＝查完沒有下一場。讀取有失敗時不能這樣說。 */
async function give(uid: string, result: NextActivityResult | null, savedAt: number): Promise<void> {
  const load = await loadNextActivityLoad();
  const incomplete = load.nextActivityReadIncomplete(uid);
  if (incomplete && (!result || cancelled.has(String(result.event.id)))) return;
  const current = currentAccount();
  // undefined＝登入狀態還沒交到這裡，先留著；是別人就丟
  if (current !== undefined && current !== uid) return;
  const event = result ? toEvent(result) : undefined;
  if (event === null) return;
  if (!incomplete) cancelled.clear();
  pending = { type: 'widget.set', uid, state: event ? 'event' : 'none', savedAt, ...(event ? { event } : {}) };
  flush();
}

/** 首頁讀完下一場（或確定沒有）時呼叫。 */
export async function widgetNext(uid: string, result: NextActivityResult | null): Promise<void> {
  const savedAt = Date.now();
  if (!(await appHas('widget'))) return;
  startWidget();
  await give(uid, result, savedAt);
}

/** 報名或取消成功。eventId 有值＝取消：App 顯示中的正好是那場就先清掉。 */
async function changed(uid: string, eventId?: string): Promise<void> {
  if (uid !== currentAccount()) return;
  if (eventId !== undefined) {
    cancelled.add(eventId);
    if (pending?.event?.id === eventId) pending = null;
  }
  if (!accountReady(uid)) return;
  const mine = ++round;
  clearTimeout(timer);
  const reply = await postApp(eventId !== undefined && EVENT_ID.test(eventId)
    ? { type: 'widget.clear', uid, eventId }
    : { type: 'widget.status' });
  if (reply?.ok !== true || reply.installed !== true || mine !== round) return;
  timer = setTimeout(() => { reread(uid, mine).catch(() => undefined); }, MERGE_MS);
}

async function reread(uid: string, mine: number): Promise<void> {
  if (mine !== round || !accountReady(uid)) return;
  const savedAt = Date.now();
  const result = await resolveNextActivity({}, uid);
  if (mine !== round || !accountReady(uid)) return;
  await give(uid, result, savedAt);
}
