import { describe, expect, it } from 'vitest';
import { taipeiMs } from '../format';
import {
  applyWrite,
  allVenueIdx,
  dayClock,
  groupHostMatches,
  hostActions,
  hostBadgeKey,
  initialDays,
  isTransportFailure,
  normalizeTime,
  outcomeMatches,
  parseReschedule,
  parseScheduleForm,
  previewFromResult,
  boundedReason,
  reasonProblem,
  rescheduleDraft,
  unconfirmedCount,
  stepScore,
  walkoverScore,
} from './host-write';
import type { DivisionDoc, MatchDoc, MatchStatus } from './types';

function match(partial: Partial<MatchDoc> & Pick<MatchDoc, 'id' | 'status'>): MatchDoc {
  return {
    divisionId: 'dv_adult',
    stageId: 'group',
    groupId: 'A',
    round: 1,
    matchNo: 1,
    label: null,
    matchKey: null,
    kickoffAt: taipeiMs(2027, 1, 9, 9, 0),
    venueIdx: 0,
    venueName: '示範球場',
    home: { teamId: 'en_h', name: '海風隊' },
    away: { teamId: 'en_a', name: '山貓隊' },
    teamIds: ['en_h', 'en_a'],
    score: { home: 0, away: 0 },
    penaltyScore: null,
    rev: 3,
    resetRev: 0,
    lock: { locked: false },
    clockBase: { startedAt: null, pausedSec: 0, running: false, period: 'pre' },
    finishedAt: null,
    confirmedAt: null,
    walkoverSide: null,
    result: null,
    resultSource: null,
    updatedAt: null,
    cancelReason: null,
    cancelledAt: null,
    ...partial,
  };
}

const adult: DivisionDoc = {
  dvId: 'dv_adult',
  name: '成人組',
  playersOnField: 5,
  maxTeams: 8,
  rosterMin: 7,
  rosterMax: 12,
  minAge: null,
  maxAge: null,
  requireRealName: false,
  allowDupJersey: false,
  feePerTeam: 0,
  entryCount: 2,
  approvedCount: 2,
  order: 0,
  ranking: null,
};

