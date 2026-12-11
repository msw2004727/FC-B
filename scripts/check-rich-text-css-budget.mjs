/**
 * check-rich-text-css-budget.mjs — 全站共用富文字元件（src/ui/rich-text/）樣式的實際打包大小。
 *
 * 由來：顧問 §3.1567 A2（2026-12-10）。賽事補充規則的編輯器與顯示樣式做成全站共用元件，
 *   不算賽事 CSS，但不能沒有上限：src/ui/rich-text/**\/*.css 壓縮後合計 ≤ 6,000 B，進 CI。
 *   這是第四條固定硬上限（另三條：入口 62,000、首頁合計 130,000、賽事 CSS 150,000），之後要調只能站長本人決定。
 *
 * 口徑：與 check-cp-css-budget.mjs 完全相同（共用它的 measureSources）：每支各自當入口打包、行首 @import 不展開、
 *   專案的 Vite、同一個 build.target、預設 CSS 壓縮；不寫檔、不連網、不讀 .env。KB = 1000 bytes。
 *   清單由目錄自動收集（新增檔自動列入，不需手動登記）。
 *
 * 用法：node scripts/check-rich-text-css-budget.mjs [上限]   （沒給上限用 6000）
 *   超過上限結束碼 1；等於上限通過；目錄裡沒有任何 .css 也通過（印 0）。
 */
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exceedsLimit, measureSources, parseLimit } from './check-cp-css-budget.mjs';

export const RICH_TEXT_CSS_LIMIT = 6000;
export const RICH_TEXT_DIR = 'src/ui/rich-text';
const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** 目錄底下所有 .css（相對專案根目錄、用 / 分隔、排序固定）。 */
export function listRichTextCss(root = ROOT, dir = RICH_TEXT_DIR) {
  const out = [];
  const walk = (rel) => {
    const abs = path.join(root, rel);
    for (const name of readdirSync(abs)) {
      const childRel = `${rel}/${name}`;
      if (statSync(path.join(root, childRel)).isDirectory()) walk(childRel);
      else if (name.endsWith('.css')) out.push(childRel);
    }
  };
  walk(dir);
  return out.sort();
}

async function main() {
  let limit;
  try {
    limit = parseLimit(process.argv[2]) ?? RICH_TEXT_CSS_LIMIT;
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
    return;
  }
  const files = listRichTextCss();
  const rows = files.length
    ? await measureSources(files.map((rel) => ({ rel, css: readFileSync(path.join(ROOT, rel), 'utf8') })))
    : [];
  const total = rows.reduce((s, r) => s + r.min, 0);
  console.log(`共用富文字樣式（${RICH_TEXT_DIR}，各支單獨打包、@import 不展開；KB = 1000 bytes）`);
  for (const r of rows) console.log(`  ${r.rel}  ${r.min} bytes（原始 ${r.raw}，gzip ${r.gzip}）`);
  console.log(`合計 ${total} bytes`);
  if (exceedsLimit(total, limit)) {
    console.log(`上限 ${limit} bytes：超過 ${total - limit} bytes`);
    process.exitCode = 1;
  } else {
    console.log(`上限 ${limit} bytes：通過，餘 ${limit - total} bytes`);
  }
}

function isMainModule() {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  try {
    return realpathSync(path.resolve(argv1)) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) await main();
