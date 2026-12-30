import { describe, expect, it } from 'vitest';
import { buildCapacityTagModel } from './capacity-tag';
import { presetCountOf } from './participant-stats';
import { buildCalendarDescription } from './event-calendar';
import { buildMultiDateForms, createDefaultFormState, formCapacity, formStateFromEvent, PRESET_OVER_LIMIT_MESSAGE, TOTAL_OVER_LIMIT_MESSAGE, PRESET_TOO_MANY_MESSAGE, toCreateEventForm, validateEventForm, type EventFormState } from './event-form-model';
import { buildShareCapacityText } from './event-share-builders';
import { buildRegCapacityBar } from './reg-capacity-bar';
import { getTeamCap } from './team-split';
import { timelineBarBackground } from './timeline-capacity-bar';
import { applyLastEvent } from './last-event-form';
import type { EventDoc } from './types';

const ev = (extra: object = {}): EventDoc => ({ id: 'e1', status: 'open', type: 'play', max: 8, current: 5, realCurrent: 5, waitlist: 0, ...extra }) as EventDoc;
const state = (max: string, presetCount: string): EventFormState => ({
  ...createDefaultFormState(), title: '週三踢球', location: '台北市大安運動中心', dateVal: '2030-01-02', startTime: '19:00', endTime: '21:00',
  sportTag: 'football', region: '北部', cities: ['台北市'], max, presetCount,
});

