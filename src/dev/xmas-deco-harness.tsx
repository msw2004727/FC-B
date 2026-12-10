// 聖誕上下邊條＋站台顯示設定頁截圖台（站長 12-09 定案的施工驗收）：正式 TopBar、BottomNav、LazySeasonalDeco（走真的閘門與延後載入）、
// AdminAnnouncementsPage。連線與檢視者由 vite.xmas-deco.config.ts 換成假資料，不連 Firestore。
// ?theme=light|dark ?on=1（聖誕開）?cf=0（右下光球關）?scene=home|admin ?fab=1（掛首頁右下光球閘門）
import { render } from 'preact';
import { LocationProvider } from 'preact-iso';
import '../styles/legacy-vars.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/legacy/base.css';
import '../styles/legacy/layout.css';
import '../styles/legacy-body-state.css';
import '../styles/legacy-line-height.css';
import '@/ui/app-shell.css';
import '@/features/home/legacy/home.css';
import { setLocale } from '@/i18n/i18n';
import { setTheme } from '@/core/theme';
import { registerFeatures } from '@/core/feature-registry';
import { ALL_FEATURES } from '@/features.config';
import type { Locale } from '@/i18n/locales';
import { TopBar } from '@/ui/TopBar';
import { BottomNav } from '@/ui/BottomNav';
import { ToastHost } from '@/ui/ToastHost';
import { LazySeasonalDeco } from '@/app/LazySeasonalDeco';
import { ContactOwnerGate } from '@/features/home/components/ContactOwnerGate';
import AdminAnnouncementsPage from '@/features/admin-announcements/pages/AdminAnnouncementsPage';
import { ensureFeatureLocale } from '@/i18n/i18n';
import { snowClock } from '@/features/seasonal/xmas/xmas-snow';

const params = new URLSearchParams(location.search);
// 降雪截圖用（12-10）：?snowk=倍率 ?snowt=開場先快轉秒數；腳本也可直接改 window.__XD_SNOW
snowClock.k = Number(params.get('snowk') || 1);
snowClock.jump = Number(params.get('snowt') || 0) * 1000;
(window as unknown as { __XD_SNOW: typeof snowClock }).__XD_SNOW = snowClock;
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
const lang = (params.get('lang') || 'zh-TW') as Locale;
const scene = params.get('scene') || 'home';
setTheme(theme);
document.documentElement.setAttribute('data-theme', theme);
try {
  sessionStorage.clear();
} catch {
  /* ignore */
}
const noop = (): void => undefined;

function Card({ title, sub }: { title: string; sub: string }): preact.JSX.Element {
  return (
    <div style="display:flex;gap:.7rem;align-items:center;padding:.7rem;margin:0 0 .6rem;background:var(--bg-card);border:1px solid var(--border);border-radius:12px">
      <div style="width:56px;height:56px;border-radius:10px;background:var(--bg-elevated, var(--border));flex:none" />
      <div style="min-width:0">
        <div style="font-weight:700;font-size:.92rem;color:var(--text-primary)">{title}</div>
        <div style="font-size:.78rem;color:var(--text-muted);margin-top:.2rem">{sub}</div>
      </div>
    </div>
  );
}

function Home(): preact.JSX.Element {
  return (
    <div class="legacy-ui home-root">
      <section class="page active" id="page-home">
        <div style="height:150px;border-radius:14px;margin-bottom:.9rem;background:linear-gradient(135deg,var(--primary),var(--accent));opacity:.85" />
        <Card title="週三晚上羽球團" sub="12/10（三）19:00・大安運動中心" />
        <Card title="週末足球友誼賽" sub="12/13（六）09:00・百齡河濱" />
        <Card title="新手籃球練習" sub="12/14（日）14:00・中正運動中心" />
        <Card title="平日桌球交流" sub="12/16（二）20:00・信義運動中心" />
        <Card title="慢跑同好會" sub="12/17（三）06:30・大佳河濱" />
        <Card title="匹克球揪團" sub="12/19（五）19:30・西屯運動中心" />
      </section>
    </div>
  );
}

function App(): preact.JSX.Element {
  return (
    <LocationProvider>
      <div class="app-shell ui-app-shell">
        <TopBar onMenuClick={noop} drawerOpen={false} onLogin={noop} user={null} />
        <main class="app-main">{scene === 'admin' ? <AdminAnnouncementsPage /> : <Home />}</main>
        <BottomNav user={null} onLogin={noop} />
        {scene === 'home' && params.get('fab') === '1' ? (
          <ContactOwnerGate signedIn={false} />
        ) : null}
        <LazySeasonalDeco />
      </div>
      <ToastHost label="通知" />
    </LocationProvider>
  );
}

async function main(): Promise<void> {
  await setLocale(lang);
  await ensureFeatureLocale('admin-announcements');
  registerFeatures(ALL_FEATURES);
  render(<App />, document.getElementById('app')!);
  await new Promise((r) => setTimeout(r, 300));
  document.querySelectorAll('img').forEach((i) => i.classList.add('img-loaded'));
  (window as unknown as { __XD_READY: boolean }).__XD_READY = true;
}
main().catch((e) => {
  (window as unknown as { __XD_ERROR: string }).__XD_ERROR = String(e);
});
