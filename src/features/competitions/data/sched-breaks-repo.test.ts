// 休息／活動時段（站長 12-08）：divisions.schedule.breaks 的解析。格式不對的段丟掉、最多 20 段；沒有是空陣列。
import { describe, expect, it } from 'vitest';
import { divisionFromDoc } from './cp-repo';

const raw = { name: '成人組', playersOnField: 5, maxTeams: 4, rosterMin: 1, rosterMax: 10 };
const seg = (date: string, start: string, end: string, label: unknown) => ({ date, start, end, label });

describe('divisionFromDoc：schedBreaks', () => {
  it('合格的段照存；不合格（日期、時刻、開始不早於結束、名稱不是字串或空白）丟掉', () => {
    const dv = divisionFromDoc('dv_a', { ...raw, schedule: { matchCount: 6, breaks: [
      seg('2026-12-13', '10:45', '11:05', '四隊大合照'),
      seg('2026/12/13', '10:45', '11:05', 'x'),
      seg('2026-12-13', '9:00', '10:00', 'x'),
      seg('2026-12-13', '11:00', '11:00', 'x'),
      seg('2026-12-13', '12:00', '13:00', 3),
      seg('2026-12-13', '12:00', '13:00', ''),
      'bad',
      seg('2026-12-13', '13:30', '14:00', '頒獎、撤場'),
    ] } });
    expect(dv?.schedBreaks).toEqual([seg('2026-12-13', '10:45', '11:05', '四隊大合照'), seg('2026-12-13', '13:30', '14:00', '頒獎、撤場')]);
  });

  it('沒有 schedule、沒有 breaks、breaks 不是陣列：空陣列；最多讀 20 段', () => {
    expect(divisionFromDoc('dv_a', raw)?.schedBreaks).toEqual([]);
    expect(divisionFromDoc('dv_a', { ...raw, schedule: { matchCount: 6 } })?.schedBreaks).toEqual([]);
    expect(divisionFromDoc('dv_a', { ...raw, schedule: { breaks: { a: 1 } } })?.schedBreaks).toEqual([]);
    const many = Array.from({ length: 25 }, () => seg('2026-12-13', '10:00', '10:30', '休息'));
    expect(divisionFromDoc('dv_a', { ...raw, schedule: { breaks: many } })?.schedBreaks).toHaveLength(20);
  });
});
