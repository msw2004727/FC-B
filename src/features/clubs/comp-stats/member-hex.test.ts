// 成員六邊形：和 functions-cp 共用向量對齊（防漂移）＋刻度甲／乙／丙（計畫書 v2.1 §4.4、站長 12-07 定案甲）。
import { describe, expect, it } from 'vitest';
import vectors from './__fixtures__/club-stats-vectors.json';
import {
  HEX_DEFAULT,
  HEX_NON_COMPETITIVE,
  HEX_SCALE,
  MEMBER_CODES,
  axisRatio,
  buildHexAxes,
  clubAxisMax,
  memberStat,
} from './member-hex';
import { compStatHelpKeys } from './comp-stat-help';

describe('共用向量（functions-cp club-stats-registry 同一份）', () => {
  it('軸清單與成員代號一致', () => {
    expect(HEX_DEFAULT).toEqual(vectors.hexDefault);
    expect(HEX_NON_COMPETITIVE).toEqual(vectors.hexNonCompetitive);
    expect(MEMBER_CODES).toEqual(vectors.memberCodes);
  });

  it('每個軸在登錄表都是 hex:true 且含 member scope', () => {
    for (const code of new Set([...HEX_DEFAULT, ...HEX_NON_COMPETITIVE])) {
      const entry = vectors.registry.find((r) => r.code === code);
      expect(entry, code).toBeDefined();
      expect(entry?.hex, code).toBe(true);
      expect(entry?.scope, code).toContain('member');
    }
  });

  it('成員衍生值與向量相同', () => {
    const member = vectors.derived.filter((v) => v.scope === 'member');
    expect(member.length).toBeGreaterThan(0);
    for (const v of member) {
      expect(memberStat(v.code, v.in as Record<string, number | undefined>), `${v.code} ${JSON.stringify(v.in)}`).toBe(v.out);
    }
  });

  it('每個軸都有「?」說明', () => {
    for (const code of new Set([...HEX_DEFAULT, ...HEX_NON_COMPETITIVE])) expect(compStatHelpKeys(code), code).not.toBeNull();
    expect(compStatHelpKeys('hex')).not.toBeNull();
    expect(compStatHelpKeys('y')).toBeNull();
  });
});

describe('memberStat', () => {
  it('舊正本沒有 cs → 零封率 null（顯示「—」），不當 0', () => {
    expect(memberStat('csr', { reg: 4, w: 2 })).toBeNull();
    expect(memberStat('csr', { reg: 4, cs: 0 })).toBe(0);
  });
  it('原始代號缺欄位回 null', () => {
    expect(memberStat('champ', { reg: 3 })).toBeNull();
    expect(memberStat('champ', { reg: 3, champ: 0 })).toBe(0);
  });
});

describe('刻度', () => {
  it('定案甲', () => {
    expect(HEX_SCALE).toBe('a');
  });

  it('甲：俱樂部最大值與保底取大（計畫書例）', () => {
    expect(axisRatio('a', 'g', 2, 3)).toBeCloseTo(0.4); // max(3, 保底 5)
    expect(axisRatio('a', 'g', 8, 12)).toBeCloseTo(8 / 12);
    expect(axisRatio('a', 'reg', 1, 1)).toBeCloseTo(0.1); // 保底 10
    expect(axisRatio('a', 'gpa', 0.75, 0.8)).toBeCloseTo(0.75); // 保底 1
  });

  it('乙固定上限、丙純相對；百分比軸一律除以 100', () => {
    expect(axisRatio('b', 'g', 10, 99)).toBeCloseTo(0.5);
    expect(axisRatio('c', 'g', 2, 4)).toBeCloseTo(0.5);
    expect(axisRatio('c', 'g', 0, 0)).toBe(0);
    for (const s of ['a', 'b', 'c'] as const) expect(axisRatio(s, 'wr', 60, 0)).toBeCloseTo(0.6);
    expect(axisRatio('a', 'g', 50, 3)).toBe(1);
  });

  it('場均軸的俱樂部最大值只取登錄 ≥ 3 場的成員', () => {
    const max = clubAxisMax([{ reg: 1, g: 3 }, { reg: 4, g: 2 }, { reg: 0, g: 9 }], ['gpa', 'g']);
    expect(max.gpa).toBe(0.5);
    expect(max.g).toBe(3); // reg 0 不算
  });
});

describe('buildHexAxes', () => {
  it('reg 0：六軸照回、全部 null、半徑 0（畫底網不畫落點）', () => {
    const axes = buildHexAxes({}, [{ reg: 5, g: 3 }], 'a', HEX_DEFAULT);
    expect(axes.map((a) => a.code)).toEqual([...HEX_DEFAULT]);
    expect(axes.every((a) => a.value === null && a.r === 0)).toBe(true);
  });

  it('舊正本缺 cs：零封率軸 null、半徑 0，其他軸照畫', () => {
    const me = { reg: 4, w: 2, g: 1, y: 0, r: 0 };
    const axes = buildHexAxes(me, [me], 'a', HEX_DEFAULT);
    const csr = axes.find((a) => a.code === 'csr');
    expect(csr).toEqual({ code: 'csr', value: null, r: 0 });
    expect(axes.find((a) => a.code === 'wr')?.value).toBe(50);
  });

  it('登錄 1 場也照實畫；0 值軸最小 6%', () => {
    const me = { reg: 1, w: 0, g: 0, y: 0, r: 0, cs: 0 };
    const axes = buildHexAxes(me, [me, { reg: 6, g: 4, w: 3, cs: 2 }], 'a', HEX_DEFAULT);
    const by = Object.fromEntries(axes.map((a) => [a.code, a]));
    expect(by.reg?.value).toBe(1);
    expect(by.reg?.r).toBeCloseTo(0.1);
    expect(by.g?.r).toBeCloseTo(0.06);
    expect(by.disc?.value).toBe(100);
    expect(by.disc?.r).toBe(1);
  });
});
