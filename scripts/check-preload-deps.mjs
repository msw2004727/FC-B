/**
 * check-preload-deps.mjs — 建置後複核動態 import 依賴表（入口瘦身 C1，顧問 §3.1538 第 2 點）。
 *
 * scripts/entry-closure-preload.ts 在建置時把「入口靜態閉包已載入」的 JS 從 `__vite__mapDeps` 表濾掉。
 * 這裡只讀 dist，不用外掛的任何紀錄，獨立重算一次再比對：
 *   1. 從 index.html 的入口出發，沿著 chunk 頂層的靜態 import（`from"./x.js"`、`import"./x.js"`）算出入口靜態閉包。
 *   2. 每個 chunk 的 `__vite__mapDeps` 表（m.f=[…]）：
 *      a. 每一項都要是 dist 裡存在的檔（不能 404）；
 *      b. 不得含入口閉包內的 JS（確認濾法有生效；外掛被拿掉或掛鉤順序變了會在這裡失敗）。
 *   3. 每個動態 import 目標（`import(\`./x.js\`)`）：它的靜態閉包扣掉入口閉包後，每個 JS 都要在呼叫端的表裡，
 *      也就是「被濾掉的依賴全部在入口靜態閉包內」。以 chunk 為單位比對（同一 chunk 的所有呼叫共用一張表）。
 * CSS 依賴無法從 dist 推回原本清單；外掛不動 CSS（只濾 .js），由 entry-closure-preload 的單元測試把關。
 * 任一項讀不到、解析不出來都視為失敗（fail-closed）。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const STATIC_IMPORT = /(?:\bfrom|\bimport)\s*["'](\.\/[^"'`]+?\.js)["']/g;
const DYNAMIC_IMPORT = /\bimport\(\s*[`"'](\.\/[^`"']+?\.js)[`"']\s*\)/g;
// 抓不到的寫法（非 ./ 的 specifier、非字面的 import()）會讓閉包少一條邊而少檢查，遇到就判失敗（fail-closed）。
// 只比對壓縮後輸出的緊密寫法（from"…"、import"…"、import(…)），避免誤中字串內容（例如錯誤訊息裡的 from '…'）。
const UNSUPPORTED_STATIC = /(?:\bfrom|\bimport)"(?!\.\/[^"/]+?\.js")/;
const UNSUPPORTED_DYNAMIC = /\bimport\((?![`"']\.\/[^`"'/]+?\.js[`"']\))/;
const MAP_DEPS_TABLE =/__vite__mapDeps=\(i,m=__vite__mapDeps,d=\(m\.f\|\|\(m\.f=(\[[^\]]*\])\)\)\)/;

function uniqueMatches(code, re) {
  const out = new Set();
  for (const m of code.matchAll(re)) out.add(path.posix.basename(m[1]));
  return [...out];
}

/** 純函式：chunk 原始碼裡的靜態 import（只取 ./ 開頭的同目錄 chunk，回傳檔名）。 */
export function listStaticImports(code) {
  return uniqueMatches(code, STATIC_IMPORT);
}

/** 純函式：chunk 原始碼裡的字面動態 import 目標（回傳檔名）。 */
export function listDynamicImports(code) {
  return uniqueMatches(code, DYNAMIC_IMPORT);
}

/**
 * 純函式：chunk 的 `__vite__mapDeps` 表，回傳檔名陣列；沒有表回 null。
 * 有 `__vite__mapDeps` 字樣但解析不出表時丟錯（格式變了要人工看，不能當成沒有表）。
 */
export function readMapDepsTable(code) {
  if (!code.includes('__vite__mapDeps')) return null;
  const m = code.match(MAP_DEPS_TABLE);
  if (!m) throw new Error('有 __vite__mapDeps 但解析不出 m.f 檔名表');
  const list = JSON.parse(m[1]);
  if (!Array.isArray(list) || list.some((x) => typeof x !== 'string')) throw new Error('m.f 檔名表格式不符');
  return list;
}

/**
 * 純函式：依賴表的完整性判定。
 * chunks: Map<檔名, { staticImports: string[], dynamicImports: string[], mapDeps: string[] | null }>（只放 JS chunk）
 * existing: Set<string>（dist/assets 下所有檔名，含 CSS）
 */
