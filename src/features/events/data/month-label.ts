import { formatDate } from '@/i18n/i18n';

/** 非中文介面的年月標題（例：December 2026）。用 UTC 月中組日期並以 UTC 顯示，任何時區都不會跨月。 */
export function localizedMonth(year: number, month: number): string {
  return formatDate(Date.UTC(year, month - 1, 15), { year: 'numeric', month: 'long', timeZone: 'UTC' });
}
