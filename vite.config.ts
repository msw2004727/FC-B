import { defineConfig } from 'vitest/config';
import preact from '@preact/preset-vite';
import { fileURLToPath, URL } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import type { Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
// @ts-expect-error 純 JS 建置工具，無型別宣告
import { legacyCssScope } from './scripts/legacy-css-scope.mjs';
// 帶副檔名：Vite 日後預設的原生 config loader 不接受省略副檔名的相對 import（tsconfig 的 allowImportingTsExtensions 允許）。
import { earlyBannersHtml } from './scripts/early-banners-html.ts';
import { earlyEventHtml } from './scripts/early-event-html.ts';
import { bootPreloadHtml } from './scripts/boot-preload-html.ts';
import { entryClosurePreload } from './scripts/entry-closure-preload.ts';
import {
  ASSET_CACHE_MAX_AGE_SECONDS,
  ASSET_CACHE_MAX_ENTRIES,
  ASSET_CACHE_NAME,
  assetTypeGuard,
  isHashedAsset,
  navOfflineGuard,
  swShellPrecache,
} from './scripts/sw-shell.ts';
import { offlinePage } from './scripts/offline-page.ts';
import { bootGuardHtml } from './scripts/boot-guard-html.ts';
import { pageTally } from './scripts/page-tally-html.ts';
// @ts-expect-error 純 JS 建置工具，無型別宣告
import { appBuildMeta } from './scripts/build-meta.mjs';
// @ts-expect-error 純 JS 建置工具，無型別宣告
import { assertRuntimeConfigShape } from './scripts/force-update.mjs';
import { FIREBASE_CONFIG } from './src/data/firebase-config.ts';
import { NOINDEX_HEADER_PATHS, routeMetaFor } from './src/core/route-meta.ts';
import { isDeferredLocaleFeature } from './src/i18n/deferred-locales.ts';

/**
 * Cloudflare Pages `_headers`。
 * - 一律：雜湊命名的 assets 長快取；runtime-config.json 與 version.json 不得快取（改了要立即生效）；
 *   sw.js 每次向伺服器確認（瀏覽器檢查 SW 更新用）。
 *   已知私人路徑另加 X-Robots-Tag: noindex（NOINDEX_HEADER_PATHS；內測與正式都輸出）。
 * - 內測期另加：全站不收錄；HTML 每次向伺服器確認新版（no-cache，未變更回 304）。
 * 2026-10-20 HTML 由 no-store 改 no-cache：一樣不會用到舊版 HTML，但可走 304 與瀏覽器「上一頁」快取（no-store 會讓 bfcache 失效）。
 */
// 內嵌的來源（賽事直播、外部活動影片、Firebase 登入、LINE 套件、地圖）加上橫幅核准清單；別的網站不可內嵌本站。
// 只設 frame-src 與 frame-ancestors，不設 default-src，腳本、圖片與連線不受影響。
const FRAME_SOURCES = [
  "'self'",
  'https://www.youtube.com',
  'https://www.youtube-nocookie.com',
  'https://s.xbotgo.com',
  'https://cloud.xbotgo.net',
  'https://fc-football-6c8dc.firebaseapp.com',
  'https://liff-subwindow.line.me',
  'https://*.google.com',
];
const runtimeConfig = JSON.parse(readFileSync(new URL('./public/runtime-config.json', import.meta.url), 'utf8')) as { inAppHosts?: string[] };
assertRuntimeConfigShape(runtimeConfig);
const FRAME_POLICY = `frame-ancestors 'self'; frame-src ${[...FRAME_SOURCES, ...(runtimeConfig.inAppHosts ?? []).map((host) => `https://${host}`)].join(' ')}`;

const COMMON_HEADERS = [
  '/assets/*',
  '  ! Cache-Control',
  '  Cache-Control: public, max-age=31536000, immutable',
  '/runtime-config.json',
  '  ! Cache-Control',
  '  Cache-Control: no-store',
  '/version.json',
  '  ! Cache-Control',
  '  Cache-Control: no-store',
  '/sw.js',
  '  ! Cache-Control',
  '  Cache-Control: no-cache',
  // SW 匯入的腳本（workbox importScripts）：註冊用預設 updateViaCache 'imports'，更新檢查可能走 HTTP 快取，
  // 所以和 /sw.js 一樣每次向伺服器確認（R-UPD-031；網頁推播 W4，順帶補上 sw-legacy-compat.js 原本的缺口）。
  ...['/sw-legacy-compat.js', '/sw-push.js'].flatMap((path) => [
    path,
    '  ! Cache-Control',
    '  Cache-Control: no-cache',
  ]),
  // 換站搬入的內容頁照 A `_headers`：快取一天（換站計畫書 B-01，Opus 終審 P2）。
  // /assets/og/* 是非雜湊檔名的 OG 圖，放在 /assets/* 之後蓋掉一年 immutable，換圖不必 purge（顧問 11-07）。
  ...['/seo/*', '/blog/*', '/privacy', '/privacy.html', '/terms', '/terms.html', '/assets/og/*'].flatMap((path) => [
    path,
    '  ! Cache-Control',
    '  Cache-Control: public, max-age=86400',
  ]),
  // iPhone App 補充說明（現行版與第 1 版存檔）：內容更新要立即看得到，每次向伺服器確認，不照上面的政策頁快取一天。
  ...['/ios-app-notice', '/ios-app-notice.html', '/ios-app-notice-1', '/ios-app-notice-1.html', '/ios-app-notice-2', '/ios-app-notice-2.html'].flatMap((path) => [
    path,
    '  ! Cache-Control',
    '  Cache-Control: no-cache',
  ]),
  // App Store 支援網址（/support）：聯絡方式改了要立即看得到，每次向伺服器確認。
  ...['/support', '/support.html'].flatMap((path) => [
    path,
    '  ! Cache-Control',
    '  Cache-Control: no-cache',
  ]),
  // /img/*、/fonts/* 引用的是固定檔名（同名覆蓋即換圖），不設一年 immutable。
  // 短快取一天 + stale-while-revalidate；`! Cache-Control` 蓋過內測 /* 的 no-cache（SPEED-1-7）。
  ...['/img/*', '/fonts/*'].flatMap((path) => [
    path,
    '  ! Cache-Control',
    '  Cache-Control: public, max-age=86400, stale-while-revalidate=86400',
  ]),
  // 預設活動封面：網址固定且被大量活動資料引用，原本走 Pages 預設 max-age=0 每次回訪都要回伺服器驗證。
  // 給 7 天；不用 immutable（網址不帶雜湊，換圖要等快取過期）。只列這一條路徑；路徑寫法用 %20
  // （wrangler pages dev 實測編碼寫法生效；_routes.json 只讓分享路徑進 _worker.js，靜態檔照常套 _headers）。
  '/LOGO/Nocoverimage%20set.png',
  '  ! Cache-Control',
  '  Cache-Control: public, max-age=604800',
  // 12-30 起新建活動的預設封面，同樣 7 天。
  '/LOGO/event-default-cover.jpg',
  '  ! Cache-Control',
  '  Cache-Control: public, max-age=604800',
  ...NOINDEX_HEADER_PATHS.flatMap((path) => [
    path,
    '  X-Robots-Tag: noindex',
  ]),
];
const INTERNAL_TEST_HEADERS = [
  '/*',
  '  X-Robots-Tag: noindex, nofollow',
  '  Cache-Control: no-cache',
];

/**
 * 內測期間的搜尋引擎隔離：建置變數 VITE_PUBLIC_LAUNCH 不是 '1' 時（預設），
 * 注入 noindex meta，並輸出 robots.txt（全站 Disallow）與 `_headers`。
 * 正式上線時設 VITE_PUBLIC_LAUNCH=1 即不產生。版號與建置編號由 appBuildMeta 寫進 HTML，不 define 進 JS。
 * 內測模式其他防護見 src/data/internal-test.ts。
 */
function internalTestNoIndex(): Plugin {
  let enabled = true;
  let isBuild = false;
  return {
    name: 'fcb-internal-test-noindex',
    configResolved(config) {
      isBuild = config.command === 'build';
      enabled = config.env.VITE_PUBLIC_LAUNCH !== '1';
      // 公開上線前硬性檢查：沒接上每頁 canonical 就讓建置失敗（不是警告）。
      if (config.env.VITE_PUBLIC_LAUNCH === '1' && isBuild) {
        const appSrc = readFileSync(new URL('./src/app/App.tsx', import.meta.url), 'utf8');
        const routeMetaPath = fileURLToPath(new URL('./src/core/route-meta.ts', import.meta.url));
        if (!appSrc.includes('applyRouteMeta(') || !existsSync(routeMetaPath)) {
          throw new Error('S2 未完成，不可公開建置');
        }
        // 比對實際 selector 並實測白名單，避免只在註解留下字串就通過（Opus 審查 P3）。
        const s3Ready =
          readFileSync(routeMetaPath, 'utf8').includes('meta[name="robots"][data-route-robots]') &&
          routeMetaFor('/admin/users').indexable === false &&
          routeMetaFor('/').indexable === true;
        if (!s3Ready) {
          throw new Error('S3 未完成，不可公開建置');
        }
      }
    },
    transformIndexHtml(html) {
      if (!isBuild || !enabled) return html;
      const meta = '<meta name="robots" content="noindex, nofollow" />';
      // 先放在 </title> 後；index.html 改版沒有 title 時退回 </head> 前，不靜默失效。
      return html.includes('</title>')
        ? html.replace('</title>', `</title>\n    ${meta}`)
        : html.replace('</head>', `  ${meta}\n  </head>`);
    },
    generateBundle() {
      if (!isBuild) return;
      // 內測規則放前面：Pages 依序套用，後面的 `! Cache-Control` 才能覆蓋 /* 的 no-cache。
      const lines = [...(enabled ? INTERNAL_TEST_HEADERS : ['/*']), `  Content-Security-Policy: ${FRAME_POLICY}`, ...COMMON_HEADERS];
      this.emitFile({ type: 'asset', fileName: '_headers', source: `${lines.join('\n')}\n` });
      // 正式上線輸出舊站同款 robots（scripts/robots-public.txt，換站計畫書 I-02）；內測維持全站 Disallow。
      // robots 不放 public/：避免與內測版同名衝突。
      this.emitFile({
        type: 'asset',
        fileName: 'robots.txt',
        source: enabled
          ? 'User-agent: *\nDisallow: /\n'
          : readFileSync(new URL('./scripts/robots-public.txt', import.meta.url), 'utf8'),
      });
    },
  };
}

/**
 * Service Worker（vite-plugin-pwa 1.3.0 generateSW，2026-10-20 Fable 定案）：
 * - precache 只含「殼」（index.html＋它靜態引用的入口、modulepreload、樣式表＋頂欄 logo＋manifest.json），
 *   清單與理由見 scripts/sw-shell.ts。取代：原本 globPatterns 全部打包產物都預存（顧問 §3.567 選 (b)）。
 * - 其他分塊（/assets/ 帶雜湊的 .js／.css）第一次用到才存進執行期快取 fcb-assets（cache-first，只收 200 且型別對）。
 *   /assets/* 不存在時 Pages 回真 404（assets/404.html），404 不存、照原樣交給頁面，由 chunk-reload.ts 重載一次。
 * - 導覽請求 network-first：線上一律拿伺服器的 index.html（與現行 chunk 對應），3 秒逾時才退回快取；
 *   斷網或伺服器 5xx 回預存的 offline.html（scripts/offline-page.ts，§3.1810）。
 *   不用 stale-while-revalidate／cache-first：舊 shell 引用的舊 chunk 在新部署後已不存在會白屏（R-REL-013 同理）。
 * - Firestore、Functions、Storage 等其他請求一律不攔（沒有對應路由就不經 SW）。
 * - 註冊由 src/core/sw-control.ts 先讀 /runtime-config.json（遠端開關）再決定，所以 injectRegister 關閉。
 */
const swShell = swShellPrecache();
// 入口瘦身 C1（§3.1538）：動態 import 依賴表濾掉入口靜態閉包已載入的 JS；說明見 scripts/entry-closure-preload.ts。
const entryPreload = entryClosurePreload();
const pwa = VitePWA({
  strategies: 'generateSW',
  registerType: 'autoUpdate',
  injectRegister: false,
  // 加到主畫面（PWA）設定：內容逐項照 A manifest.json（2026-10-20 站長要求新版沿用舊版 PWA）；
  // 檔名照 A 用 manifest.json，<link rel="manifest"> 由外掛注入 index.html。
  manifestFilename: 'manifest.json',
  // manifest 圖示（PNG 共約 188 KB）不預存：只有加到主畫面時瀏覽器會抓，不屬開機需要的殼。
  includeManifestIcons: false,
  manifest: {
    name: 'ToosterX',
    short_name: 'ToosterX',
    description: '台灣運動揪團報名平台',
    lang: 'zh-TW',
    start_url: './',
    scope: './',
    display: 'standalone',
    background_color: '#0f172a',
    theme_color: '#0d9488',
    icons: [
      { src: 'assets/icons/icon-192x192.png', sizes: '192x192', type: 'image/png' },
      { src: 'assets/icons/icon-512x512.png', sizes: '512x512', type: 'image/png' },
      { src: 'assets/icons/icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  },
  workbox: {
    globPatterns: ['**/*.{js,css,html,webp,svg}'],
    // 候選清單仍照 globPatterns／globIgnores 產生（算 revision），再只留殼（scripts/sw-shell.ts）。
    manifestTransforms: [swShell.manifestTransform],
    // manual.html（舊站手冊原文照搬）不進 precache：手冊改版要立即生效，HTML 不走快取優先（R-REL-013 精神）。
    // _worker.js 是 Cloudflare Pages 進階模式的邊緣程式、不對外提供，預存抓它會 404 讓 SW 安裝失敗。
    // assets/404.html 只給 Pages 讓 /assets/* 不存在的檔回真 404（顧問 §1.28），不進預存。
    globIgnores: ['**/runtime-config.json', '**/version.json', 'sw.js', 'sw-legacy-compat.js', 'sw-push.js', 'workbox-*.js', 'manual.html', '_worker.js', 'assets/404.html',
      // 換站搬入的舊站公開頁與資產（換站計畫書 B-01／B-02）：不屬 app shell，不進預存。
      'blog/**', 'seo/**', 'roles/**', 'inventory/**', 'privacy.html', 'terms.html', 'LOGO/**', 'img/seo/**',
      // 刪除帳號公開說明頁（3a，靜態、零 JS）：不屬 app shell。
      'account-deletion.html',
      // 支援與聯絡頁（App Store 支援網址，靜態）：不屬 app shell。
      'support.html',
      // 課程旗標關閉時沒有任何 JS／HTML 引用的孤兒 chunk（N3）。K3 打開且建置確認已被動態 import 引用後要拿掉，否則 SW 不會預存。
      '**/CourseTab-*.js', '**/course-pages-*.js', '**/course-actions-*.js', '**/course-actions-*.css'],
    navigateFallback: null,
    // 預存路由預設會把「/」對應到預存的 index.html，首頁導覽因此搶在下面的 network-first 之前拿到舊版
    // （部署後第一次開會先閃出上一版畫面，2026-10-21 站長回報內測頁殘影）。設為空字串關掉這個對應，
    // 讓「/」也走 network-first；index.html 仍留在預存裡給離線退回用。
    directoryIndex: '',
    // 換站相容：舊站 A 的頁面會問 SW 版本（SPORTHUB_GET_VERSION），沒回覆就卡在「更新尚未完成」。
    // 網頁推播接收（W4）：push 顯示通知、notificationclick 開站內頁；放第二個，壞掉時不影響前一支已掛上的監聽。
    importScripts: ['sw-legacy-compat.js', 'sw-push.js'],
    skipWaiting: true,
    clientsClaim: true,
    cleanupOutdatedCaches: true,
    runtimeCaching: [
      {
        // 線上永遠用伺服器回應；3 秒沒回應時先用該網址上次的 HTML（最多保留 1 天），舊 HTML 若引用已刪除的 chunk，
        // 由 chunk-reload.ts 重載一次接手。斷網或伺服器 5xx 一律回預存的 offline.html（navOfflineGuard，§3.1810 Q1 選①）。
        // 取代：原本斷網也先用上次的 HTML，再沒有才退回預存的 index.html；5xx 原樣顯示平台錯誤頁。
        urlPattern: ({ request }) => request.mode === 'navigate',
        handler: 'NetworkFirst',
        options: {
          cacheName: 'fcb-pages',
          networkTimeoutSeconds: 3,
          expiration: { maxEntries: 30, maxAgeSeconds: 24 * 60 * 60 },
          cacheableResponse: { statuses: [200] },
          plugins: [navOfflineGuard],
          precacheFallback: { fallbackURL: 'offline.html' },
        },
      },
      {
        // 殼以外的分塊：檔名帶雜湊、內容不會變，cache-first。導覽規則在前，這條不影響導覽。
        // 只存 200 而且 content-type 對的回應；上限 300 筆、30 天，超過照最久沒用的先刪。
        urlPattern: isHashedAsset,
        handler: 'CacheFirst',
        options: {
          cacheName: ASSET_CACHE_NAME,
          expiration: { maxEntries: ASSET_CACHE_MAX_ENTRIES, maxAgeSeconds: ASSET_CACHE_MAX_AGE_SECONDS, purgeOnQuotaError: true },
          cacheableResponse: { statuses: [200] },
          plugins: [assetTypeGuard],
        },
      },
    ],
  },
});

export default defineConfig({
  // T-042d／T-093：index.html 冷啟動提早 REST。橫幅與活動文件各一段 script、各自外掛；emulator 建置整段移除。
  plugins: [preact(), bootGuardHtml(), earlyBannersHtml({ projectId: FIREBASE_CONFIG.projectId }), earlyEventHtml({ projectId: FIREBASE_CONFIG.projectId }), appBuildMeta(), internalTestNoIndex(), bootPreloadHtml(), entryPreload.plugin, offlinePage(), pageTally(), swShell.plugin, pwa],
  css: {
    // 舊版 A 的 CSS 原檔照搬，打包時限定到 .legacy-ui（見 scripts/legacy-css-scope.mjs）
    postcss: { plugins: [legacyCssScope()] },
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    // LINE 內建瀏覽器相容目標
    target: ['es2020', 'chrome87', 'safari14'],
    cssCodeSplit: true,
    modulePreload: { resolveDependencies: entryPreload.resolveDependencies },
    sourcemap: false,
    rollupOptions: {
      output: {
        // 同一語系的核心、各功能與舊版 A 字典合併成一個 chunk，切換語系只需一次請求。
        // 預設語系 zh-TW 不分出去：i18n.ts 以 eager 方式直接打包進主程式（首屏不等字典）。
        manualChunks(id: string) {
          const m = id.match(/[\\/](?:messages|locales|legacy)[\\/](zh-CN|en|ja|vi|th|ko)\.json$/);
          if (m) return `i18n-${m[1]}`;
          // 失敗程式檔的記錄與等待恢復、開團進站網址（三檔都不 import 別的模組）：獨立成預載檔，不佔入口單檔預算（仍算在首頁合計內）。
          if (/[\\/]src[\\/]core[\\/](?:asset-recovery|failed-preloads|create-landing)\.ts$/.test(id)) return 'asset-recovery';
          // 首頁瘦身 A-1：延後的 zh-TW 功能字典（src/i18n/deferred-locales.ts）每包一個 chunk，命名 i18n-zh-TW-<功能>，
          // 進該路由才下載；scripts/check-bundle-budget.mjs 擋它們出現在首頁 HTML。
          const d = id.match(/[\\/]features[\\/]([a-z-]+)[\\/]locales[\\/]zh-TW\.json$/);
          return d?.[1] && isDeferredLocaleFeature(d[1]) ? `i18n-zh-TW-${d[1]}` : undefined;
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.mjs'],
    // 整包平行跑時，第一次動態載入大模組（登入、Firestore）會拖過預設 5 秒而偶發逾時；
    // 單獨跑都在 1 秒內。統一放寬到 15 秒，取代逐個測試加 timeout。
    testTimeout: 15_000,
    // findBy*／waitFor 的等待統一放寬（見 src/test-setup.ts）。
    setupFiles: ['./src/test-setup.ts'],
  },
});
