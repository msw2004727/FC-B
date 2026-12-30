import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

it('橫幅外框不能被捲動（固定的按鈕才不會被帶走），舊瀏覽器退回 hidden', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/features/home/legacy/home.css'), 'utf8');
  expect(css).toMatch(/\.banner-carousel \{[^}]*overflow: hidden;/);
  expect(css).toContain('@supports (overflow: clip) { .banner-carousel { overflow: clip; } }');
  expect(css.match(/\.banner-carousel\b[^{]*\{[^}]*overflow/g)).toHaveLength(2);
});