export function evaluatePreloadDeps(entryFile, chunks, existing) {
  const problems = [];
  const closureOf = (start) => {
    const seen = new Set();
    const stack = [start];
    while (stack.length) {
      const file = stack.pop();
      if (seen.has(file)) continue;
      seen.add(file);
      const chunk = chunks.get(file);
      if (!chunk) {
        problems.push(`靜態 import 指向不存在的 chunk：${file}`);
        continue;
      }
      for (const dep of chunk.staticImports) stack.push(dep);
    }
    return seen;
  };

  if (!chunks.has(entryFile)) {
    return { ok: false, problems: [`找不到入口 chunk：${entryFile}`], entryClosure: [], tables: 0, dynamicTargets: 0, removedChecked: 0 };
  }
  const entryClosure = closureOf(entryFile);
  let tables = 0;
  let dynamicTargets = 0;
  let removedChecked = 0;

  for (const [file, chunk] of chunks) {
    const listed = new Set(chunk.mapDeps ?? []);
    if (chunk.mapDeps) {
      tables += 1;
      for (const dep of chunk.mapDeps) {
        if (!existing.has(dep)) problems.push(`${file} 的依賴表列了不存在的檔：${dep}`);
        if (dep.endsWith('.js') && entryClosure.has(dep)) problems.push(`${file} 的依賴表仍含入口閉包內的 JS（濾法沒生效？）：${dep}`);
      }
    }
    // 呼叫端執行時，它的靜態閉包已經載入，不需要預載，一併扣掉。
    const hostClosure = chunk.dynamicImports.length > 0 ? closureOf(file) : new Set();
    for (const target of chunk.dynamicImports) {
      dynamicTargets += 1;
      for (const dep of closureOf(target)) {
        if (entryClosure.has(dep)) {
          removedChecked += 1;
          continue;
        }
        // 目標本身由 import() 直接下載，不一定在表裡（只依賴自己時 Vite 寫 []）。
        if (hostClosure.has(dep) || dep === target) continue;
        if (!listed.has(dep)) problems.push(`${file} 動態載入 ${target}：需要的 ${dep} 不在依賴表，也不在入口靜態閉包`);
      }
    }
  }
  return { ok: problems.length === 0, problems, entryClosure: [...entryClosure].sort(), tables, dynamicTargets, removedChecked };
}

/** 讀 dist，回傳 evaluatePreloadDeps 的結果；entryHref 例如 /assets/index-xxxx.js。 */
export function inspectPreloadDeps(distDir, entryHref) {
  const fail = (reason) => ({ ok: false, problems: [reason], entryClosure: [], tables: 0, dynamicTargets: 0, removedChecked: 0 });
  const assetsDir = path.join(distDir, 'assets');
  if (!existsSync(assetsDir)) return fail(`找不到 ${assetsDir}`);
  const entryMatch = /^\/?assets\/([^/?#]+\.js)(?:[?#].*)?$/.exec(entryHref ?? '');
  if (!entryMatch) return fail(`入口路徑格式不符：${entryHref}`);
  let names;
  try {
    names = readdirSync(assetsDir);
  } catch (err) {
    return fail(`讀不到 ${assetsDir}：${err instanceof Error ? err.message : String(err)}`);
  }
  const existing = new Set(names.map((n) => `assets/${n}`));
  const chunks = new Map();
  for (const name of names) {
    if (!name.endsWith('.js')) continue;
    let code;
    try {
      code = readFileSync(path.join(assetsDir, name), 'utf8');
    } catch (err) {
      return fail(`讀不到 assets/${name}：${err instanceof Error ? err.message : String(err)}`);
    }
    const unsupported = code.match(UNSUPPORTED_STATIC) ?? code.match(UNSUPPORTED_DYNAMIC);
    if (unsupported) return fail(`assets/${name}：無法解析的 import 寫法（${code.slice(unsupported.index, unsupported.index + 40)}）`);
    let mapDeps;
    try {
      mapDeps = readMapDepsTable(code);
    } catch (err) {
      return fail(`assets/${name}：${err instanceof Error ? err.message : String(err)}`);
    }
    // 依賴表項目是 assets/ 開頭的完整路徑；chunk 之間的 import 是同目錄檔名。統一用 assets/<檔名>。
    chunks.set(`assets/${name}`, {
      staticImports: listStaticImports(code).map((n) => `assets/${n}`),
      dynamicImports: listDynamicImports(code).map((n) => `assets/${n}`),
      mapDeps,
    });
  }
  return evaluatePreloadDeps(`assets/${entryMatch[1]}`, chunks, existing);
}

export function renderPreloadDepsReport(result) {
  const lines = ['動態 import 依賴表複核（入口瘦身 C1，§3.1538：被濾掉的 JS 必須都在入口靜態閉包內）'];
  lines.push(`  入口靜態閉包 ${result.entryClosure.length} 檔；依賴表 ${result.tables} 張；動態 import 目標 ${result.dynamicTargets} 個；由入口閉包涵蓋的依賴 ${result.removedChecked} 項`);
  for (const problem of result.problems.slice(0, 20)) lines.push(`  ✗ ${problem}`);
  if (result.problems.length > 20) lines.push(`  …另有 ${result.problems.length - 20} 項`);
  lines.push(`結果：${result.ok ? '通過' : '失敗'}`);
  return lines.join('\n');
}
