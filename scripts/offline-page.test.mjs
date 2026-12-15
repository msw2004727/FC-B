// @vitest-environment node
/** offline.html 產生（§3.1810）：樣板沒有寫死的畫面文字；字典缺漏就讓建置失敗；`<` 不會提早結束 script。 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { OFFLINE_PAGE_LOCALES, renderOfflinePage } from './offline-page.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const template = readFileSync(path.join(root, 'scripts/offline-page.html'), 'utf8');
const dictOf = (locale) =>
  JSON.parse(readFileSync(path.join(root, 'src/features/offline/locales-lazy', `${locale}.json`), 'utf8'));
const all = () => Object.fromEntries(OFFLINE_PAGE_LOCALES.map((l) => [l, dictOf(l)]));

describe('offline-page', () => {
  it('樣板去掉註解後沒有中日韓泰越文字（畫面文字只來自字典）', () => {
    const code = template.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(code).not.toMatch(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u0e00-\u0e7f]/);
    expect(code).not.toMatch(/Không|Thử/);
  });

  it('產出含六語系三個 key，與字典檔相同；zh-CN 不放（M-012）', () => {
    const out = renderOfflinePage(template, all());
    const dict = JSON.parse(/var M=(\{.*?\});/.exec(out)[1]);
    expect(Object.keys(dict)).toEqual(['zh-TW', 'en', 'ja', 'ko', 'th', 'vi']);
    for (const l of OFFLINE_PAGE_LOCALES) expect(dict[l]).toEqual(dictOf(l));
  });

  it('缺語系、缺 key、空字串、樣板沒有佔位字：丟錯', () => {
    const d = all();
    expect(() => renderOfflinePage(template, { ...d, th: undefined })).toThrow(/th/);
    expect(() => renderOfflinePage(template, { ...d, en: { offline: 'a', server: 'b' } })).toThrow(/en\.retry/);
    expect(() => renderOfflinePage(template, { ...d, ja: { ...d.ja, server: ' ' } })).toThrow(/ja\.server/);
    expect(() => renderOfflinePage('<html></html>', d)).toThrow(/__OFFLINE_I18N__/);
  });

  it('字典含 </script> 也不會提早結束 script', () => {
    const d = all();
    const out = renderOfflinePage(template, { ...d, en: { ...d.en, retry: '</script><b>' } });
    expect(out).not.toContain('</script><b>');
    expect(out).toContain('\\u003c/script>\\u003cb>');
  });
});
