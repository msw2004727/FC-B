// iPhone App「加入行事曆」的網頁端（欄位規則以 App 的 CalendarPayload.swift 為準）。
// 只從 events/data/event-calendar.ts 動態載入，而且 App 要有 toosterxApp 通道。

import { on } from '@/core/events';
import { getLastKnownAuthUid } from '@/data/auth';
import {
  loadEventFormDict,
  makeEventFormT,
  type EventFormT,
} from '@/features/events/components/event-form/form-i18n';
import type { ShareEvent } from '@/features/events/data/event-share-builders';
import { getCurrentLocale, lt } from '@/i18n/i18n';
import { appConfirm } from '@/ui/AppConfirm';

import { appHas, postApp } from './bridge';
import { clip } from './clip';
import type { AppReply } from './types';

const TEXT_MAX = 200;
const NOTES_MAX = 2000;
const HOUR_MS = 60 * 60 * 1000;
/** 同網站的 PUBLIC_ID；App 不收其他樣子的代號。 */
const EVENT_ID = /^[A-Za-z0-9_-]{1,120}$/;

export interface AppCalendarOptions {
  signal: AbortSignal;
  showToast: (message: string) => void;
  /** 使用者本人在這場是候補。 */
  waitlisted?: boolean;
}

/** App 端「空白」的範圍比 trim() 多 NEL 與零寬空白。 */
const tidy = (value: string | undefined): string =>
  String(value ?? '').replace(/^[\s\u0085\u200B]+|[\s\u0085\u200B]+$/g, '');

/** 備註：候補、費用、注意事項、提醒。太長只截注意事項。 */
function buildNotes(event: ShareEvent, waitlisted: boolean, t: EventFormT): string {
  const fee = event.feeEnabled !== false && typeof event.fee === 'number' && event.fee > 0 ? event.fee : 0;
  const head = [
    ...(waitlisted ? [t('calendar.waitlisted')] : []),
    ...(fee ? [t('calendar.fee', { fee })] : []),
  ];
  const tail = t('calendar.disclaimer');
  const room = NOTES_MAX - [...head, '', tail].join('\n').length;
  const body = clip(tidy(event.notes), room);
  return [...head, ...(body ? [body] : []), tail].join('\n');
}

function endOf(start: number, end: number): number {
  // 網站的時間解析不跨日（23:00~01:00 會得到較早的結束）；App 要求結束晚於開始
  if (end > start) return end;
  return end < start ? end + 24 * HOUR_MS : start + 2 * HOUR_MS;
}

/**
 * 回 false＝這個 App 不能用原生行事曆（呼叫端照舊開 Google 行事曆）。
 * 換頁、換帳號、登出之後晚到的回覆不提示、不重送。
 */
export async function addViaApp(
  event: ShareEvent,
  range: { start: Date; end: Date },
  { signal, showToast, waitlisted = false }: AppCalendarOptions,
): Promise<boolean> {
  const uid = getLastKnownAuthUid();
  const path = location.pathname;
  let switched = false;
  const off = on('auth:changed', (next) => {
    if (uid !== undefined && next.uid !== uid) switched = true;
  });
  const stale = (): boolean => signal.aborted || switched || location.pathname !== path;
  try {
    const eventId = String(event.id ?? '');
    if (!EVENT_ID.test(eventId) || !(await appHas('calendar'))) return false;
    const t = makeEventFormT(await loadEventFormDict(getCurrentLocale()).catch(() => ({})));
    if (stale()) return true;
    const start = range.start.getTime();
    const message = {
      type: 'calendar.add',
      eventId,
      title: clip(tidy(event.title) || t('calendar.untitled'), TEXT_MAX),
      location: clip(tidy(event.location), TEXT_MAX),
      startMs: start,
      endMs: endOf(start, range.end.getTime()),
      notes: buildNotes(event, waitlisted, t),
    };

    let reply = await send(message, signal);
    if (stale()) return true;
    const asked = reply?.ok === true ? reply.result : undefined;
    if (asked === 'time-changed' || asked === 'already-added') {
      const changed = asked === 'time-changed';
      const again = await appConfirm(t(changed ? 'calendar.timeChanged' : 'calendar.alreadyAdded'), {
        okText: t(changed ? 'calendar.addNewTime' : 'calendar.addAgain'),
        danger: false,
      });
      if (!again || stale()) return true;
      reply = await send({ ...message, confirmed: true }, signal);
      if (stale()) return true;
    }
    const outcome = resultKey(reply);
    if (outcome) showToast(t(outcome));
    return true;
  } catch {
    if (!stale()) showToast(lt('events.detailPage.actionError', '操作失敗，請稍後重試。'));
    return true;
  } finally {
    off();
  }
}

/** 不設逾時（使用者可能在系統畫面停很久）；離開畫面就不再等。 */
async function send(message: Record<string, unknown>, signal: AbortSignal): Promise<AppReply | null> {
  let stop = (): void => undefined;
  const left = new Promise<null>((done) => {
    stop = () => done(null);
    signal.addEventListener('abort', stop);
  });
  try {
    return await Promise.race([postApp(message), left]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

/** 要提示的字；使用者取消不提示。原生的錯誤代碼不顯示給使用者。 */
function resultKey(reply: AppReply | null): string | null {
  if (reply?.ok === true) {
    if (reply.result === 'saved') return 'calendar.saved';
    return reply.result === 'canceled' ? null : 'calendar.failed';
  }
  if (reply?.reason === 'busy') return 'calendar.busy';
  return reply?.reason === 'not-allowed' ? 'calendar.notAllowed' : 'calendar.failed';
}
