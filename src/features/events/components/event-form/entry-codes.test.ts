import { describe, expect, it } from 'vitest';
import { codeFromUtm, knownCode } from './entry-codes';

const utm = (source: string, content: string, medium = 'paid', campaign = 'host_202701'): string =>
  `?utm_source=${source}&utm_medium=${medium}&utm_campaign=${campaign}&utm_content=${content}`;

describe('UTM → 短代號', () => {
  it.each([
    ['facebook', 'video_a', 'f01a'], ['facebook', 'video_b', 'f01b'], ['facebook', 'image_a', 'f01c'], ['facebook', 'image_b', 'f01d'],
    ['instagram', 'video_a', 'i01a'], ['instagram', 'video_b', 'i01b'], ['instagram', 'image_a', 'i01c'], ['instagram', 'image_b', 'i01d'],
  ])('%s＋%s → %s，讀回來也認得', (source, content, code) => {
    expect(codeFromUtm(`${utm(source, content)}&fbclid=${'x'.repeat(400)}`)).toBe(code);
    expect(knownCode([code])).toBe(code);
  });

  it.each([
    ['來源沒登記', utm('google', 'video_a')],
    ['媒介不是 paid', utm('facebook', 'video_a', 'social')],
    ['活動沒登記', utm('facebook', 'video_a', 'paid', 'host_209912')],
    ['素材沒登記', utm('facebook', 'video_z')],
    ['少一欄', '?utm_source=facebook&utm_medium=paid&utm_campaign=host_202701'],
    ['只有一欄', '?utm_source=facebook'],
    ['大小寫不同', utm('Facebook', 'video_a')],
    ['重複的欄位', `${utm('facebook', 'video_a')}&utm_source=facebook`],
    ['空值', '?utm_source=&utm_medium=&utm_campaign=&utm_content='],
    ['原型鏈名稱', utm('constructor', '__proto__')],
  ])('%s → other', (_name, search) => {
    expect(codeFromUtm(search)).toBe('other');
  });

  it.each(['', '?fbclid=abc', '?x=utm_source'])('沒有 UTM（%s）→ 沒有代號', (search) => {
    expect(codeFromUtm(search)).toBeNull();
  });
});

describe('從網址讀回的代號', () => {
  it('沒有帶 → null；other 照舊', () => {
    expect(knownCode([])).toBeNull();
    expect(knownCode(['other'])).toBe('other');
  });
  it.each([['z01a'], ['f99a'], ['f01z'], ['F01A'], ['f01a '], ['<b>'], ['']])('不在表內（%s）→ other', (value) => {
    expect(knownCode([value])).toBe('other');
  });
  it('重複 → other', () => {
    expect(knownCode(['f01a', 'f01a'])).toBe('other');
  });
});
