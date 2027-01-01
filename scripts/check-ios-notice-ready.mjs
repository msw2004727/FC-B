#!/usr/bin/env node
// iPhone App 補充說明兩頁的上線前檢查：還有日期佔位或【…】標記就失敗。
// 用法：node scripts/check-ios-notice-ready.mjs [頁面所在目錄，預設 public]
// 不放進 vitest：日期要到上線當天才填，全套測試平常要能通過。
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const NOTICE_PAGES = ['ios-app-notice.html', 'ios-app-notice-1.html', 'ios-app-notice-2.html'];

/** 回傳一頁裡還沒處理掉的字樣；空陣列代表可以上線。 */
export function findUnfinished(html) {
  return html.match(/__[A-Z]+__|【[^】]*】?|】/g) ?? [];
}

export function checkNoticeDir(dir) {
  return NOTICE_PAGES.flatMap((name) => {
    const file = join(dir, name);
    if (!existsSync(file)) return [`${name}：找不到檔案`];
    return findUnfinished(readFileSync(file, 'utf8')).map((hit) => `${name}：${hit}`);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const dir = process.argv[2] ?? fileURLToPath(new URL('../public', import.meta.url));
  const problems = checkNoticeDir(dir);
  if (problems.length) {
    console.error(`不可上線，請先處理：\n${problems.join('\n')}`);
    process.exit(1);
  }
  console.log('iPhone App 補充說明：沒有佔位或標記。');
}
