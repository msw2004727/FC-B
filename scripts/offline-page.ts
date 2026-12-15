/**
 * 斷網／伺服器錯誤全頁 offline.html（Android 上架斷網畫面，站長 §3.1810 看過預覽同意）。
 *
 * - 建置時把 scripts/offline-page.html 樣板的 `__OFFLINE_I18N__` 換成 src/features/offline/locales-lazy/*.json 的文字，
 *   輸出 dist/offline.html。頁面自帶 CSS 與文字，不引用任何打包檔，不進入口、不被 index.html 引用。
 * - SW 把它放進預存殼（scripts/sw-shell.ts SHELL_FIXED_URLS），導覽斷網或伺服器 5xx 時回這頁（vite.config.ts precacheFallback）。
 * - 語系：zh-CN 不放進頁面（M-012 站長拿掉简体中文選項，App 一律改用 zh-TW）；字典仍照 check-i18n 七語系一致。
 */
import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

/** 頁面內放的語系；第一個是找不到偏好時的預設。 */
export const OFFLINE_PAGE_LOCALES = ['zh-TW', 'en', 'ja', 'ko', 'th', 'vi'] as const;
const KEYS = ['offline', 'server', 'retry'] as const;

export type OfflineDict = Record<(typeof KEYS)[number], string>;

/** 純函式：把字典塞進樣板。缺語系、缺 key、空字串或樣板沒有佔位字就丟錯（建置失敗，不靜默產出空白頁）。 */
export function renderOfflinePage(template: string, dicts: Record<string, Partial<OfflineDict>>): string {
  const marker = '__OFFLINE_I18N__';
  if (template.split(marker).length !== 2) throw new Error('offline-page：樣板必須剛好有一個 __OFFLINE_I18N__');
  const out: Record<string, OfflineDict> = {};
  for (const locale of OFFLINE_PAGE_LOCALES) {
    const d = dicts[locale];
    if (!d) throw new Error(`offline-page：缺語系 ${locale}`);
    const picked = {} as OfflineDict;
    for (const k of KEYS) {
      const v = d[k];
      if (typeof v !== 'string' || !v.trim()) throw new Error(`offline-page：${locale}.${k} 必須是非空字串`);
      picked[k] = v;
    }
    out[locale] = picked;
  }
  // 放進 <script>：`<` 轉成 <，字典內容不可能提早結束 script。
  return template.replace(marker, JSON.stringify(out).replace(/</g, '\\u003c'));
}

export function offlinePage(): Plugin {
  return {
    name: 'fcb-offline-page',
    apply: 'build',
    generateBundle() {
      const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
      const dicts: Record<string, Partial<OfflineDict>> = {};
      for (const locale of OFFLINE_PAGE_LOCALES) {
        dicts[locale] = JSON.parse(read(`../src/features/offline/locales-lazy/${locale}.json`)) as Partial<OfflineDict>;
      }
      this.emitFile({ type: 'asset', fileName: 'offline.html', source: renderOfflinePage(read('./offline-page.html'), dicts) });
    },
  };
}
