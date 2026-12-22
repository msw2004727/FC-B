import { describe, expect, it } from 'vitest';
import { getTeamCrestCandidates, getTeamCrestUrl } from './team-crest';

const u = (name: string) => `https://example.test/${name}`;

describe('隊徽取圖順序', () => {
  it('頭像 → logoUrl → logo → avatar → 方形裁切 → 橫幅封面 → image → coverImage', () => {
    const team = {
      coverImage: u('coverImage'), image: u('image'), imageVariants: { cover: u('cover'), card: u('card') },
      avatar: u('avatar'), logo: u('logo'), logoUrl: u('logoUrl'), avatarUrl: u('avatarUrl'),
    };
    expect(getTeamCrestCandidates(team)).toEqual(
      ['avatarUrl', 'logoUrl', 'logo', 'avatar', 'card', 'cover', 'image', 'coverImage'].map(u),
    );
    expect(getTeamCrestUrl(team)).toBe(u('avatarUrl'));
  });

  it('空白、壞網址、非 http(s) 跳過，重複的只留一個', () => {
    expect(getTeamCrestCandidates({
      avatarUrl: '  ', logo: 'javascript:alert(1)', avatar: 5, imageVariants: { card: '不是網址', cover: ` ${u('a')} ` }, image: u('a'),
    } as never)).toEqual([u('a')]);
  });

  it('沒有圖或沒有俱樂部回空', () => {
    expect(getTeamCrestCandidates({})).toEqual([]);
    expect(getTeamCrestUrl(null)).toBe('');
  });
});
