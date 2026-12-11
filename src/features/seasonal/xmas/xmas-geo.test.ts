// 積雪地面（12-10）：雪只堆在緞帶上緣與禮物頂、有上限、不進 QR 凸起；進度到 1 時全部到上限。
import { describe, expect, it } from 'vitest';
import { buildGround, CAP, CORNER_BANK, depthAt, GIFT_CAP, LEFT_CORNER, RIBBON_TOP, RIGHT_CORNER, surfaceAt } from './xmas-geo';

// 390 寬：800 畫布置中 → bx=-205；兩角 SVG 左右各離邊 6px
const W = 390;
const BX = -205;
const BY = 600;
const corners = [
  { left: 6, top: 646 - 50, spec: LEFT_CORNER },
  { left: W - 6 - 98, top: 646 - 50, spec: RIGHT_CORNER },
];
const g = buildGround(W, BX, BY, corners);

describe('buildGround', () => {
  it('緞帶雪堆上限不超過 CAP，兩角腳邊不超過 CORNER_BANK，禮物頂不超過 GIFT_CAP', () => {
    for (let x = 0; x < W; x++) {
      expect(g.bank[x]!).toBeLessThanOrEqual(CAP);
      expect(g.cap[x]!).toBeLessThanOrEqual(GIFT_CAP);
    }
    expect(Math.max(...g.bank.slice(20, 90))).toBeLessThanOrEqual(CORNER_BANK);
    expect(g.ry).toBe(BY + RIBBON_TOP);
  });
  it('QR 凸起正上方（畫布 x=400 附近）沒有緞帶雪堆', () => {
    const x = 400 + BX;
    for (let i = x - 60; i <= x + 60; i++) expect(g.bank[i]!).toBe(0);
  });
  it('進度 0 沒有雪、進度 1 到各自上限（含起伏係數）', () => {
    for (let x = 0; x < W; x++) {
      expect(depthAt(g.bank, g, x, 0)).toBe(0);
      expect(depthAt(g.bank, g, x, 1)).toBeCloseTo(g.bank[x]! * g.lump[x]!, 5);
    }
  });
  it('落點不會低於分頁列上緣，也不會高過上限', () => {
    for (let x = 0; x < W; x++) {
      const y = surfaceAt(g, x, 1);
      expect(y).toBeLessThanOrEqual(g.floor);
      expect(y).toBeGreaterThanOrEqual(BY - 10);
    }
  });
});
