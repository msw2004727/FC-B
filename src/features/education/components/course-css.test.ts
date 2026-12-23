import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(process.cwd(), 'src/features/education/components/course.css'), 'utf8');

describe('course.css：俱樂部頁內的課程按鈕（站長 12-23）', () => {
  it('按鈕類的底色、框線、字色、字級、粗細都帶三個以上 class，蓋得過 .legacy-ui button 與 .td-v2-shell button', () => {
    const seen = new Set<string>();
    postcss.parse(css).walkRules((rule) => {
      let styled = false;
      rule.walkDecls(/^(background|border|border-color|color|font-size|font-weight)$/, () => { styled = true; });
      if (!styled) return;
      for (const sel of rule.selectors) {
        const hit = /\.ck-(btn(?!-row)[\w-]*|ghost|round|more|opt(?!-)|opt-add)(?=[:.\[]|$)[^ ]*$/.exec(sel);
        if (!hit) continue;
        seen.add(hit[1]!);
        expect(sel.replace(/:not\([^)]*\)/g, '').match(/\.[\w-]+/g)!.length, sel).toBeGreaterThanOrEqual(3);
      }
    });
    for (const name of ['btn', 'btn-o', 'btn-dis', 'btn-red', 'ghost', 'round', 'more', 'opt-add']) expect([...seen]).toContain(name);
  });

  it('排版情境規則（底部按鈕列、課堂列、卡片、空狀態）的 class 數都比按鈕基底多，不會被反蓋', () => {
    const contexts: string[] = [];
    postcss.parse(css).walkRules((rule) => {
      for (const sel of rule.selectors) {
        const hit = /\.ck-(btn-row|line-act|card-f|empty)\s*>?\s*\.ck-btn$/.exec(sel);
        if (!hit) continue;
        contexts.push(hit[1]!);
        expect(sel.match(/\.[\w-]+/g)!.length, sel).toBeGreaterThan(3);
      }
    });
    expect(contexts.sort()).toEqual(['btn-row', 'card-f', 'empty', 'line-act']);
  });
});
