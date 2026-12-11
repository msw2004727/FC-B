import { describe, expect, it } from 'vitest';

import { PM_GROUP_GENERAL_COLORS, PM_GROUP_PALETTE, PM_GROUP_ROLE_COLOR_START, pmGroupColorIndex } from './pm-group-colors';

function lum(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}
const contrastWithWhite = (hex: string): number => 1.05 / (lum(hex) + 0.05);

describe('pm-group-colors', () => {
  it('38 色：一般 24 色＋身分 14 色，全部唯一', () => {
    expect(PM_GROUP_PALETTE).toHaveLength(38);
    expect(PM_GROUP_GENERAL_COLORS).toBe(24);
    expect(PM_GROUP_ROLE_COLOR_START).toEqual({ coach: 24, captain: 27, venue_owner: 30, admin: 33, super_admin: 36 });
    expect(new Set(PM_GROUP_PALETTE.map((c) => c.join())).size).toBe(38);
  });

  it('淺深兩套的漸層兩端，白字對比都 ≥ 4.5', () => {
    PM_GROUP_PALETTE.forEach((c) => c.forEach((hex) => expect(contrastWithWhite(hex)).toBeGreaterThanOrEqual(4.5)));
  });

  it('色號優先用伺服器給的；沒有或不合法時落在一般色且固定', () => {
    expect(pmGroupColorIndex('u1', { u1: 30 })).toBe(30);
    const a = pmGroupColorIndex('u1', { u1: 99 });
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThan(24);
    expect(pmGroupColorIndex('u1', null)).toBe(a);
  });
});
