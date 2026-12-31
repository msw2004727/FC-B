import { Fragment, type JSX } from 'preact';
import { openHttpAnchor } from '@/core/open-external';
import { ActionRingButton, useActionRingControl, type ActionRingControl } from '@/ui/action-ring';
import { UserTag } from '@/ui/UserTag';
import { getEventParticipantStats, presetCountOf, withPreset } from '../../data/participant-stats';
import { eventStartMs } from '../../data/terminal';
import type { UserRole } from '@/ui/Avatar';
import { count, safeImageUrl, type DetailEvent } from '../../data/detail-model';
import { parseEventDate, parseEventStartMs } from '@/core/event-time';
import { renderEventSocialLinksHtml } from '../../data/event-social-links';
import { formatTaipei, parseTaipei, taipeiParts } from '@/core/taipei-time';
import { getEventEarlyBirdCost, isEventEarlyBirdWindow } from '../../data/signup-restrictions';
import { getTeamReservationReleaseMeta } from '../../data/team-reservation-release';
import { buildRegCapacityBar } from '../../data/reg-capacity-bar';
import { RegCapacityBar } from './RegCapacityBar';
import { getCurrentLocale, lt } from '@/i18n/i18n';
import { useEventFormT, type EventFormT } from '../event-form/form-i18n';
import { durationText, ticketMonthText, ticketWeekdayText } from './detail-date-format';
import './event-detail-c2.css';
import './signup-a11y.css'; // 報名卡「已報」讀屏文字用 .fcb-sr-only


export type LegacyDetailEvent = DetailEvent & {
  minAge?: number;
  genderRestrictionEnabled?: boolean;
  allowedGender?: string;
  contact?: string;
  creatorTeamName?: string;
  socialLinksEnabled?: boolean;
  socialLinks?: unknown;
  viewCount?: number;
  earlyBirdEnabled?: unknown;
  earlyBirdCost?: unknown;
};

interface DelegateEntry {
  uid: string;
  name: string;
}

const RIBBON_TYPES = new Set(['friendly', 'camp', 'play', 'watch', 'course']);

type HeatPredictionKey = 'hot' | 'warm' | 'normal' | 'cold';

const HEAT_COLORS: Record<HeatPredictionKey, string> = {
  hot: '#dc2626',
  warm: '#f59e0b',
  normal: '#3b82f6',
  cold: '#059669',
};

const HEAT_LABEL_KEYS: Record<HeatPredictionKey, string> = {
  hot: 'detail.heat.hot',
  warm: 'detail.heat.warm',
  normal: 'detail.heat.normal',
  cold: 'detail.heat.cold',
};

/**
 * 照舊版 A `event-list.js#_calcHeatPrediction`（第 317～331 行）。
 */
export function calcHeatPrediction(
  event: LegacyDetailEvent,
  nowMs: number = Date.now(),
): HeatPredictionKey | null {
  const max = Number(event.max || 0);
  if (!max || max === 0) return null;
  const current = Number(event.current || 0);
  const fillRate = current / max;
  const startMs = eventStartMs(event);
  if (!startMs || startMs <= 0) {
    return fillRate >= 0.8 ? 'hot' : fillRate >= 0.5 ? 'warm' : 'normal';
  }
  const daysLeft = Math.max(0, (startMs - nowMs) / 86400000);
  if (fillRate >= 0.9) return 'hot';
  if (fillRate >= 0.7 && daysLeft > 3) return 'hot';
  if (fillRate >= 0.5) return 'warm';
  if (fillRate >= 0.3 && daysLeft > 7) return 'warm';
  if (fillRate < 0.15 && daysLeft < 3) return 'cold';
  return 'normal';
}

function getCoverRibbonMeta(event: LegacyDetailEvent, ft: EventFormT): { typeKey: string; label: string } {
  const raw = event.type || 'friendly';
  const typeKey = RIBBON_TYPES.has(raw) ? raw : 'friendly';
  return { typeKey, label: ft(`detail.ribbon.${typeKey}`) };
}

function getAllowedGender(event: LegacyDetailEvent): string {
  if (!event.genderRestrictionEnabled) return '';
  return event.allowedGender === '男' || event.allowedGender === '女'
    ? event.allowedGender
    : '';
}

function getGenderDetailText(allowedGender: string, ft: EventFormT): string {
  return allowedGender === '男' ? ft('detail.gender.male') : ft('detail.gender.female');
}

