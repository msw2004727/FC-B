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

  describe('邀請登錄 ?competition=…&entry=…', () => {
    const CID = 'cp_TESTabcdefghij012345';
    const EN = 'en_TESTabcdefghij012345';

    it('entry 合法：直接進該隊登錄名單頁', () => {
      expect(resolveShareLink(`/?competition=${CID}&entry=${EN}`)).toBe(`/competitions/${CID}/entries/${EN}/join`);
    });

    it.each([
      ['形狀不對', 'en_short'],
      ['前綴不對', 'cp_TESTabcdefghij012345'],
      ['含路徑字元', 'en_TESTabcdefghij01234/'],
      ['空值', ''],
    ])('entry %s：退回只開賽事頁', (_label, entry) => {
      expect(resolveShareLink(`/?competition=${CID}&entry=${encodeURIComponent(entry)}`)).toBe(`/competitions/${CID}`);
    });

    it('entry 重複：退回只開賽事頁；沒有 competition 的 entry 不處理', () => {
      expect(resolveShareLink(`/?competition=${CID}&entry=${EN}&entry=${EN}`)).toBe(`/competitions/${CID}`);
      expect(resolveShareLink(`/?entry=${EN}`)).toBeNull();
    });

    it('cid 不合法照舊拒絕', () => {
      expect(resolveShareLink(`/?competition=cup&entry=${EN}`)).toBeNull();
    });
  });

  it('pathname 非 / 仍拒絕', () => {
    expect(resolveShareLink(`/activities?team=T&sgi=${SGI}`)).toBeNull();
  });
});