describe('已有人數 presetCount', () => {
  it('缺欄、0、壞值都當 0，結果和沒有這個欄位完全相同', () => {
    for (const bad of [undefined, null, 0, -3, NaN, '16', {}, 2.5, 1000, Infinity]) expect(presetCountOf({ presetCount: bad })).toBe(0);
    expect(presetCountOf({ presetCount: 999 })).toBe(999);
    expect(buildCapacityTagModel(ev({ presetCount: 0 }), 'open')).toEqual({ confirmed: 5, max: 8, state: 'open', long: false });
    const input = { teamReservationSummaries: [], confirmedCount: 5, reservedRemainingCount: 0, waitlistCount: 0, maxCount: 8 };
    expect(buildRegCapacityBar({ ...input, presetCount: 0 })).toEqual(buildRegCapacityBar(input));
  });

  it('各讀取端對壞值口徑一致：都和沒有這個欄位相同', () => {
    for (const presetCount of ['16', 2.5, -1, 1000, Infinity, true]) {
      const bad = ev({ presetCount });
      expect(buildCapacityTagModel(bad, 'open')).toEqual(buildCapacityTagModel(ev(), 'open'));
      expect(buildShareCapacityText(bad as never, 0)).toBe(buildShareCapacityText(ev() as never, 0));
      expect(buildCalendarDescription(bad as never)).toBe(buildCalendarDescription(ev() as never));
      expect(formStateFromEvent(bad)).toMatchObject({ max: '8', presetCount: '0' });
    }
  });

  it('上限：已有人數 999、總人數 10000；編輯沒有已有人數的舊活動不擋', () => {
    const now = new Date('2029-12-01T00:00:00Z');
    expect(validateEventForm(state('2000', '999'), now)).toEqual({ ok: true });
    expect(validateEventForm(state('2000', '1000'), now)).toEqual({ ok: false, message: PRESET_OVER_LIMIT_MESSAGE });
    expect(validateEventForm(state('10000', '0'), now)).toEqual({ ok: true });
    expect(validateEventForm(state('10001', '0'), now)).toEqual({ ok: false, message: TOTAL_OVER_LIMIT_MESSAGE });
    expect(validateEventForm({ ...state('10001', '0'), eventId: 'e1' }, now)).toEqual({ ok: true });
    expect(validateEventForm({ ...state('10001', '5'), eventId: 'e1' }, now)).toEqual({ ok: false, message: TOTAL_OVER_LIMIT_MESSAGE });
  });

  it('一次開多天：每天都帶同一個已有人數', () => {
    const s = state('24', '16');
    const forms = buildMultiDateForms(toCreateEventForm(s, '主辦'), ['2030-01-02', '2030-01-09'], s);
    expect(forms.map(f => [f.max, f.presetCount])).toEqual([[8, 16], [8, 16]]);
  });

  it('顯示＝已有＋已報／總人數；狀態只看平台名額', () => {
    expect(buildCapacityTagModel(ev({ presetCount: 16 }), 'open')).toMatchObject({ confirmed: 21, max: 24, state: 'open' });
    expect(buildCapacityTagModel(ev({ presetCount: 16, current: 8, realCurrent: 8 }), 'open')).toMatchObject({ confirmed: 24, max: 24, state: 'full' });
    expect(buildShareCapacityText(ev({ presetCount: 16 }) as never, 0)).toContain('已報 21／24 人');
    expect(buildCalendarDescription(ev({ presetCount: 16 }) as never)).toContain('名額：21/24 人');
  });

  it('計量條：已有人數排最前、比例以總人數算，額滿畫到底', () => {
    const bar = (confirmedCount: number) => buildRegCapacityBar({ teamReservationSummaries: [], confirmedCount, reservedRemainingCount: 0, waitlistCount: 0, maxCount: 8, presetCount: 16 })!;
    expect(bar(5).segments.map((s) => [s.key, s.count])).toEqual([['preset', 16], ['general', 5]]);
    expect(bar(5).segments[0]!.pct).toBeCloseTo(66.667, 2);
    expect(bar(5).legend.map((s) => s.labelKey)).toEqual(['preset', 'joined']);
    expect(bar(0).legend).toHaveLength(1);
    expect(timelineBarBackground(bar(8), 8 + 16)).toContain('var(--accent) 100%');
    expect(timelineBarBackground(bar(5), 8 + 16)).not.toContain('var(--accent) 100%');
  });

  it('列表計量條：橘→綠、橘→藍用漸層銜接（經中間色、沒有透明細縫）', () => {
    const base = { teamReservationSummaries: [], confirmedCount: 5, reservedRemainingCount: 0, waitlistCount: 0, maxCount: 8, presetCount: 16 };
    const green = timelineBarBackground(buildRegCapacityBar(base)!, 24);
    expect(green).toMatch(/var\(--bar-preset\) 60\.67%, var\(--bar-preset-mix\) [\d.]+%, var\(--accent\) 72\.67%/);
    expect(green.indexOf('transparent')).toBeGreaterThan(green.lastIndexOf('var(--accent)'));
    const team = { teamId: 't', teamName: 'T', reservedSlots: 5, usedSlots: 5, remainingSlots: 0 };
    const blue = timelineBarBackground(buildRegCapacityBar({ ...base, teamReservationSummaries: [team] } as never)!, 24);
    expect(blue).toMatch(/var\(--bar-preset\) [\d.]+%, var\(--bar-preset-mix-team\) [\d.]+%, var\(--info\)/);
    expect(timelineBarBackground(buildRegCapacityBar({ ...base, presetCount: 0 })!, 8)).not.toContain('--bar-preset');
  });

  it('表單：填總人數，存平台名額；編輯還原；等於、大於總人數都擋', () => {
    expect(toCreateEventForm(state('24', '16'), '主辦')).toMatchObject({ max: 8, presetCount: 16 });
    const none = toCreateEventForm(state('24', '0'), '主辦');
    expect(none.max).toBe(24);
    expect(none).not.toHaveProperty('presetCount');
    expect(formStateFromEvent(ev({ presetCount: 16 }))).toMatchObject({ max: '24', presetCount: '16' });
    expect(formCapacity(state('24', '23'))).toEqual({ preset: 23, open: 1, tooMany: false });
    const now = new Date('2029-12-01T00:00:00Z');
    expect(validateEventForm(state('24', '23'), now)).toEqual({ ok: true });
    for (const n of ['24', '30']) expect(validateEventForm(state('24', n), now)).toEqual({ ok: false, message: PRESET_TOO_MANY_MESSAGE });
    expect(validateEventForm(state('0', '0'), now)).toEqual({ ok: true });
  });

  it('沿用上次不帶已有人數，回到 0', () => {
    const last = { location: '大安', region: '', cities: [], startTime: '19:00', endTime: '21:00', max: '24', feeEnabled: false, fee: '0', sportTag: 'football' };
    expect(applyLastEvent(state('20', '16'), last, { canUseAddons: true, keepSport: false })).toMatchObject({ max: '24', presetCount: '0' });
  });

  it('分隊每隊上限仍照平台名額', () => {
    const teamSplit = { enabled: true, balanceCap: true, teams: [{ key: 'A', color: '#fff' }, { key: 'B', color: '#000' }] };
    expect(getTeamCap(ev({ teamSplit, presetCount: 16 }))).toBe(4);
  });
});