describe('排賽程表單', () => {
  it('預設比賽日是首末場的台北日期，開始帶首場鐘點、結束 18:00，場地全選', () => {
    expect(initialDays(taipeiMs(2027, 1, 9, 8, 20), taipeiMs(2027, 1, 9, 13, 30))).toEqual([
      { id: 'day-1', date: '2027-01-09', start: '08:20', end: '18:00' },
    ]);
    expect(initialDays(taipeiMs(2027, 1, 9, 8, 0), taipeiMs(2027, 1, 10, 17, 0))).toEqual([
      { id: 'day-1', date: '2027-01-09', start: '08:00', end: '18:00' },
      { id: 'day-2', date: '2027-01-10', start: '08:00', end: '18:00' },
    ]);
    expect(allVenueIdx(2)).toEqual([0, 1]);
  });

  it('最後一場開賽不早於 18:00 時，最後一天結束改 23:59（顧問 §3.1452 ①）', () => {
    expect(initialDays(taipeiMs(2027, 1, 9, 8, 0), taipeiMs(2027, 1, 10, 18, 0))).toEqual([
      { id: 'day-1', date: '2027-01-09', start: '08:00', end: '18:00' },
      { id: 'day-2', date: '2027-01-10', start: '08:00', end: '23:59' },
    ]);
    expect(initialDays(taipeiMs(2027, 1, 9, 8, 0), taipeiMs(2027, 1, 10, 17, 55))).toEqual([
      { id: 'day-1', date: '2027-01-09', start: '08:00', end: '18:00' },
      { id: 'day-2', date: '2027-01-10', start: '08:00', end: '18:00' },
    ]);
    // 同一天：08:00 開賽、最後一場 19:30
    expect(initialDays(taipeiMs(2027, 1, 9, 8, 0), taipeiMs(2027, 1, 9, 19, 30))).toEqual([
      { id: 'day-1', date: '2027-01-09', start: '08:00', end: '23:59' },
    ]);
    // 首場沒填鐘點（00:00）、最後一場 19:00
    expect(initialDays(taipeiMs(2027, 1, 9, 0, 0), taipeiMs(2027, 1, 10, 19, 0))).toEqual([
      { id: 'day-1', date: '2027-01-09', start: '09:00', end: '18:00' },
      { id: 'day-2', date: '2027-01-10', start: '09:00', end: '23:59' },
    ]);
    // 驗收第 6 項：首場 08:20、最後一場隔天 19:00
    expect(initialDays(taipeiMs(2027, 1, 9, 8, 20), taipeiMs(2027, 1, 10, 19, 0))).toEqual([
      { id: 'day-1', date: '2027-01-09', start: '08:20', end: '18:00' },
      { id: 'day-2', date: '2027-01-10', start: '08:20', end: '23:59' },
    ]);
  });

  it('最後一天的最後一場比首場鐘點早時，最後一天從最後一場開始', () => {
    expect(initialDays(taipeiMs(2027, 1, 9, 10, 0), taipeiMs(2027, 1, 10, 8, 30))).toEqual([
      { id: 'day-1', date: '2027-01-09', start: '10:00', end: '18:00' },
      { id: 'day-2', date: '2027-01-10', start: '08:30', end: '18:00' },
    ]);
  });

  it('沒有可用的首場鐘點時退回 09:00–18:00', () => {
    // 00:00 視為只填日期沒填鐘點
    expect(initialDays(taipeiMs(2027, 1, 9, 0, 0), taipeiMs(2027, 1, 10, 0, 0))).toEqual([
      { id: 'day-1', date: '2027-01-09', start: '09:00', end: '18:00' },
      { id: 'day-2', date: '2027-01-10', start: '09:00', end: '18:00' },
    ]);
    expect(dayClock(Number.NaN)).toEqual({ start: '09:00', end: '18:00' });
    expect(dayClock(taipeiMs(2027, 1, 9, 0, 0))).toEqual({ start: '09:00', end: '18:00' });
  });

  it('晚場開始不早於 18:00 時結束改 23:59', () => {
    expect(dayClock(taipeiMs(2027, 1, 9, 19, 30))).toEqual({ start: '19:30', end: '23:59' });
    expect(dayClock(taipeiMs(2027, 1, 9, 18, 0))).toEqual({ start: '18:00', end: '23:59' });
    expect(dayClock(taipeiMs(2027, 1, 9, 17, 55))).toEqual({ start: '17:55', end: '18:00' });
  });

  it('日期與鐘點一律用台北時間，不受 UTC 跨日影響', () => {
    // 台北 01-09 07:30 = UTC 01-08 23:30；台北 01-10 00:30 = UTC 01-09 16:30
    expect(initialDays(Date.parse('2027-01-08T23:30:00Z'), Date.parse('2027-01-09T16:30:00Z'))).toEqual([
      { id: 'day-1', date: '2027-01-09', start: '07:30', end: '18:00' },
      { id: 'day-2', date: '2027-01-10', start: '00:30', end: '18:00' },
    ]);
    // 台北 23:30 開賽：日期仍是台北當天，結束 23:59
    expect(initialDays(Date.parse('2027-01-09T15:30:00Z'), Date.parse('2027-01-09T15:45:00Z'))).toEqual([
      { id: 'day-1', date: '2027-01-09', start: '23:30', end: '23:59' },
    ]);
  });

  it('分鐘、時間、場地不合法時不送出', () => {
    const base = {
      dvId: 'dv_adult',
      legs: 1 as const,
      matchMinutes: '40',
      bufferMinutes: '10',
      days: [{ date: '2027-01-09', start: '09:00', end: '18:00' }],
      venueIdx: [0],
    };
    expect(parseScheduleForm({ ...base, venueIdx: [] }).ok).toBe(false);
    expect(parseScheduleForm({ ...base, matchMinutes: '' })).toMatchObject({ ok: false, reason: 'FIELD_REQUIRED' });
    expect(parseScheduleForm({ ...base, matchMinutes: '0' })).toMatchObject({ ok: false, reason: 'FIELD_RANGE' });
    expect(parseScheduleForm({ ...base, days: [{ date: '2027-01-09', start: '18:00', end: '09:00' }] })).toMatchObject({ ok: false, reason: 'FIELD_RANGE' });
    expect(parseScheduleForm(base)).toMatchObject({
      ok: true,
      value: { legs: 1, matchMinutes: 40, bufferMinutes: 10, venueIdx: [0] },
    });
    expect(normalizeTime('9:05')).toBe('09:05');
    expect(normalizeTime('24:00')).toBeNull();
  });

  it('預覽天數用 daysUsed.length，排不下不算成功', () => {
    expect(previewFromResult({
      dvId: 'dv_adult', seed: 7, matchCount: 6, unplacedCount: 0,
      daysUsed: ['2027-01-09', '2027-01-10'], perTeam: 3, teamCount: 4, dryRun: true,
    })).toEqual({ kind: 'ok', m: 6, d: 2, p: 3, seed: 7 });
    expect(previewFromResult({
      dvId: 'dv_adult', seed: 7, matchCount: 2, unplacedCount: 4,
      daysUsed: ['2027-01-09'], perTeam: 1, teamCount: 4, dryRun: true,
    })).toEqual({ kind: 'bad', n: 4 });
  });
});

