// 2026-12-02 正式站小組管理面板沒套到樣式：面板 CSS 放在 components/legacy/，打包時被 scripts/legacy-css-scope.mjs
// 加上 .legacy-ui 前綴，而 BottomSheet 用 portal 掛在 body（不在 .legacy-ui 裡），整份失效；harness 不走這個外掛所以沒抓到。
// 這裡用同一個 PostCSS 外掛實跑，並對所有 BottomSheet／Modal 的 class 做通用檢查，防止再犯。
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
// @ts-expect-error 純 JS 建置工具，與 vite.config.ts 使用同一個 scope 外掛。
import { legacyCssScope } from '../../../scripts/legacy-css-scope.mjs';

const ROOT = resolve(__dirname, '../../..');
const SRC = join(ROOT, 'src');

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const posix = (p: string): string => p.split(String.fromCharCode(92)).join('/');
const isLegacyCss = (p: string): boolean => /\/legacy\/[^/]+\.css$/.test(posix(p));

async function scopedSelectors(file: string): Promise<string[]> {
  const out = await postcss([legacyCssScope()]).process(readFileSync(file, 'utf8'), { from: file });
  const list: string[] = [];
  out.root.walkRules((r) => { list.push(...r.selectors); });
  return list;
}

describe('俱樂部小組面板 CSS 在正式建置不會被 .legacy-ui 限定', () => {
  it('subgroup-sheets.css 經過 legacy-css-scope 後選擇器不帶 .legacy-ui', async () => {
    const file = join(SRC, 'features/clubs/subgroup-sheets.css');
    const selectors = await scopedSelectors(file);
    expect(selectors.some((s) => s.includes('.sg-list'))).toBe(true);
    expect(selectors.filter((s) => s.startsWith('.legacy-ui'))).toEqual([]);
  });

  it('面板元件匯入的 CSS 都不在 legacy/ 目錄', () => {
    const file = join(SRC, 'features/clubs/components/legacy/TeamSubgroupSheets.tsx');
    const imports = [...readFileSync(file, 'utf8').matchAll(/import\s+'([^']+\.css)'/g)].map((m) => m[1]!);
    expect(imports.length).toBeGreaterThan(0);
    for (const rel of imports) expect(isLegacyCss(resolve(file, '..', rel))).toBe(false);
  });
});

describe('BottomSheet／Modal 的 class 不能只靠 legacy/ 目錄的 CSS（portal 掛在 body，會被 .legacy-ui 前綴擋掉）', () => {
  it('每個傳給 <BottomSheet>／<Modal> 的 class，至少在一份非 legacy/ 的 CSS 有定義', () => {
    const files = walk(SRC);
    const css = files.filter((f) => f.endsWith('.css'));
    const defined = (cls: string, legacy: boolean): boolean =>
      css.some((f) => isLegacyCss(f) === legacy && new RegExp(String.raw`\.${cls}(?![\w-])`).test(readFileSync(f, 'utf8')));
    const problems: string[] = [];
    for (const f of files.filter((x) => /\.tsx$/.test(x) && !/\.test\.tsx$/.test(x) && !posix(x).includes('/src/dev/'))) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/<(?:BottomSheet|Modal)\b[^>]*?\sclass="([^"]+)"/gs)) {
        for (const cls of m[1]!.split(/\s+/).filter(Boolean)) {
          if (defined(cls, true) && !defined(cls, false)) problems.push(`${posix(relative(ROOT, f))}: .${cls}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
