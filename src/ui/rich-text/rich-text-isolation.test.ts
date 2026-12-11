// @vitest-environment node
// 共用富文字元件的隔離守門（顧問 §3.1567 A1、A3）：
// - A1：src/ui/rich-text 內不得出現賽事專屬 token、選擇器或賽事模組路徑，否則就是把賽事樣式換個資料夾放。
// - A3：編輯器只能動態載入；editor/ 以外的檔不得靜態 import 編輯器（觀眾不載編輯器）。
// - A2 的 6,000 B 上限由 scripts/check-rich-text-css-budget.mjs 量（CI 另一步），這裡只確認腳本收得到檔。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-expect-error 純 JS 檢查腳本，與 CI 的 A2 上限量測共用同一份清單。
import { listRichTextCss } from '../../../scripts/check-rich-text-css-budget.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const SELF = path.basename(fileURLToPath(import.meta.url));
const FORBIDDEN = ['--d2-', '.cps-', '.cph-', 'features/competitions'];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const abs = path.join(dir, name);
    return statSync(abs).isDirectory() ? walk(abs) : [abs];
  });
}

const files = walk(DIR).filter((f) => path.basename(f) !== SELF);

describe('rich-text 隔離（A1）', () => {
  it('有檔案可檢查', () => {
    expect(files.length).toBeGreaterThan(0);
  });
  it.each(FORBIDDEN)('沒有任何檔含「%s」', (needle) => {
    const hits = files.filter((f) => readFileSync(f, 'utf8').includes(needle)).map((f) => path.relative(DIR, f));
    expect(hits).toEqual([]);
  });
  it('不得 import 任何 features/ 模組（含 @/features 與相對路徑）', () => {
    const re = /from\s+['"](?:@\/features\/|(?:\.\.\/)+features\/)|import\(\s*['"](?:@\/features\/|(?:\.\.\/)+features\/)/;
    const hits = files.filter((f) => /\.(ts|tsx)$/.test(f) && re.test(readFileSync(f, 'utf8'))).map((f) => path.relative(DIR, f));
    expect(hits).toEqual([]);
  });
});

describe('編輯器只能動態載入（A3）', () => {
  it('整個 src 裡 editor/ 以外的檔，沒有靜態 import 編輯器（含只載樣式的 import；import type 不算）', () => {
    const SRC = path.resolve(DIR, '../..');
    const EDITOR = path.join(DIR, 'editor') + path.sep;
    const outside = walk(SRC).filter((f) => /\.(ts|tsx)$/.test(f) && !f.startsWith(EDITOR));
    // import x from '…'、import '…'、export … from '…'；import type／export type 排除
    const re = /(?:^|\n)\s*(?:import|export)(?!\s+type\b)(?:\s[^;'"]*?from)?\s*['"]([^'"]+)['"]/g;
    const hits = outside.filter((f) => {
      const inDir = f.startsWith(DIR + path.sep);
      for (const m of readFileSync(f, 'utf8').matchAll(re)) {
        const spec = m[1] ?? '';
        if (spec.includes('rich-text/editor') || (inDir && spec.startsWith('./editor/'))) return true;
      }
      return false;
    }).map((f) => path.relative(SRC, f));
    expect(hits).toEqual([]);
  });
});

describe('樣式上限腳本收得到檔（A2）', () => {
  it('listRichTextCss 列出本目錄全部 .css', () => {
    const fromFs = files.filter((f) => f.endsWith('.css')).map((f) => path.relative(DIR, f).split(path.sep).join('/')).sort();
    const fromScript = (listRichTextCss() as string[]).map((r) => r.replace('src/ui/rich-text/', '')).sort();
    expect(fromScript).toEqual(fromFs);
  });
});
