import { render } from 'preact';
// 舊版 A 的色票變數（全域；名稱重疊者由後面的 B tokens 覆蓋），給全站共用的 A 外觀元件用
import './styles/legacy-vars.css';
import './styles/tokens.css';
import './styles/base.css';
// 舊版 A 的樣式（原檔照搬，打包時限定在 .legacy-ui 內，見 styles/legacy/README.md）
import './styles/legacy/base.css';
import './styles/legacy/layout.css';
import './styles/legacy-body-state.css';
import './styles/legacy-input-zoom.css';
import './styles/legacy-line-height.css';
import { App } from './app/App';
import { ErrorFallback } from './ui/ErrorFallback';
import { registerFeatures } from './core/feature-registry';
import { ALL_FEATURES } from './features.config';
import { initTheme } from './core/theme';
import { initLocale } from './i18n/i18n';
import { detectCreateLanding } from './core/create-landing';
import { installChunkReloadGuard } from './core/chunk-reload';
import { installFailedPreloadRecorder } from './core/failed-preloads';
import { installErrorReporter, reportClientError } from './core/error-report';
import { runLegacyMigrationOnce, wasFirstRun } from './core/legacy-migration';
import { startTally } from './core/tally';
import { getSettledViewerRole } from './features/profile/data/viewer';
import { detectAndroidApp } from './core/android-app';
import { initServiceWorker } from './core/sw-control';
import { preloadEventDetailChunks } from './app/event-detail-preload';

// 要早於開機預載與任何路由載入。
installFailedPreloadRecorder();

// 開團專用網址換成首頁：要早於開機預載、統計與路由比對。
detectCreateLanding();

// T-093：分享網址落在 /events/<id> 時先下載詳情頁與 Firestore 模組（與路由 load 同一個 chunk）。
// 首頁與 /activities 只預載 Firestore SDK，不下載詳情 chunk。
// 只下載，不初始化 Firestore、不取得連線、不繞過登入暫緩。
// 顧問 §3.255 B′：改插 <link rel="modulepreload">（網址由建置時注入），不用 import()，失敗不耗掉 chunk-reload 的機會。
preloadEventDetailChunks(location.pathname);

// 加到主畫面：Chrome 的安裝事件可能早於 App 第一次 effect（initPwaInstallListener）發出，這裡先接住（features/pwa/pwa-install.ts 讀 __fcbBip）。
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  (window as { __fcbBip?: Event }).__fcbBip = e;
});

// 越早越好：首屏的路由 chunk 載入失敗也要能接住。
installChunkReloadGuard();
installErrorReporter();
// Android App（TWA）只在第一頁帶 referrer：開機就記下（審查登入入口用，3b）。
detectAndroidApp();
runLegacyMigrationOnce();
// 使用次數統計（開關在 runtime-config.json 的 usage）：要在遷移之後，才分得出新舊裝置。
startTally({ roleOf: getSettledViewerRole, firstRun: wasFirstRun });

/** index.html 的開頁骨架只負責首屏外觀；第一次 render 前同步清掉（同一個 task 內，不會閃白）。 */
function clearBootShell(root: HTMLElement): void {
  if (root.querySelector('[data-boot-shell]')) root.textContent = '';
}

/** 開起來了：清掉 index.html 開頁失敗自動重載的次數（scripts/boot-guard.js）。chunk-reload 的時間戳不動。 */
function clearBootReloadCount(): void {
  try {
    sessionStorage.removeItem('fcb:boot-reload');
  } catch {
    // 讀寫不到 sessionStorage 時本來就沒有次數。
  }
}

function renderBootError(root: HTMLElement, err: unknown): void {
  reportClientError('boot', err);
  clearBootShell(root);
  render(<ErrorFallback fixed onRetry={() => location.reload()} />, root);
}

async function boot(): Promise<void> {
  const root = document.getElementById('app');
  if (!root) {
    console.error('[boot] #app 不存在');
    return;
  }

  if (import.meta.env.VITE_CALLABLE_MODE === 'mock') {
    try {
      await import('./dev/callable-mocks');
    } catch (err) {
      console.error('[boot] Callable mock 載入失敗', err);
    }
  }

  try {
    registerFeatures(ALL_FEATURES);
  } catch (err) {
    console.error('[boot] 功能註冊失敗', err);
    renderBootError(root, err);
    return;
  }

  try {
    initTheme();
  } catch (err) {
    // 主題失敗只影響配色，記錄後繼續啟動（依 A1：只有註冊表錯誤或 render 例外才顯示啟動錯誤）
    console.error('[boot] 主題初始化失敗', err);
  }

  try {
    await initLocale();
  } catch (err) {
    // 字典空時 t() 回傳 key 是可接受的降級；仍要掛載 App。
    console.error('[boot] 語系初始化失敗', err);
  }

  try {
    clearBootShell(root);
    render(<App />, root);
    clearBootReloadCount();
  } catch (err) {
    console.error('[boot] 首次 render 失敗', err);
    renderBootError(root, err);
  }

  // 首屏之後才處理 Service Worker（遠端開關＋註冊），不和首屏搶網路。
  initServiceWorker();
}

void boot();
document.documentElement.dataset.trial = 'nd'; // 換版試驗用
