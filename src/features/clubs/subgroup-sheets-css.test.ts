// 2026-12-02 正式站小組管理面板沒套到樣式：面板 CSS 放在 components/legacy/，打包時被 scripts/legacy-css-scope.mjs
// 加上 .legacy-ui 前綴，而 BottomSheet 用 portal 掛在 body（不在 .legacy-ui 裡），整份失效；harness 不走這個外掛所以沒抓到。
// 這裡用同一個 PostCSS 外掛實跑，守住小組面板這一處。全站通用檢查（portal 範圍、子元件、模板字串、body／html 狀態 class）
// 搬到 src/styles/portal-legacy-css.test.ts（2026-12-03，取代本檔原本只看 <BottomSheet>／<Modal> 字面 class 的通用檢查：
// 它遇到 `=>` 會截斷、掃原文判斷有無定義、另抄一份 legacy 判斷正規式）。
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
// @ts-expect-error 純 JS 建置工具，與 vite.config.ts 使用同一個 scope 外掛與 legacy 判斷。
import { isLegacyCssFile, legacyCssScope } from '../../../scripts/legacy-css-scope.mjs';

const ROOT = resolve(__dirname, '../../..');
const SRC = join(ROOT, 'src');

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
    for (const rel of imports) expect(isLegacyCssFile(resolve(file, '..', rel))).toBe(false);
  });
});
