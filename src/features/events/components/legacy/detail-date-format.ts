import type { EventFormT } from '../event-form/form-i18n';

/** 票根月份：中文用「12 月」，其他語系用 Intl 短月份。 */
export function ticketMonthText(month: number, ft: EventFormT, locale: string): string {
  if (locale.startsWith('zh')) return ft('detail.ticket.month', { m: month });
  return new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' })
    .format(new Date(Date.UTC(2000, month - 1, 1)));
}

/** 票根星期：中文用「週日」等，其他語系用 Intl 短星期（2000-01-02 是星期日）。 */
export function ticketWeekdayText(weekday: number, ft: EventFormT, locale: string): string {
  if (locale.startsWith('zh')) {
    const names = ft('detail.ticket.weekdayNames').split(',');
    return ft('detail.ticket.weekday', { d: names[weekday] ?? '' });
  }
  return new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' })
    .format(new Date(Date.UTC(2000, 0, 2 + weekday)));
}

/** 時長：2 小時 / 1 小時 30 分 / 45 分鐘。 */
export function durationText(h: number, m: number, ft: EventFormT): string {
  if (h > 0) {
    return m > 0
      ? ft('detail.duration.hm', { h, m })
      : ft('detail.duration.h', { h });
  }
  return ft('detail.duration.m', { m });
}
