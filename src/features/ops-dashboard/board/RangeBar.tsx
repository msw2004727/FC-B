// 兩頁共用的期間列：7、30、60、90 天、全部、自訂。
import './board.css';
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';

import { boardT as t } from './board-strings';
import { FIXED_RANGES, type DateRange, type FixedRange, type RangeKey } from './board-types';
import { rangeDays, rangeError, type CustomStatus, type RangeError } from './range';

interface RangeBarProps {
  value: RangeKey;
  status: CustomStatus;
  /** 昨天（台北），日期最晚選到這天。 */
  lastDay: string;
  initial: DateRange;
  onPick: (range: FixedRange) => void;
  onSubmit: (range: DateRange) => void;
}

export function RangeBar({ value, status, lastDay, initial, onPick, onSubmit }: RangeBarProps): JSX.Element {
  const [open, setOpen] = useState(value === 'custom');
  const [form, setForm] = useState<DateRange>(initial);
  const [error, setError] = useState<RangeError | null>(null);
  const edit = (patch: Partial<DateRange>): void => {
    setForm({ ...form, ...patch });
    setError(null);
  };
  const send = (e: Event): void => {
    e.preventDefault();
    const bad = rangeError(form, lastDay);
    setError(bad);
    if (!bad) onSubmit(form);
  };
  const loading = status === 'loading';
  const days = rangeDays(form);
  let message = '';
  if (error) message = t(error, { date: lastDay.slice(5).replace('-', '/') });
  else if (status === 'error') message = t('customFailed', { range: t(`range.${value}`) });
  return (
    <div class="bd-range">
      <div class="bd-seg" role="group" aria-label={t('range')}>
        {FIXED_RANGES.map((key) => (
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
            {loading ? t('applying') : !error && status === 'error' ? t('retry') : t('apply')}
          </button>
          {message ? <span class="bd-error" role="alert">{message}</span> : days !== null && <span class="bd-days">{t('days', { count: days })}</span>}
        </form>
      )}
    </div>
  );
}
