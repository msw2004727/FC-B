import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(process.cwd(), 'src/features/education/components/course.css'), 'utf8');

describe('course.css：俱樂部頁內的課程按鈕（站長 12-23）', () => {
  it('按鈕類的底色、框線、字色都帶兩個以上 class，蓋得過全站的 .legacy-ui button', () => {
    const seen = new Set<string>();
    postcss.parse(css).walkRules((rule) => {
      let styled = false;
      rule.walkDecls(/^(background|border|border-color|color)$/, () => { styled = true; });
      if (!styled) return;
      for (const sel of rule.selectors) {
        const hit = /\.ck-(btn(?!-row)[\w-]*|ghost|round|more|opt(?!-)|opt-add)(?=[:.\[]|$)[^ ]*$/.exec(sel);
        if (!hit) continue;
        seen.add(hit[1]!);
        expect(sel.replace(/:not\([^)]*\)/g, '').match(/\.[\w-]+/g)!.length, sel).toBeGreaterThanOrEqual(2);
      }
    });
    for (const name of ['btn', 'btn-o', 'btn-dis', 'btn-red', 'ghost', 'round', 'more', 'opt-add']) expect([...seen]).toContain(name);
  });
});