function extractDelegates(raw: unknown): DelegateEntry[] {
  if (!Array.isArray(raw)) return [];
  const list: DelegateEntry[] = [];
  for (const item of raw as unknown[]) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    const uid = typeof obj.uid === 'string' ? obj.uid.trim() : '';
    if (!name && !uid) continue;
    list.push({ uid, name: name || uid });
  }
  return list;
}

function calcCountdown(event: LegacyDetailEvent, nowMs: number, ft: EventFormT): string {
  // 照 A _calcCountdown。
  if (event.status === 'ended') return ft('detail.countdown.ended');
  if (event.status === 'cancelled') return ft('detail.countdown.cancelled');
  if (event.status === 'upcoming' && event.regOpenTime) return ft('detail.countdown.soon');
  // 沿用斜線日期限制；小時不補零（9:52）仍可解析。
  if (typeof event.date !== 'string' || (event.date.split(' ')[0] ?? '').split('/').length < 3) return '';
  const start = parseEventStartMs(event.date);
  if (start === null) return '';
  const diff = start - nowMs;
  if (diff <= 0) return ft('detail.countdown.ended');
  const totalMin = Math.floor(diff / 60000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  // C2 票根：倒數是距離活動開始（不是報名截止），前綴由「剩餘」改為「距開始」，數字算法不變。
  if (days > 0) return ft('detail.countdown.dh', { d: days, h: hours });
  if (hours > 0) return ft('detail.countdown.hm', { h: hours, m: mins });
  return ft('detail.countdown.m', { m: mins });
}

function formatRegOpenInfo(
  event: LegacyDetailEvent,
  nowMs: number,
  ft: EventFormT,
): { regStr: string; suffix: string; isUpcoming: boolean } | null {
  if (!event.regOpenTime) return null;
  // 解析與讀回必須同一套台北牆鐘。取代 new Date ＋ getFullYear／getHours，避免非 UTC+8 把開放報名顯示成另一天。
  const ms = parseTaipei(event.regOpenTime);
  if (ms === null) return null;
  const regStr = formatTaipei(ms, 'YYYY/MM/DD HH:mm');
  if (!regStr) return null;
  if (event.status === 'upcoming') {
    const diff = ms - nowMs;
    const totalMin = Math.max(0, Math.floor(diff / 60000));
    const days = Math.floor(totalMin / 1440);
    const hours = Math.floor((totalMin % 1440) / 60);
    const countdownTxt = days > 0
      ? ft('detail.regOpen.dh', { d: days, h: hours })
      : hours > 0
        ? ft('detail.regOpen.hm', { h: hours, m: totalMin % 60 })
        : ft('detail.regOpen.m', { m: totalMin });
    return { regStr, suffix: ft('detail.regOpen.wrap', { text: countdownTxt }), isUpcoming: true };
  }
  return { regStr, suffix: ft('detail.regOpen.opened'), isUpcoming: false };
}



interface TicketDate {
  month: string;
  day: string;
  weekday: string;
  time: string;
  duration: string;
}

/** C2 票根：月／日／星期與時間一律用台北牆鐘；結束時間早於開始（跨日）時不推算時長。 */
function getTicketDate(value: unknown, ft: EventFormT, locale: string): TicketDate | null {
  const parsed = parseEventDate(value);
  if (!parsed) return null;
  const start = taipeiParts(parsed.startMs);
  const end = parsed.explicitEndMs;
  const hasEnd = parsed.hasTime && end !== null && end > parsed.startMs;
  const time = parsed.hasTime
    ? formatTaipei(parsed.startMs, 'HH:mm') + (hasEnd ? `–${formatTaipei(end, 'HH:mm')}` : '')
    : '';
  let duration = '';
  if (hasEnd) {
    const totalMin = Math.round((end - parsed.startMs) / 60000);
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    duration = durationText(h, m, ft);
  }
  return {
    month: ticketMonthText(start.month, ft, locale),
    day: String(start.day).padStart(2, '0'),
    weekday: ticketWeekdayText(start.weekday, ft, locale),
    time,
    duration,
  };
}

type EvdIconName = 'pin' | 'nav' | 'flame' | 'cake' | 'gender' | 'shield' | 'lock' | 'msg' | 'door' | 'phone';

// 線條圖示（R-UI-002）；有 label 時給讀屏，沒有時當裝飾（外層按鈕自帶 aria-label）。
const EVD_ICON_PATHS: Record<EvdIconName, JSX.Element> = {
  pin: <><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" /><circle cx="12" cy="10" r="2.5" /></>,
  nav: <path d="M3 11l18-8-8 18-2-8z" />,
  flame: <path d="M12 21c4 0 7-2.7 7-6.5 0-3.6-3-5.5-4-9.5-2 1.5-3 3.5-3 5.5-1-1-2-2-2-3.5C7 9 5 11.5 5 14.5 5 18.3 8 21 12 21z" />,
  cake: <path d="M4 20h16v-7H4zM4 16h16M12 13V9M12 6.5V6" />,
  gender: <><circle cx="10" cy="14" r="5" /><path d="M14 10l6-6M15 4h5v5" /></>,
  shield: <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />,
  lock: <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  msg: <path d="M4 5h16v11H9l-5 4z" />,
  door: <path d="M5 21V4h11v17M3 21h18M13 12h.01" />,
  phone: <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" />,
};

function EvdIcon({ name, label, size = 16 }: { name: EvdIconName; label?: string; size?: number }): JSX.Element {
  return (
    <svg
      class="evd-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      focusable="false"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': 'true' })}
    >
      {EVD_ICON_PATHS[name]}
    </svg>
  );
}

export interface EventDetailCoverProps {
  event: LegacyDetailEvent;
  /** A 編輯 helper 的結果，不使用現場操作權。 */
  canEdit: boolean;
  onEdit: () => void;
  /** 編輯鈕右側的快速鈕：已結束／已取消是刪除，其餘是取消活動；條件由呼叫端判斷。 */
  quickAction?: 'delete' | 'cancel' | null;
  /** ring＝快速鈕自己的進度環；取消活動確認後送出期間由呼叫端推進。 */
  onQuickAction?: (ring: ActionRingControl) => void;
}

export function EventDetailCover({
  event,
  canEdit,
  onEdit,
  quickAction = null,
  onQuickAction,
}: EventDetailCoverProps): JSX.Element {
  const ft = useEventFormT();
  const quickRing = useActionRingControl();
  const coverImage = safeImageUrl(event.imageVariants?.cover || event.image);
  const ribbonMeta = getCoverRibbonMeta(event, ft);
  // 照 A `_renderEventDetailEditButton`。
  const editButton = canEdit ? (
    <button
      type="button"
      class="detail-cover-edit-btn"
      data-event-id={event.id || event._docId || event.docId || ''}
      onClick={click => {
        click.stopPropagation();
        onEdit();
      }}
    >
      <svg class="detail-cover-edit-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
        <path d="M18.4 2.6a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4 9.4-9.4z" />
      </svg>
      <span>{lt('活動編輯')}</span>
    </button>
  ) : null;
  // 站長 11-24：編輯鈕右側的快速鈕，外觀同賽事卡刪除鈕 .cpl-del；刪除用同一個垃圾桶圖示，取消活動用禁止圖示。
  // 確認流程在呼叫端。文案照本檔「活動編輯」用 lt()。
  const quickButton = quickAction && onQuickAction ? (
    <ActionRingButton
      control={quickRing}
      busyLabel={ft('detail.button.cancelBusy')}
      type="button"
      class="detail-cover-del-btn"
      data-quick-action={quickAction}
      aria-label={quickAction === 'delete' ? lt('刪除活動') : lt('取消活動')}
      onClick={click => {
        click.stopPropagation();
        onQuickAction(quickRing);
      }}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        {quickAction === 'delete'
          ? <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
          : <><circle cx="12" cy="12" r="8" /><path d="M6.5 6.5l11 11" /></>}
      </svg>
    </ActionRingButton>
  ) : null;
  const coverActions = editButton || quickButton ? (
    <div class="detail-cover-actions">{editButton}{quickButton}</div>
  ) : null;

  return (
    <div
      class="td-img-placeholder"
      id="detail-img-placeholder"
      data-i18n="活動圖片 800 × 300"
      style={coverImage ? 'border:none' : undefined}
    >
      {coverImage ? (
        <div class="detail-cover-media">
          <img
            class="detail-cover-image"
            src={coverImage}
            alt={event.title ?? ''}
            width={1200}
            height={450}
            loading="eager"
            fetchPriority="high"
            decoding="async"
          />
          <span class={`detail-cover-ribbon detail-cover-ribbon-${ribbonMeta.typeKey}`}>
            {ribbonMeta.label}
          </span>
          {coverActions}
        </div>
      ) : (
        <div class="detail-cover-media detail-cover-media-empty">
          <span class="detail-cover-placeholder-text">{ft('detail.card.imagePlaceholder')}</span>
          <span class={`detail-cover-ribbon detail-cover-ribbon-${ribbonMeta.typeKey}`}>
            {ribbonMeta.label}
          </span>
          {coverActions}
        </div>
      )}
    </div>
  );
}

export interface EventDetailInfoSectionProps {
  event: LegacyDetailEvent;
  /** 實際正取（detail-model#actualConfirmedCount），不可傳已含團隊未報的 event.current。 */
  confirmedCount: number;
  waitlistCount: number;
  nowMs: number;
  roles: Record<string, UserRole | undefined>;
  onOpenProfile: (uid: string) => void;
  onContactHost: () => void;
  onOpenTeam: (teamId: string) => void;
  teamSplitSlot?: JSX.Element | null;
  teamReservationReleaseSlot?: JSX.Element | null;
}

export function EventDetailInfoSection({
  event,
  confirmedCount,
  waitlistCount,
  nowMs,
  roles,
  onOpenProfile,
  onContactHost,
  onOpenTeam,
  teamSplitSlot,
  teamReservationReleaseSlot,
}: EventDetailInfoSectionProps): JSX.Element {
  const ft = useEventFormT();
  const locale = getCurrentLocale();
  const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(event.location ?? '')}`;
  const openMap = (click: JSX.TargetedMouseEvent<HTMLAnchorElement>): void => {
    openHttpAnchor(click, mapUrl);
  };
  const ticket = getTicketDate(event.date, ft, locale);
  const regOpen = formatRegOpenInfo(event, nowMs, ft);
  const feeEnabled = event.feeEnabled ?? count(event.fee) > 0;
  const fee = feeEnabled ? count(event.fee) : 0;
  const maxCount = count(event.max);
  const stats = getEventParticipantStats(event, []);
  const reservedCount = stats.reservedRemainingCount;
  const isEnded = event.status === 'ended' || event.status === 'cancelled';
  const countdown = calcCountdown(event, nowMs, ft);
  const minAge = count(event.minAge);
  const allowedGender = getAllowedGender(event);
  const heatPrediction = isEnded ? null : calcHeatPrediction(event, nowMs);
  const earlyBirdCost = isEventEarlyBirdWindow(event, new Date(nowMs)) ? getEventEarlyBirdCost(event) : 0;

  // C2 報名卡：剩餘＝上限扣正取與團隊保留（同 A 的 occupied 算法）；沒有的項目不出現。
  const remainingCount = maxCount > 0 ? Math.max(0, maxCount - confirmedCount - reservedCount) : 0;
  // 團隊預留自動釋出：倒數用頁面既有的 nowMs（每 30 秒 tick），純顯示、不讀 Firestore。
  const releaseMeta = getTeamReservationReleaseMeta(event, reservedCount, nowMs);
  const reservedSegment: JSX.Element | string = releaseMeta.kind === 'released'
    ? ft('detail.card.teamHoldReleased')
    : releaseMeta.kind === 'countdown'
      ? (
        <>
          {ft('detail.card.teamHoldCountdown', { n: reservedCount })}
          <span class={`evd-reg-release${releaseMeta.soon ? ' is-soon' : ''}`}>{releaseMeta.text}</span>
        </>
      )
      : reservedCount > 0 ? ft('detail.card.teamHold', { n: reservedCount }) : '';
  const capacityMetaParts = [
    maxCount > 0 ? ft('detail.card.remaining', { n: remainingCount }) : '',
    reservedSegment,
    waitlistCount > 0 ? ft('detail.card.waitlist', { n: waitlistCount }) : '',
  ].filter(part => part !== '');
  const capacityMeta = capacityMetaParts.length > 0
    ? capacityMetaParts.map((part, index) => (
      <Fragment key={index}>{index > 0 ? ' · ' : ''}{part}</Fragment>
    ))
    : null;
  // 團主已約好的人只加在顯示的人數；剩餘、額滿、熱度仍只看平台名額（站長 12-30）。
  const preset = presetCountOf(event);
  const shown = withPreset(preset, confirmedCount, maxCount);
  const regBar = buildRegCapacityBar({
    teamReservationSummaries: (event as { teamReservationSummaries?: unknown }).teamReservationSummaries,
    confirmedCount,
    reservedRemainingCount: reservedCount,
    waitlistCount,
    maxCount,
    presetCount: preset,
  });
  const hasRegChips = feeEnabled || !!heatPrediction || earlyBirdCost > 0 || !!regOpen;

  const hostUid = (event.creatorUid ?? '').trim();
  const hostName = (event.creator || event.creatorName || hostUid).trim();
  const delegates = extractDelegates(event.delegates);
  const teamDisplayName = event.creatorTeamName || ft('detail.card.defaultClub');
  const hasConditions = minAge > 0 || !!allowedGender || !!event.teamOnly || !!event.privateEvent;

  return (
    <>
      <div class="evd-ticket">
        {ticket && (
          <div class="evd-ticket-stub">
            <span class="evd-ticket-mo">{ticket.month}</span>
            <span class="evd-ticket-day">{ticket.day}</span>
            <span class="evd-ticket-wd">{ticket.weekday}</span>
          </div>
        )}
        <div class="evd-ticket-main">
          <div class="evd-ticket-time" data-detail-field="date">
            {ticket?.time || (event.date ?? '')}
          </div>
          <div class="evd-ticket-sub">
            {ticket?.duration && <span>{ticket.duration}</span>}
            {ticket?.duration && countdown && <span aria-hidden="true">{' · '}</span>}
            <span
              data-detail-field="countdown"
              style={`color:${isEnded ? 'var(--text-muted)' : 'var(--primary)'};font-weight:600`}
            >
              {countdown}
            </span>
          </div>
          <div class="evd-ticket-loc" data-detail-field="location">
            <EvdIcon name="pin" label={ft('detail.icon.location')} />
            <a class="evd-ticket-loc-link" href={mapUrl} rel="noopener" onClick={openMap}>
              {event.location ?? ''}
            </a>
            <a class="evd-icon-btn evd-icon-btn-sm" href={mapUrl} rel="noopener" aria-label={ft('detail.icon.nav')} title={ft('detail.icon.nav')} onClick={openMap}>
              <EvdIcon name="nav" />
            </a>
          </div>
        </div>
      </div>

      <section class="evd-card">
        <h3 class="evd-card-title">{ft('detail.card.signups')}</h3>
        <div class="evd-reg-head" data-detail-field="capacity-count">
          <span class="evd-reg-count">
            <span class="fcb-sr-only">{ft('detail.card.joined')}</span>
            {`${shown.joined}/${shown.max}`}
          </span>
          {capacityMeta && <span class="evd-reg-meta">{capacityMeta}</span>}
        </div>
        {regBar && <RegCapacityBar model={regBar} />}
        {teamReservationReleaseSlot}
        {hasRegChips && (
          <div class="evd-chips">
            {feeEnabled && (
              <span class="evd-chip evd-chip-fee" data-detail-field="fee">
                {fee > 0 ? `NT$${fee}` : ft('detail.card.free')}
              </span>
            )}
            {heatPrediction && (
              <span class="evd-chip evd-chip-tint" data-detail-field="heat" style={`color:${HEAT_COLORS[heatPrediction]}`}>
                <EvdIcon name="flame" label={ft('detail.icon.heat')} size={14} />
                <span style={`color:${HEAT_COLORS[heatPrediction]};font-weight:600;white-space:nowrap`}>
                  {ft(HEAT_LABEL_KEYS[heatPrediction])}
                </span>
              </span>
            )}
            {earlyBirdCost > 0 && (
              <span class="evd-chip evd-chip-tint evd-chip-early" data-detail-field="early-bird">
                {ft('detail.card.earlyBird', { n: earlyBirdCost })}
              </span>
            )}
            {regOpen && (
              <span class="evd-chip" data-detail-field="registration-open">
                <EvdIcon name="door" label={ft('detail.icon.regOpen')} size={14} />
                {regOpen.isUpcoming ? (
                  <span style="color:var(--info);font-weight:600">
                    {`${regOpen.regStr}${regOpen.suffix}`}
                  </span>
                ) : (
                  `${regOpen.regStr}${regOpen.suffix}`
                )}
              </span>
            )}
          </div>
        )}
      </section>

      {teamSplitSlot}

      {hasConditions && (
        <section class="evd-card" data-evd-card="conditions">
          <h3 class="evd-card-title">{ft('detail.card.conditions')}</h3>
          {minAge > 0 && (
            <div class="evd-line" data-detail-field="age-limit">
              <EvdIcon name="cake" label={ft('detail.icon.age')} />
              <span>{ft('detail.card.minAge', { n: minAge })}</span>
            </div>
          )}
          {allowedGender && (
            <div class="evd-line" data-detail-field="gender-limit">
              <EvdIcon name="gender" label={ft('detail.icon.gender')} />
              <span>{getGenderDetailText(allowedGender, ft)}</span>
            </div>
          )}
          {event.teamOnly && (
            <div class="evd-line" data-detail-field="team-limit">
              <EvdIcon name="shield" label={ft('detail.icon.teamOnly')} />
              <span>
                {event.creatorTeamId ? (
                  <>
                    {/* 照 A showTeamDetail */}
                    <a
                      href="javascript:void(0)"
                      class="evd-team-link"
                      onClick={(ev) => {
                        ev.preventDefault();
                        if (event.creatorTeamId) onOpenTeam(event.creatorTeamId);
                      }}
                    >
                      {teamDisplayName}
                    </a>
                    {ft('detail.card.teamSuffix')}
                  </>
                ) : (
                  ft('detail.card.teamOnly', { name: teamDisplayName })
                )}
              </span>
            </div>
          )}
          {event.privateEvent && (
            <div class="evd-line" data-detail-field="private-visibility">
              <EvdIcon name="lock" label={ft('detail.icon.visibility')} />
              <span>{ft('detail.card.privateLink')}</span>
            </div>
          )}
        </section>
      )}

      <section class="evd-card">
        <h3 class="evd-card-title">{ft('detail.card.hostTeam')}</h3>
        <div class="evd-host-row" data-detail-field="host">
          <span class="participant-list evd-tag-list">
            <UserTag
              uid={hostUid}
              name={hostName || ft('detail.card.unnamedUser')}
              role={roles[hostUid]}
              disabled={!hostUid}
              onOpenProfile={onOpenProfile}
            />
          </span>
          <span class="evd-muted">{ft('detail.card.host')}</span>
          {/* 照 A contactEventOrganizer */}
          <button
            type="button"
            class="evd-icon-btn evd-host-contact"
            aria-label={ft('detail.card.contactHost')}
            title={ft('detail.card.contactHost')}
            onClick={onContactHost}
          >
            <EvdIcon name="msg" />
          </button>
        </div>

        {delegates.length > 0 && (
          <div class="evd-delegate-row" data-detail-field="delegates">
            <span class="participant-list evd-tag-list">
              {delegates.map((d, idx) => (
                <UserTag
                  key={`${d.uid || d.name}-${idx}`}
                  uid={d.uid}
                  name={d.name}
                  role={d.uid ? roles[d.uid] : undefined}
                  disabled={!d.uid}
                  onOpenProfile={onOpenProfile}
                />
              ))}
            </span>
            <span class="evd-muted">{ft('detail.card.delegate')}</span>
          </div>
        )}

        {event.contact && (
          <div class="evd-line" data-detail-field="contact">
            <EvdIcon name="phone" label={ft('detail.icon.contact')} />
            <span class="evd-line-text">{event.contact}</span>
          </div>
        )}

        {event.socialLinksEnabled && (
          <div class="evd-social-row" data-detail-field="social-links">
            <span
              class="event-social-link-list"
              dangerouslySetInnerHTML={{ __html: renderEventSocialLinksHtml(event.socialLinks) }}
              onClick={(event) => {
                const raw = event.target;
                if (!(raw instanceof Element)) return;
                const anchor = raw.closest('a');
                if (!anchor || !event.currentTarget.contains(anchor)) return;
                openHttpAnchor(event, anchor.getAttribute('href') ?? '');
              }}
            />
          </div>
        )}
      </section>

      {/* A showEventDetail：有注意事項才顯示整個區塊 */}
      {event.notes && (
        <div class="detail-section" data-detail-field="notes">
          <div class="detail-section-title">{ft('detail.card.notes')}</div>
          <p style="font-size:.85rem;color:var(--text-secondary);line-height:1.7;white-space:pre-wrap">
            {event.notes}
          </p>
        </div>
      )}
    </>
  );
}


