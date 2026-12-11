/**
 * 動態 import 依賴表瘦身（入口瘦身 C1，顧問 §3.1538，2026-12-09）。
 *
 * Vite 會把每個 `import()` 目標的整串靜態依賴寫進呼叫端的 `__vite__mapDeps` 檔名表，
 * 其中包含入口本身的靜態 import 閉包（rolldown-runtime、hooks、i18n、firebase、Toast…）。
 * 這些檔在入口程式執行前就已載入並進了模組表，任何 `import()` 都發生在入口執行之後，
 * 列在表裡只是重複（除入口本身外，Vite 執行時也會因 HTML 已有同名 `<link>` 而跳過）。這裡把它們從 JS 依賴表濾掉。
 *
 * 只濾 JS：只動 hostType === 'js' 的依賴表，且只拿掉「副檔名 .js 且在入口靜態閉包內」的檔。
 * CSS 一律保留（無法證明 HTML 的 link 已載入，顧問 §3.1538 第 2 點）；HTML 的 modulepreload 不動。
 * 建置後由 scripts/check-preload-deps.mjs 從 dist 獨立重算入口閉包複核（接在 check:bundle）。
 *
 * 注意：凡帶依賴表的 chunk（含入口）都可能內容變、檔名雜湊不變（Vite 在算完雜湊後才寫入依賴表）。
 * /assets 是一年 immutable 快取，回訪使用者可能新舊混用；表只影響預載效能，不影響正確性（不會 404、CSS 不動）。
 * 不得單獨上線；須與會改變入口雜湊的改動同批推，推前比對本版與正式站現行入口檔名不同（§3.1538 第 1 點）。
 * 同批推只保證入口換名，其餘同名 chunk 的舊內容要等它們自己換名才會更新。
 */
import type { Plugin } from 'vite';
import { chunksOf, staticClosure, type BundleLike } from './boot-preload-html.ts';

/** 純函式：拿掉已在入口靜態閉包內的 JS 依賴；非 .js（CSS 等）一律保留，順序不變。 */
export function pruneLoadedDeps(deps: readonly string[], loaded: ReadonlySet<string>): string[] {
  return deps.filter((dep) => !(dep.endsWith('.js') && loaded.has(dep)));
}

/** 純函式：入口的靜態 import 閉包（含入口自己）。入口 chunk 必須剛好一個，否則建置失敗。 */
export function entryStaticClosure(bundle: BundleLike): Set<string> {
  const chunks = chunksOf(bundle);
  const entries = chunks.filter((c) => c.isEntry);
  if (entries.length !== 1) {
    throw new Error(`entry-closure-preload：入口 chunk 必須剛好一個，目前 ${entries.length} 個`);
  }
  const byFile = new Map(chunks.map((c) => [c.fileName, c]));
  return staticClosure([entries[0]!.fileName], byFile);
}

export function entryClosurePreload(): {
  plugin: Plugin;
  resolveDependencies: (filename: string, deps: string[], context: { hostId: string; hostType: 'html' | 'js' }) => string[];
} {
  let loaded: Set<string> | null = null;
  return {
    plugin: {
      name: 'fcb-entry-closure-preload',
      apply: 'build',
      buildStart() {
        loaded = null;
      },
      // order 'pre' 是保險：Vite 寫依賴表的 build-import-analysis 排在外掛最後，一般順序也會先跑；
      // 這裡確保一定早於依賴表寫入。拿到的 bundle 已是最終檔名。
      generateBundle: {
        order: 'pre',
        handler(_options, bundle) {
          loaded = entryStaticClosure(bundle as unknown as BundleLike);
        },
      },
    },
    resolveDependencies(_filename, deps, context) {
      if (context.hostType !== 'js') return deps;
      // 拿不到閉包代表掛鉤順序變了：直接讓建置失敗，不靜默沿用或亂濾。
      if (!loaded) throw new Error('entry-closure-preload：依賴表解析時還沒有 bundle 閉包（掛鉤順序改變？）');
      return pruneLoadedDeps(deps, loaded);
    },
  };
}
