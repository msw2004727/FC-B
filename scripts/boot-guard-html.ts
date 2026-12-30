/** 把 scripts/boot-guard.js 縮小後內嵌進 index.html 的 `<!--fcb-boot-guard-->`；說明見該檔。標記不是剛好一個、縮小失敗或內容會提早結束 script 就丟錯讓建置失敗。 */
import { readFileSync } from 'node:fs';
import { minifySync, type Plugin } from 'vite';
import { REFRESH_SVG, UPDATE_PROMPT_FX_CSS, buildFlareSvg, computeOrbit, computeOrbitMotion } from '../src/core/update-prompt-fx.ts';

export const BOOT_GUARD_MARKER = '<!--fcb-boot-guard-->';

/** 提示列外觀的來源。測試用它換成壞掉的內容，確認會丟錯。 */
export const BAR_LOOK = {
  css: UPDATE_PROMPT_FX_CSS,
  motion: computeOrbitMotion(computeOrbit(328, 60)),
  icon: REFRESH_SVG,
  flare: buildFlareSvg('fcb'),
};
export type BarLook = typeof BAR_LOOK;

function check(ok: boolean, what: string): void {
  if (!ok) throw new Error(`boot-guard：update-prompt-fx 的${what}和預期不同，請同步 scripts/boot-guard-html.ts`);
}

/**
 * 提示列樣式：直接取 update-prompt-fx 的 CSS，選擇器縮成 `&`，去掉註解與空白，再接上光軌與星芒的關鍵幀。
 * 光軌的 dashoffset 全程等速，與尺寸無關；星芒時間點是「右上角位置＋固定差」，寫成 `[差]` 由頁面依實際尺寸代入。
 */
function barCss({ css, motion }: BarLook): string {
  const base = css
    .replaceAll('#sw-reload-deferred-prompt.sw-reload-fx', '&')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/ ?([{};,]) ?/g, '$1')
    .replace(/: /g, ':')
    .replace(/;}/g, '}')
    .trim();
  check(base.startsWith('&') && !base.includes('#sw-reload-deferred-prompt'), '樣式選擇器');
  check(motion.layers.length === 3 && motion.burst.length > 2, '關鍵幀');
  const orbit = motion.layers.map(({ name, len, offset0, offset100 }) =>
    `@keyframes fcb${name}{0%{stroke-dashoffset:${offset0.toFixed(3)}}to{stroke-dashoffset:${offset100.toFixed(3)}}}`
    + `& .orbit .${name}{stroke-dasharray:${len.toFixed(2)} ${(100 - len).toFixed(2)};animation:fcb${name} 3.6s linear infinite}`).join('');
  const burst = motion.burst.map(({ pct, opacity, transform }, i) => {
    const at = i === 0 || i === motion.burst.length - 1 ? String(pct) : `[${(pct - motion.ec).toFixed(3)}]`;
    return `${at}%{opacity:${opacity};transform:${transform}}`;
  }).join('');
  return `${base}${orbit}@keyframes fcbburst{${burst}}& .burst{animation:fcbburst 3.6s linear infinite}`;
}

/** 把提示列的樣式、圖示與星芒填進 boot-guard.js 的原始碼（來源只有 update-prompt-fx.ts 那一份）。 */
export function fillBootGuard(raw: string, look: BarLook = BAR_LOOK): string {
  check(look.icon.includes('<svg'), '圖示');
  check(look.flare.includes('<svg'), '星芒');
  let source = raw;
  for (const [name, value] of [['__BAR_CSS__', barCss(look)], ['__BAR_ICON__', look.icon], ['__BAR_FLARE__', look.flare]] as const) {
    if (!source.includes(name)) throw new Error(`boot-guard：找不到 ${name}`);
    source = source.replaceAll(name, () => JSON.stringify(value));
  }
  return source;
}

export function readBootGuardSource(): string {
  return fillBootGuard(readFileSync(new URL('./boot-guard.js', import.meta.url), 'utf8'));
}

export function injectBootGuard(html: string, source: string): string {
  if (html.split(BOOT_GUARD_MARKER).length !== 2) throw new Error(`boot-guard：index.html 必須剛好有一個 ${BOOT_GUARD_MARKER}`);
  const result = minifySync('boot-guard.js', source);
  const code = result.code.trim();
  if (result.errors.length > 0 || !code) throw new Error('boot-guard：縮小失敗');
  if (/<\/script/i.test(code)) throw new Error('boot-guard：內容不得含 </script');
  return html.replace(BOOT_GUARD_MARKER, () => `<script id="fcb-boot-guard">${code}</script>`);
}

export function bootGuardHtml(): Plugin {
  return {
    name: 'fcb-boot-guard-html',
    transformIndexHtml: { order: 'pre', handler: (html) => injectBootGuard(html, readBootGuardSource()) },
  };
}
