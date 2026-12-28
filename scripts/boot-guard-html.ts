/** 把 scripts/boot-guard.js 縮小後內嵌進 index.html 的 `<!--fcb-boot-guard-->`；說明見該檔。標記不是剛好一個、縮小失敗或內容會提早結束 script 就丟錯讓建置失敗。 */
import { readFileSync } from 'node:fs';
import { minifySync, type Plugin } from 'vite';

export const BOOT_GUARD_MARKER = '<!--fcb-boot-guard-->';

export function readBootGuardSource(): string {
  return readFileSync(new URL('./boot-guard.js', import.meta.url), 'utf8');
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
