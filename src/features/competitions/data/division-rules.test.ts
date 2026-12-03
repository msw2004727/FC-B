import { describe, expect, it } from 'vitest';
import {
  GOAL_DIFF_CRITERIA,
  H2H_CRITERIA,
  editOf,
  inferPreset,
  regStateOf,
  resolveDivisionRules,
  rulesInputOf,
  sameEdit,
} from './division-rules';

const legacy = { playersOnField: 7, ranking: null, matchMinutes: null, rules: undefined };

describe('resolveDivisionRules：對齊後端預設（engine/rules.ts blank、tally.ts DEFAULT_*）', () => {
  it('沒有 rules：積分 3／1／0、棄權 2：0 勝方 3 分棄權方 0 分計入進失球、對戰關係優先', () => {
    const r = resolveDivisionRules(legacy);
    expect(r.points).toEqual({ win: 3, draw: 1, loss: 0, note: null });
    expect(r.walkover).toEqual({ scoreFor: 2, scoreAgainst: 0, awardPoints: 3, penaltyPoints: 0, countInGoalStats: true, note: null });
    expect(r.tieBreak.preset).toBe('h2hFirst');
    expect(r.tieBreak.criteria).toEqual(H2H_CRITERIA);
    expect(r.playersOnField).toBe(7);
    // legacyBase：一節、無中場、20 分。
    expect(r.time).toEqual({ periods: 1, halfMinutes: 20, halftime: { enabled: false, minutes: 0 }, note: null });
    expect(r.fairPlay).toEqual({ yellow: -1, secondYellow: -3, directRed: -4, yellowThenRed: -5, note: null });
  });

  it('schedule.ranking＝goalDiffFirst 才走得失球差；其他字串走對戰關係', () => {
    expect(resolveDivisionRules({ ...legacy, ranking: 'goalDiffFirst' }).tieBreak.criteria).toEqual(GOAL_DIFF_CRITERIA);
    expect(resolveDivisionRules({ ...legacy, ranking: 'xxx' }).tieBreak.preset).toBe('h2hFirst');
  });

  it('schedule.matchMinutes 5～180 才採用；不認得的上場人數用 5', () => {
    expect(resolveDivisionRules({ ...legacy, matchMinutes: 30 }).time.halfMinutes).toBe(30);
    expect(resolveDivisionRules({ ...legacy, matchMinutes: 300 }).time.halfMinutes).toBe(20);
    expect(resolveDivisionRules({ ...legacy, playersOnField: 6 }).playersOnField).toBe(5);
  });

  it('部分 rules：合法值覆蓋、超出範圍保留預設', () => {
    const r = resolveDivisionRules({
      ...legacy,
      rules: {
        points: { win: 2, draw: 25, loss: -1 },
        walkover: { scoreFor: 3, scoreAgainst: 0, awardPoints: 2, penaltyPoints: -1, countInGoalStats: false, note: ' 遲到 15 分判棄權 ' },
        tieBreak: { criteria: ['goalDiff', 'points'] },
      },
    });
    expect(r.points).toEqual({ win: 2, draw: 1, loss: -1, note: null });
    expect(r.walkover).toEqual({ scoreFor: 3, scoreAgainst: 0, awardPoints: 2, penaltyPoints: -1, countInGoalStats: false, note: '遲到 15 分判棄權' });
    // 第一項不是 points：不採用，仍是 schedule.ranking 的清單。
    expect(r.tieBreak.criteria).toEqual(H2H_CRITERIA);
  });

  it('兩節時中場依 rules；一節時中場一律關閉', () => {
    const two = resolveDivisionRules({ ...legacy, rules: { time: { periods: 2, halfMinutes: 25, halftime: { enabled: true, minutes: 5 } } } });
    expect(two.time.halftime).toEqual({ enabled: true, minutes: 5 });
    const one = resolveDivisionRules({ ...legacy, rules: { time: { periods: 1, halftime: { enabled: true, minutes: 5 } } } });
    expect(one.time.halftime).toEqual({ enabled: false, minutes: 0 });
  });

  it('inferPreset 認得五種範本，其他是 custom', () => {
    expect(inferPreset(H2H_CRITERIA)).toBe('h2hFirst');
    expect(inferPreset(['points', 'headToHeadPoints', 'goalDiff', 'goalsFor', 'goalsAgainstAsc', 'drawLots'])).toBe('feda2026');
    expect(inferPreset(['points', 'wins'])).toBe('custom');
  });
});

describe('rulesInputOf：整份規則只換主辦改的部分', () => {
  it('沒改時送回的值與解析結果相同（不觸發 RULES_LOCKED）', () => {
    const r = resolveDivisionRules({ ...legacy, matchMinutes: 25 });
    const input = rulesInputOf(r, editOf(r));
    expect(input).toEqual({ ...r });
    expect(Object.keys(input)).toEqual([
      'playersOnField', 'squad', 'time', 'timeout', 'substitution', 'points', 'tieBreak', 'draw',
      'walkover', 'late', 'suspension', 'fairPlay', 'mercy', 'equipment', 'appeal',
    ]);
  });

  it('改積分、排序與棄權；空白說明送 null', () => {
    const r = resolveDivisionRules(legacy);
    const edit = { ...editOf(r), win: 2, tiePreset: 'goalDiffFirst' as const, scoreFor: 3, penaltyPoints: -1, walkoverNote: '   ' };
    const input = rulesInputOf(r, edit) as { points: { win: number }; tieBreak: { preset: string; criteria: string[] }; walkover: Record<string, unknown> };
    expect(input.points.win).toBe(2);
    expect(input.tieBreak).toMatchObject({ preset: 'goalDiffFirst', criteria: GOAL_DIFF_CRITERIA });
    expect(input.walkover).toMatchObject({ scoreFor: 3, penaltyPoints: -1, note: null });
  });

  it('自訂排序清單：tiePreset null 時原樣保留', () => {
    const r = resolveDivisionRules({ ...legacy, rules: { tieBreak: { criteria: ['points', 'wins', 'manual'] } } });
    const edit = editOf(r);
    expect(edit.tiePreset).toBeNull();
    expect((rulesInputOf(r, edit) as { tieBreak: { criteria: string[]; preset: string } }).tieBreak).toMatchObject({ preset: 'custom', criteria: ['points', 'wins', 'manual'] });
    expect(sameEdit(edit, { ...edit, walkoverNote: ' ' })).toBe(true);
    expect(sameEdit(edit, { ...edit, loss: 1 })).toBe(false);
  });
});

describe('regStateOf', () => {
  const doc = { regOpenAt: 100, regCloseAt: 200, rostersLockedAt: null, endedAt: null, status: 'published' };
  it('還沒開始、報名中、截止、名單已鎖、賽事結束', () => {
    expect(regStateOf(doc, false, 50)).toBe('soon');
    expect(regStateOf(doc, false, 150)).toBe('open');
    expect(regStateOf(doc, false, 200)).toBe('closed');
    expect(regStateOf({ ...doc, rostersLockedAt: 120 }, false, 150)).toBe('closed');
    expect(regStateOf(doc, true, 300)).toBeNull();
    expect(regStateOf({ ...doc, status: 'cancelled' }, false, 150)).toBeNull();
  });
});
