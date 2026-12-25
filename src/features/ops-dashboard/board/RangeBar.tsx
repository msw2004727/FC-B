// 兩頁共用的期間列：7、30、60、90 天、全部、自訂。
import './board.css';
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';

import { boardT as t, type BoardStringKey } from './board-strings';
import { FIXED_RANGES, type DateRange, type FixedRange, type RangeKey } from './board-types';
import { rangeDays, rangeError, type CustomStatus, type RangeError, type RangeFailure } from './range';

const BY_REASON = new Map<string, BoardStringKey>([
  ['no_permission', 'fail.permission'],
  ['sign_in', 'fail.signIn'],
  ['rate', 'fail.rate'],
  ['bad_date', 'err.dates'],
  ['order', 'err.order'],
  ['too_long', 'err.range'],
  ['expired', 'fail.expired'],
]);
const slash = (ymd: string): string => ymd.replace(/-/g, '/');

/** 後端的原因換成一句話；認不得的一律「讀取失敗，仍顯示原來的期間」。 */
export function failureText({ reason, day }: RangeFailure, value: RangeKey): string {
  if (reason === 'future' && day) return t('err.future', { date: slash(day).slice(5) });
  if (reason === 'before_data' && day) return t('fromDay', { date: slash(day) });
  const key = BY_REASON.get(reason);
  return key ? t(key) : t('customFailed', { range: t(`range.${value}`) });
}

interface RangeBarProps {
  value: RangeKey;
  status: CustomStatus;
  failure?: RangeFailure | null;
  /** 後端已經有資料的固定期間；沒有的不畫。 */
  available?: readonly FixedRange[];
  /** 資料截止日，日期最晚選到這天。 */
  lastDay: string;
  initial: DateRange;
  /** 「全部」從哪天開始、自訂被改成從哪天開始；空字串不顯示。 */
  note?: string;
  onPick: (range: FixedRange) => void;
  onSubmit: (range: DateRange) => void;
}

export function RangeBar({ value, status, failure, available = FIXED_RANGES, lastDay, initial, note = '', onPick, onSubmit }: RangeBarProps): JSX.Element {
  const [open, setOpen] = useState(value === 'custom');
  const [form, setForm] = useState<DateRange>(initial);
  const [error, setError] = useState<RangeError | null>(null);
  /** 改過日期，上一次的失敗就不再適用。 */
  const [edited, setEdited] = useState(false);
  const edit = (patch: Partial<DateRange>): void => {
    setForm({ ...form, ...patch });
    setError(null);
    setEdited(true);
  };
  const send = (e: Event): void => {
    e.preventDefault();
    const bad = rangeError(form, lastDay);
    setError(bad);
    setEdited(false);
    if (!bad) onSubmit(form);
  };
  const loading = status === 'loading';
  const failed = status === 'error' && !edited;
  const days = rangeDays(form);
  let message = '';
  if (error) message = t(error, { date: slash(lastDay).slice(5) });
  else if (failed) message = failureText(failure ?? { reason: 'read_failed' }, value);
  return (
    <div class="bd-range">
      <div class="bd-seg" role="group" aria-label={t('range')}>
        {FIXED_RANGES.filter((key) => available.includes(key)).map((key) => (
          <button key={key} type="button" aria-pressed={!open && value === key} onClick={() => { setOpen(false); setError(null); onPick(key); }}>
            {t(`range.${key}`)}
          </button>
        ))}
        <button type="button" aria-pressed={open} aria-expanded={open} onClick={() => setOpen(true)}>{t('range.custom')}</button>
      </div>
      {open && (
        <form class="bd-dates" onSubmit={send} noValidate>
          <input type="date" aria-label={t('start')} value={form.start} max={lastDay} onInput={(e) => edit({ start: e.currentTarget.value })} />
          <span aria-hidden="true">–</span>
          <input type="date" aria-label={t('end')} value={form.end} max={lastDay} onInput={(e) => edit({ end: e.currentTarget.value })} />
          <button type="submit" class="bd-apply" disabled={loading}>
            {loading ? t('applying') : !error && failed ? t('retry') : t('apply')}
          </button>
          {message ? <span class="bd-error" role="alert">{message}</span> : (note && value === 'custom' && !edited) ? <span class="bd-days">{note}</span> : days !== null && <span class="bd-days">{t('days', { count: days })}</span>}
        </form>
      )}
      {!open && note && <p class="bd-since">{note}</p>}
    </div>
  );
}
