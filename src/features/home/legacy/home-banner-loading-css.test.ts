import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postcss, { type Rule } from 'postcss';
import { describe, expect, it } from 'vitest';
// @ts-expect-error 純 JS 建置工具，與 vite.config.ts 使用同一個 scope 外掛。
import { legacyCssScope } from '../../../../scripts/legacy-css-scope.mjs';

// 站長 12-01 首頁診斷定案：橫幅第 2 張以後圖片載入中，slide 不再整張淡化（opacity:.15 會連深色遮罩一起淡掉，
// 疊在上面的白字「找活動、開團…」在淺色底上看不見），改成維持不透明、深色底。jsdom 不套 CSS，這裡靜態守住打包後的規則。

function rulesFor(file: string, selector: string): Array<Record<string, string>> {
  const path = resolve(process.cwd(), 'src/features/home/legacy', file);
  const root = postcss([legacyCssScope()]).process(readFileSync(path, 'utf8'), { from: path }).sync().root;
  const out: Array<Record<string, string>> = [];
  root.walkRules((rule: Rule) => {
    if (!rule.selectors.includes(selector)) return;
    const decls: Record<string, string> = {};
    rule.walkDecls((d) => { decls[d.prop] = d.value; });
    out.push(decls);
  });
  return out;
}

describe('首頁橫幅載入中樣式（站長 12-01）', () => {
  it('.banner-slide--loading 不再用 opacity 淡化，改深色底', () => {
    const rules = rulesFor('home.css', '.legacy-ui .banner-slide--loading');
    expect(rules.length).toBeGreaterThan(0);
    for (const decls of rules) expect(decls.opacity).toBeUndefined();
    expect(rules.some((d) => d['background-color'] === '#0f172a')).toBe(true);
  });

  it('首頁所有 CSS 都沒有讓 .banner-slide 或其遮罩低於全不透明的規則', () => {
    for (const file of ['home.css', 'home-glass.css']) {
      const path = resolve(process.cwd(), 'src/features/home/legacy', file);
      const root = postcss([legacyCssScope()]).process(readFileSync(path, 'utf8'), { from: path }).sync().root;
      root.walkRules((rule: Rule) => {
        if (!rule.selectors.some((s) => s.includes('.banner-slide'))) return;
        rule.walkDecls('opacity', (d) => {
          throw new Error(`${file}: ${rule.selector} 設了 opacity:${d.value}`);
        });
      });
    }
  });

  it('開團鈕內的轉圈疊在金框與藍底（::before／::after，z-index 1、2）之上', () => {
    const rules = rulesFor('home.css', '.legacy-ui .home-create-event-btn .busy-spinner');
    expect(rules.some((d) => d['z-index'] === '3')).toBe(true);
  });
});
