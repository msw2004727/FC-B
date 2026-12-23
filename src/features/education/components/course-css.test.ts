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
});