describe('場次按鈕與寫入結果', () => {
  it('四種狀態的按鈕，進行中沒有寫入按鈕', () => {
    const cases: Array<[MatchStatus, string[]]> = [
      ['scheduled', ['reschedule', 'cancel', 'score']],
      ['postponed', ['reschedule', 'cancel']],
      ['finished', ['score', 'confirm', 'cancel']],
      ['confirmed', ['reset']],
      ['walkover', ['reset']],
      ['cancelled', ['reset']],
      ['live', []],
      ['halftime', []],
    ];
    for (const [status, actions] of cases) {
      expect(hostActions(status), status).toEqual(actions);
    }
    expect(hostBadgeKey('live')).toBe('live');
    expect(hostBadgeKey('halftime')).toBe('live');
    expect(hostBadgeKey('finished')).toBe('pending');
    expect(hostBadgeKey('cancelled')).toBe('cancelled');
  });

  it('棄權比分是 0：2，加減分停在 0 與 99', () => {
    expect(walkoverScore('home')).toEqual({ home: 0, away: 2 });
    expect(walkoverScore('away')).toEqual({ home: 2, away: 0 });
    expect(stepScore(0, -1)).toBe(0);
    expect(stepScore(99, 1)).toBe(99);
    expect(reasonProblem('  ')).toBe('FIELD_REQUIRED');
    expect(reasonProblem('測'.repeat(200))).toBeNull();
    expect(reasonProblem('😀'.repeat(201))).toBe('FIELD_LENGTH');
    expect(boundedReason(' ', 2, 100)).toBe('FIELD_REQUIRED');
    expect(boundedReason('雨', 2, 100)).toBe('FIELD_LENGTH');
    expect(boundedReason('  大雨  ', 2, 100)).toBeNull();
    expect(boundedReason('雨'.repeat(101), 2, 100)).toBe('FIELD_LENGTH');
    expect(unconfirmedCount([
      match({ id: 'a', status: 'scheduled' }),
      match({ id: 'b', status: 'finished' }),
      match({ id: 'c', status: 'confirmed' }),
      match({ id: 'd', status: 'walkover' }),
      match({ id: 'e', status: 'cancelled' }),
    ])).toBe(2);
  });

  it('待定改期送出 null，有開賽時間才要場地', () => {
    const open = match({ id: 'mt_1', status: 'scheduled', venueIdx: null });
    expect(rescheduleDraft(open, 2).tbd).toBe(false);
    expect(rescheduleDraft(open, 2).venueIdx).toBe('0');
    expect(rescheduleDraft(match({ id: 'mt_2', status: 'postponed', kickoffAt: null }), 1).tbd).toBe(true);
    expect(parseReschedule({
      tbd: true, date: '2027-01-09', time: '09:00', venueIdx: '0', venueCount: 1,
    })).toEqual({ ok: true, kickoffAt: null, venueIdx: null });
    expect(parseReschedule({
      tbd: false, date: '', time: '', venueIdx: '0', venueCount: 1,
    })).toMatchObject({ ok: false, reason: 'FIELD_REQUIRED' });
    expect(parseReschedule({
      tbd: false, date: '2027-01-11', time: '14:30', venueIdx: '1', venueCount: 2,
    })).toEqual({ ok: true, kickoffAt: taipeiMs(2027, 1, 11, 14, 30), venueIdx: 1 });
  });

  it('重送遇到 REV_CONFLICT：內容相同才算成功', () => {
    const recorded = match({
      id: 'mt_1', status: 'confirmed', score: { home: 2, away: 0 }, rev: 8,
    });
    expect(outcomeMatches({ kind: 'record', score: { home: 2, away: 0 }, confirm: true }, recorded)).toBe(true);
    expect(outcomeMatches({ kind: 'record', score: { home: 2, away: 0 }, confirm: false }, recorded)).toBe(false);
    expect(outcomeMatches({ kind: 'record', score: { home: 1, away: 0 }, confirm: true }, recorded)).toBe(false);
    expect(outcomeMatches({ kind: 'confirm', score: { home: 2, away: 1 } }, match({
      id: 'mt_1', status: 'confirmed', score: { home: 2, away: 1 },
    }))).toBe(true);
    expect(outcomeMatches({ kind: 'confirm', score: { home: 2, away: 1 } }, match({
      id: 'mt_1', status: 'confirmed', score: { home: 9, away: 9 },
    }))).toBe(false);
    expect(outcomeMatches({ kind: 'walkover', forfeitSide: 'home', reason: '未到' }, match({
      id: 'mt_1', status: 'walkover', walkoverSide: 'home', score: { home: 0, away: 2 },
    }))).toBe(true);
    const reset = applyWrite(match({ id: 'mt_1', status: 'confirmed', score: { home: 3, away: 1 } }), {
      kind: 'reset', reason: '登錯',
    });
    expect(reset.rev).toBe(4);
    expect(outcomeMatches({ kind: 'reset', reason: '登錯' }, reset)).toBe(true);
    const moved = applyWrite(match({ id: 'mt_1', status: 'scheduled' }), {
      kind: 'reschedule', kickoffAt: null, venueIdx: null,
    });
    expect(moved.status).toBe('postponed');
    expect(outcomeMatches({ kind: 'reschedule', kickoffAt: null, venueIdx: null }, moved)).toBe(true);
    expect(outcomeMatches({ kind: 'reschedule', kickoffAt: null, venueIdx: 0 }, moved)).toBe(false);
    const cancelled = applyWrite(match({ id: 'mt_1', status: 'scheduled' }), { kind: 'cancel', reason: '大雨' });
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.cancelReason).toBe('大雨');
    expect(outcomeMatches({ kind: 'cancel', reason: '大雨' }, cancelled)).toBe(true);
    expect(outcomeMatches({ kind: 'cancel', reason: '別的' }, cancelled)).toBe(true);
    const restored = applyWrite(cancelled, { kind: 'reset', reason: '恢復' });
    expect(restored.status).toBe('scheduled');
    expect(restored.cancelReason).toBeNull();
    expect(restored.cancelledAt).toBeNull();
  });

  it('取消重送只認狀態已取消，不比對原因內容', () => {
    const cancelled = match({ id: 'mt_1', status: 'cancelled', cancelReason: '大雨' });
    expect(outcomeMatches({ kind: 'cancel', reason: '大雨' }, cancelled)).toBe(true);
    expect(outcomeMatches({ kind: 'cancel', reason: '別的原因' }, cancelled)).toBe(true);
    expect(outcomeMatches({ kind: 'cancel', reason: '大雨' }, { ...cancelled, cancelReason: null })).toBe(true);
    expect(outcomeMatches({ kind: 'cancel', reason: '大雨' }, { ...cancelled, cancelReason: '大雨。' })).toBe(true);
    expect(outcomeMatches({ kind: 'cancel', reason: '大雨' }, match({ id: 'mt_1', status: 'scheduled' }))).toBe(false);
    expect(outcomeMatches({ kind: 'cancel', reason: '大雨' }, match({ id: 'mt_1', status: 'finished' }))).toBe(false);
  });

  it('網路失敗才可原樣重送', () => {
    expect(isTransportFailure('UNKNOWN')).toBe(true);
    expect(isTransportFailure('')).toBe(true);
    expect(isTransportFailure('MATCH_STATE')).toBe(false);
    expect(isTransportFailure('REV_CONFLICT')).toBe(false);
  });

  it('主辦清單把今天標出來，時間未定排最後', () => {
    const now = taipeiMs(2027, 1, 9, 12, 0);
    const groups = groupHostMatches([
      match({ id: 'late', status: 'scheduled', kickoffAt: taipeiMs(2027, 1, 10, 9, 0), matchNo: 2 }),
      match({ id: 'tbd', status: 'postponed', kickoffAt: null, matchNo: 3 }),
      match({ id: 'today', status: 'scheduled', kickoffAt: taipeiMs(2027, 1, 9, 9, 0), matchNo: 1 }),
    ], [adult], now, { today: '（今天）', tbd: '時間待定', weekdays: ['週日', '週一', '週二', '週三', '週四', '週五', '週六'] });
    const days = groups[0]?.days ?? [];
    expect(groups[0]?.heading).toBeNull();
    expect(days.map((day) => day.label)).toEqual(['1月9日　週六（今天）', '1月10日　週日', '時間待定']);
    expect(days[0]?.matches.map((row) => row.id)).toEqual(['today']);
  });
});
