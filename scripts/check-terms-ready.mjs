#!/usr/bin/env node
// 條款換版推前檢查：node scripts/check-terms-ready.mjs [--launch YYYY-MM-DD] [--root <工作樹>]
// 四個政策頁、刪除帳號說明頁與支援頁：不可留大括號佔位、不可出現 1/31；生效日距上線日要滿 15 天。
// 上線日預設＝今天（台北）。獨立執行、不掛進全套測試（佔位階段本來就會失敗）。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PAGES = ['terms.html', 'terms-next.html', 'privacy.html', 'privacy-next.html', 'account-deletion.html', 'support.html'];
// 支援頁另一個 commit 上線：檔案不存在時略過（其他頁缺檔一律失敗）。
const OPTIONAL = 'support.html';
const MIN_DAYS = 15;
const DATE = String.raw`(\d{4}) 年 (\d{1,2}) 月 (\d{1,2}) 日`;
const toIso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

const decode = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&(lbrace|lcub);/g, '{')
  .replace(/&(rbrace|rcub);/g, '}')
  .replace(/&nbsp;/g, ' ');

function stringsOf(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (value && typeof value === 'object') for (const v of Object.values(value)) stringsOf(v, out);
  return out;
}

/** 讀者看得到的文字：拿掉註解與 CSS；JSON-LD 只留字串值（結構用的大括號不算佔位）。 */
function proseOf(html, problems) {
  const jsonTexts = [];
  const rest = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi, (_, body) => {
      try {
        stringsOf(JSON.parse(body), jsonTexts);
      } catch {
        problems.push('JSON-LD 解析失敗');
      }
      return '';
    });
  return decode(`${rest}\n${jsonTexts.join('\n')}`);
}

export function checkPage(name, html) {
  const problems = [];
  const prose = proseOf(html, problems);
  for (const line of prose.split('\n')) {
    const hit = line.match(/[{｛][^{}｛｝]{0,30}[}｝]?|[}｝]/);
    if (hit) problems.push(`大括號佔位：${hit[0]}`);
  }
  // 佔位若寫在 CSS／註解裡也一樣算沒換掉。
  if (!prose.includes('上線日') && /\{上線日\}/.test(html)) problems.push('大括號佔位：{上線日}');
  const plain = decode(html.replace(/<[^>]*>/g, ''));
  if (/(?<!\d)0?1\s*月\s*31\s*日/.test(plain)) problems.push('出現「1 月 31 日」');
  if (/(?<!\d)0?1\s*[/／]\s*31(?!\d)/.test(plain)) problems.push('出現「1/31」');
  return problems.map((p) => `${name}：${p}`);
}

/** 兩個 -next 頁的「最後更新日期（＝上線日）」與生效日；launch 是實際上線日 YYYY-MM-DD。 */
export function checkDates(pages, launch) {
  const problems = [];
  const effective = new Set();
  for (const name of ['terms-next.html', 'privacy-next.html']) {
    const m = pages[name].match(new RegExp(`最後更新日期：${DATE}（生效日：${DATE}）`));
    if (!m) {
      problems.push(`${name}：讀不到「最後更新日期：…（生效日：…）」`);
      continue;
    }
    const printed = toIso(m[1], m[2], m[3]);
    const eff = toIso(m[4], m[5], m[6]);
    effective.add(eff);
    if (printed !== launch) problems.push(`${name}：頁面寫的上線日 ${printed} 與實際上線日 ${launch} 不符`);
    const days = Math.round((Date.parse(eff) - Date.parse(launch)) / 86400000);
    if (days < MIN_DAYS) problems.push(`${name}：生效日 ${eff} 距上線日 ${launch} 只有 ${days} 天（至少 ${MIN_DAYS} 天）`);
  }
  if (effective.size > 1) problems.push(`兩個新版頁的生效日不一致：${[...effective].join('、')}`);
  return problems;
}

export function checkTerms(pages, launch) {
  const names = PAGES.filter((name) => name !== OPTIONAL || pages[name] !== undefined);
  return [...names.flatMap((name) => checkPage(name, pages[name])), ...checkDates(pages, launch)];
}

function main(argv) {
  const opt = (flag, fallback) => {
    const i = argv.indexOf(flag);
    return i < 0 ? fallback : argv[i + 1];
  };
  const root = opt('--root', fileURLToPath(new URL('..', import.meta.url)));
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());
  const launch = opt('--launch', today);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(launch ?? '') || Number.isNaN(Date.parse(launch))) {
    console.error('--launch 要是 YYYY-MM-DD');
    return 2;
  }
  const pages = Object.fromEntries(
    PAGES.filter((n) => n !== OPTIONAL || existsSync(join(root, 'public', n))).map((n) => [n, readFileSync(join(root, 'public', n), 'utf8')]),
  );
  const problems = checkTerms(pages, launch);
  if (problems.length) {
    console.error(`不可推（上線日 ${launch}）：\n${problems.map((p) => `- ${p}`).join('\n')}`);
    return 1;
  }
  console.log(`通過（上線日 ${launch}）`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2));
