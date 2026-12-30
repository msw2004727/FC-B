import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import format from '@/core/entry-key-format.json';
import { codeFromUtm, knownCode } from './entry-codes';

/** 投放用的網址參數，照定案逐字寫。 */
const AD = '?utm_source=meta&utm_medium=paid_social&utm_campaign=tx_v4_host_20261230&utm_content=full486';

describe('UTM → 短代號', () => {
  it('四欄完全相符 → m01a，讀回來也認得', () => {
    expect(codeFromUtm(AD)).toBe('m01a');
    expect(knownCode(['m01a'])).toBe('m01a');
  });

  it.each([
    ['fbclid', `${AD}&fbclid=${'x'.repeat(400)}`],
    ['utm_term', `${AD}&utm_term=x`],
    ['utm_id', `?utm_id=1&${AD.slice(1)}`],
    ['重複的 utm_term', `${AD}&utm_term=x&utm_term=y`],
    ['順序不同', '?utm_content=full486&utm_campaign=tx_v4_host_20261230&utm_medium=paid_social&utm_source=meta'],
  ])('多了四欄以外的參數或換順序（%s）→ 照樣是 m01a', (_name, search) => {
    expect(codeFromUtm(search)).toBe('m01a');
  });

  it.each([
    ['來源不同', AD.replace('meta', 'google')],
    ['媒介不同', AD.replace('paid_social', 'paid')],
    ['活動不同', AD.replace('20261230', '20261231')],
    ['素材不同', AD.replace('full486', 'full487')],
    ['來源大小寫不同', AD.replace('meta', 'Meta')],
    ['媒介大小寫不同', AD.replace('paid_social', 'Paid_Social')],
    ['活動大小寫不同', AD.replace('tx_v4', 'TX_V4')],
    ['素材大小寫不同', AD.replace('full486', 'Full486')],
    ['缺來源', AD.replace('utm_source=meta&', '')],
    ['缺媒介', AD.replace('utm_medium=paid_social&', '')],
    ['缺活動', AD.replace('utm_campaign=tx_v4_host_20261230&', '')],
    ['缺素材', AD.replace('&utm_content=full486', '')],
    ['來源重複', `${AD}&utm_source=meta`],
    ['媒介重複', `${AD}&utm_medium=paid_social`],
    ['活動重複', `${AD}&utm_campaign=tx_v4_host_20261230`],
    ['素材重複', `${AD}&utm_content=full486`],
    ['只有 utm_term', '?utm_term=x'],
    ['只有 utm_id', '?utm_id=1'],
    ['空值', '?utm_source=&utm_medium=&utm_campaign=&utm_content='],
    ['原型鏈名稱', '?utm_source=constructor&utm_medium=paid_social&utm_campaign=toString&utm_content=__proto__'],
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
  it.each([['f01a'], ['m02a'], ['m01b'], ['M01A'], ['m01a '], ['<b>'], ['']])('不在表內（%s）→ other', (value) => {
    expect(knownCode([value])).toBe('other');
  });
  it('重複 → other', () => {
    expect(knownCode(['m01a', 'm01a'])).toBe('other');
  });
});

describe('和後端約定的代號格式', () => {
  it('格式檔與後端逐字相同（改格式要兩邊一起改，再更新這個雜湊）', () => {
    const text = readFileSync('src/core/entry-key-format.json', 'utf8').replace(/\r\n/g, '\n');
    expect(createHash('sha256').update(text).digest('hex')).toBe('61f3f1f82d683e6cd848db5c556a970f5943a65c0fdfe031169e567ba2bc111c');
  });

  it('登記的代號都在格式內，沒登記的也是約定的那一個', () => {
    const [platform, wave, creative] = [codeFromUtm(AD)!.slice(0, 1), codeFromUtm(AD)!.slice(1, 3), codeFromUtm(AD)!.slice(3)];
    expect(format.platforms).toContain(platform);
    expect(Number(wave)).toBeGreaterThan(0);
    expect(Number(wave)).toBeLessThanOrEqual(format.waves);
    expect(format.creatives).toContain(creative);
    expect(codeFromUtm('?utm_source=x')).toBe(format.other);
  });
});
