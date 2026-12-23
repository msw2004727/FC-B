import { describe, expect, it } from 'vitest';
import en from '../../locales-lazy/en.json';
import { makeEventFormT } from '../event-form/form-i18n';
import { durationText, ticketMonthText, ticketWeekdayText } from './detail-date-format';

function flatten(
  obj: Record<string, unknown>,
  prefix = '',
  out: Record<string, string> = {},
): Record<string, string> {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      flatten(v as Record<string, unknown>, key, out);
    } else {
      out[key] = String(v);
    }
  }
  return out;
}

const zhT = makeEventFormT({});
const enT = makeEventFormT(flatten(en as Record<string, unknown>));

describe('detail-date-format', () => {
  it('zh-TW', () => {
    expect(ticketMonthText(12, zhT, 'zh-TW')).toBe('12 月');
    expect(ticketWeekdayText(0, zhT, 'zh-TW')).toBe('週日');
    expect(durationText(2, 0, zhT)).toBe('2 小時');
    expect(durationText(1, 30, zhT)).toBe('1 小時 30 分');
    expect(durationText(0, 45, zhT)).toBe('45 分鐘');
  });

  it('en', () => {
    expect(ticketMonthText(12, enT, 'en')).toBe('Dec');
    expect(ticketWeekdayText(0, enT, 'en')).toBe('Sun');
  });
});
