import { describe, expect, it } from 'vitest';
import { resolveShareLink } from './share-link';

const SGI = 'A'.repeat(20) + '.' + 'b'.repeat(22);

describe('resolveShareLink team sgi', () => {
  it('合法 sgi 附在 /teams/:id 後', () => {
    expect(resolveShareLink(`/?team=T&sgi=${SGI}`)).toBe(`/teams/T?sgi=${SGI}`);
  });

  it.each([
    ['長度錯', 'A'.repeat(19) + '.' + 'b'.repeat(22)],
    ['缺點', 'A'.repeat(20) + 'b'.repeat(22)],
    ['非法字元', 'A'.repeat(20) + '.' + 'b'.repeat(21) + '!'],
  ])('sgi %s 時只回 /teams/T', (_label, sgi) => {
    expect(resolveShareLink(`/?team=T&sgi=${encodeURIComponent(sgi)}`)).toBe('/teams/T');
  });

  it('重複 sgi 只回 /teams/T', () => {
    expect(resolveShareLink(`/?team=T&sgi=${SGI}&sgi=${SGI}`)).toBe('/teams/T');
  });

  it('event 優先，且不帶 sgi', () => {
    expect(resolveShareLink(`/?event=ce_123&team=T&sgi=${SGI}`)).toBe('/events/ce_123');
  });

  it('team 無 sgi 行為不變', () => {
    expect(resolveShareLink('/?team=T')).toBe('/teams/T');
  });

  it('重複 team 仍拒絕', () => {
    expect(resolveShareLink('/?team=T&team=U')).toBeNull();
  });

  it('其他 kind 既有行為不變', () => {
    expect(resolveShareLink('/?event=ce_123')).toBe('/events/ce_123');
    expect(resolveShareLink('/?profile=U1')).toBe('/profile/U1');
    expect(resolveShareLink('/?competition=cp_TESTabcdefghij012345')).toBe('/competitions/cp_TESTabcdefghij012345');
  });

  it('pathname 非 / 仍拒絕', () => {
    expect(resolveShareLink(`/activities?team=T&sgi=${SGI}`)).toBeNull();
  });
});
