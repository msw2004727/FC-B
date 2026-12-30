import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

it('橫幅外框不能被捲動（固定的按鈕才不會被帶走），舊瀏覽器退回 hidden', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/features/home/legacy/home.css'), 'utf8');
  expect(css).toMatch(/\.banner-carousel \{[^}]*overflow: hidden;/);
  expect(css).toContain('@supports (overflow: clip) { .banner-carousel { overflow: clip; } }');
  expect(css.match(/\.banner-carousel\b[^{]*\{[^}]*overflow/g)).toHaveLength(2);
});

it('軌道不移動、固定內容自成一層：換到第二張以後 iPhone 仍會畫出固定按鈕', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/features/home/legacy/home.css'), 'utf8');
  expect(css).not.toMatch(/\.banner-track \{[^}]*(transform:|will-change)/);
  expect(css).toMatch(/\.banner-slide \{[^}]*transition: inherit/); // 各張沿用軌道的動畫，軌道設 none 時一起停
  expect(css).toMatch(/\.banner-fixed-content, \.banner-dots \{[^}]*transform: translateZ\(0\)/);
});
