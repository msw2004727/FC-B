import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';

/** 靜態內容頁統一插入的統計腳本標籤。 */
export const PAGE_TALLY_TAG = '<script src="/page-tally.js" defer></script>';

/**
 * 在最後的 </body> 前插入統計腳本。
 * 必須剛好有一個 </body>，且原始內容尚未包含 page-tally.js，否則丟錯並帶上檔名。
 */
export function injectPageTally(html: string, name: string): string {
  if (html.includes('page-tally.js')) {
    throw new Error(`page-tally-html：${name} 已含 page-tally.js`);
  }
  const matches = Array.from(html.matchAll(/<\/body>/gi));
  if (matches.length !== 1) {
    throw new Error(`page-tally-html：${name} 必須剛好有一個 </body>`);
  }
  const match = matches[0];
  if (!match || match.index === undefined) {
    throw new Error(`page-tally-html：${name} 找不到 </body>`);
  }
  return html.slice(0, match.index) + PAGE_TALLY_TAG + html.slice(match.index);
}

/** 遞迴列出 publicDir 內所有 .html 的相對路徑，排除 assets/404.html，排序後回傳。 */
export function listContentPages(publicDir: string): string[] {
  const pages: string[] = [];

  function walk(dir: string, rel: string): void {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(join(dir, entry.name), childRel);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.html')) {
        if (childRel !== 'assets/404.html') pages.push(childRel);
      }
    }
  }

  walk(publicDir, '');
  return pages.sort();
}

/**
 * 建置後把統計腳本注入所有靜態內容頁。
 *
 * 不改 public 原始檔：條款頁另有換版批次，且新增文章會自動涵蓋。
 */
export function pageTally(): Plugin {
  let publicDir = '';
  let outDir = '';

  return {
    name: 'fcb-page-tally',
    apply: 'build',
    configResolved(config) {
      publicDir = config.publicDir;
      outDir = resolve(config.root, config.build.outDir);
    },
    writeBundle: {
      order: 'post',
      sequential: true,
      handler() {
        for (const rel of listContentPages(publicDir)) {
          const file = join(outDir, rel);
          let html: string;
          try {
            html = readFileSync(file, 'utf8');
          } catch {
            throw new Error(`page-tally-html：找不到輸出檔 ${rel}`);
          }
          writeFileSync(file, injectPageTally(html, rel), 'utf8');
        }
      },
    },
  };
}
