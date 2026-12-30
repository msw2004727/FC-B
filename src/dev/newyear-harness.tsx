// 跨年風格預覽台（站長 2026-12-28）：正式 TopBar、BottomNav、首頁元件、兩顆浮球、站台顯示設定頁、LazySeasonalDeco（真的閘門）。
// 資料全是假的；「預覽工具」只在本檔，不進正式 build。網址參數：?theme= ?scene=home|admin ?panel=0 ?ny=0 ?fw=0
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { LocationProvider } from 'preact-iso';
import '../styles/legacy-vars.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/legacy/base.css';
import '../styles/legacy/layout.css';
import '../styles/legacy-body-state.css';
import '../styles/legacy-line-height.css';
import '@/ui/app-shell.css';
import '@/features/events/legacy/activity.css';
import '@/features/home/legacy/home.css';
import '@/features/home/legacy/home-glass.css';
import './newyear-harness.css';
import { setLocale, ensureFeatureLocale } from '@/i18n/i18n';
import { setTheme } from '@/core/theme';
import { registerFeatures } from '@/core/feature-registry';
import { TopBar } from '@/ui/TopBar';
import { BottomNav } from '@/ui/BottomNav';
import { ToastHost } from '@/ui/ToastHost';
import { SportIcon } from '@/ui/SportIcon';
import { LazySeasonalDeco } from '@/app/LazySeasonalDeco';
import { HomeBannerCarousel } from '@/features/home/components/legacy/HomeBannerCarousel';
import { HomeNextActivity } from '@/features/home/components/legacy/HomeNextActivity';
import type { BannerDoc } from '@/features/home/data/banners';
import { createGuestViewer } from '@/features/profile/data/viewer';
import { ContactOwnerFab } from '@/features/home/components/ContactOwnerFab';
import { PwaInstallFab } from '@/features/home/components/PwaInstallFab';
import AdminAnnouncementsPage from '@/features/admin-announcements/pages/AdminAnnouncementsPage';
import soccer from '../../public/img/Socce.png?inline';
import { snowClock } from '@/features/seasonal/xmas/xmas-snow';
import { fireworksDev, STYLES, TIERS, type FireworkStyle, type FireworkTier } from '@/features/seasonal/fx/fireworks';

const params = new URLSearchParams(location.search);
type Theme = 'light' | 'dark';
type Scene = 'home' | 'admin';
const noop = (): void => undefined;
// 單檔離線開啟時不能真的換網址；只讓分頁標示跟著變。
for (const k of ['pushState', 'replaceState'] as const) {
  const real = history[k].bind(history);
  history[k] = (...a: Parameters<History['pushState']>) => { try { real(...a); } catch { /* 離線檔 */ } };
}
// 離線檔沒有 /img：足球圖示改用內嵌圖
window.addEventListener('error', (e) => {
  const el = e.target;
  if (el instanceof HTMLImageElement && el.src.endsWith('Socce.png')) el.src = soccer;
}, true);
window.fetch = (async () => { throw new Error('preview: offline'); }) as typeof fetch;
(window as unknown as { __NY: typeof fireworksDev }).__NY = fireworksDev;
(window as unknown as { __SNOW: typeof snowClock }).__SNOW = snowClock;
if (params.get('auto') === '0') fireworksDev.auto = false;

const BANNERS: BannerDoc[] = [{ id: 'b1', _docId: 'b1', status: 'active' }];
const SPORTS = [['football', '足球', 18], ['badminton', '羽球', 12], ['basketball', '籃球', 7], ['pickleball', '匹克球', 5]] as const;
const LIST = [['週三夜踢', '12/30（三）20:00・西屯足球場', 'football'], ['跨年羽球團', '12/31（四）19:00・大安運動中心', 'badminton'], ['元旦晨跑', '01/01（五）06:30・大佳河濱', 'running'], ['新年籃球鬥牛', '01/02（六）15:00・中正運動中心', 'basketball'], ['匹克球揪團', '01/03（日）10:00・西屯運動中心', 'pickleball'], ['桌球交流', '01/05（二）19:30・信義運動中心', 'table_tennis']] as const;

function Home(): preact.JSX.Element {
  return (
    <div class="legacy-ui home-root">
      <section class="page active" id="page-home">
        <HomeBannerCarousel banners={BANNERS} onOpenNearbyMap={noop} onOpenSearchModal={noop} onOpenCreateEvent={noop} canCreate={false} />
        <HomeNextActivity viewer={createGuestViewer()} onViewAll={noop} onFindActivity={noop} onCreateEvent={noop} onOpenDetail={noop} onAddToCalendar={noop} />
        <section class="home-dashboard-section">
          <div class="home-dashboard-title-row"><h3>運動快速入口</h3></div>
          <div class="home-sport-entry" id="home-sport-entry">
            {SPORTS.map(([key, label, n]) => (
              <button key={key} class="home-sport-chip" type="button">
                <span class={`home-sport-chip-mark home-sport-chip-mark-${key}`} aria-hidden="true"><SportIcon sportKey={key} /></span>
                <span class="home-sport-chip-text"><span class="home-sport-chip-label">{label}</span><span class="home-sport-chip-count">{`${n} 活動`}</span></span>
              </button>
            ))}
          </div>
        </section>
        {LIST.map(([title, sub, key]) => (
          <div class="nyh-card" key={title}>
            <span class="nyh-thumb"><SportIcon sportKey={key} /></span>
            <span class="nyh-text"><b>{title}</b><span>{sub}</span></span>
          </div>
        ))}
      </section>
      <ContactOwnerFab onClick={noop} />
      <PwaInstallFab />
    </div>
  );
}

const STYLE_NAME: Record<FireworkStyle, string> = { peony: '牡丹', willow: '柳樹', ring: '環形', palm: '棕櫚', glitter: '閃爍', multi: '千輪' };
const TIER_NAME: Record<FireworkTier, string> = { low: '低', mid: '中', high: '高' };

function Seg<T extends string>({ items, value, onPick, label }: { items: readonly (readonly [T, string])[]; value: T; onPick: (v: T) => void; label: string }): preact.JSX.Element {
  return (
    <div class="nyh-seg" role="group" aria-label={label}>
      {items.map(([v, name]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onPick(v)}>{name}</button>)}
    </div>
  );
}

function Panel({ theme, setT, scene, setScene }: { theme: Theme; setT: (t: Theme) => void; scene: Scene; setScene: (s: Scene) => void }): preact.JSX.Element {
  const [open, setOpen] = useState(true);
  const [tier, setTier] = useState<FireworkTier | 'any'>('any');
  const [can, setCan] = useState(false);
  useEffect(() => {
    const id = setInterval(() => setCan(!!fireworksDev.fire), 250);
    return () => clearInterval(id);
  }, []);
  const go = (style?: FireworkStyle): void => fireworksDev.fire?.({ ...(style ? { style } : {}), ...(tier === 'any' ? {} : { tier }) });
  return (
    <aside class="nyh-panel" aria-label="預覽工具">
      <button type="button" class="nyh-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <b>預覽工具・正式站沒有</b><span>{open ? '收起' : '展開'}</span>
      </button>
      {open ? (
        <>
          <div class="nyh-row">
            <Seg label="頁面" items={[['home', '首頁'], ['admin', '站台顯示']] as const} value={scene} onPick={setScene} />
            <Seg label="深淺色" items={[['light', '淺色'], ['dark', '深色']] as const} value={theme} onPick={setT} />
          </div>
          <div class="nyh-row">
            <Seg label="高度" items={[['any', '隨機'], ...TIERS.map((v) => [v, TIER_NAME[v]] as const)] as const} value={tier} onPick={setTier} />
            <button type="button" class="nyh-go" disabled={!can} onClick={() => go()}>立即發射</button>
          </div>
          <div class="nyh-row nyh-styles">
            {STYLES.map((s) => <button key={s} type="button" disabled={!can} onClick={() => go(s)}>{STYLE_NAME[s]}</button>)}
          </div>
        </>
      ) : null}
    </aside>
  );
}

function App(): preact.JSX.Element {
  const [theme, setT] = useState<Theme>(params.get('theme') === 'dark' ? 'dark' : 'light');
  const [scene, setScene] = useState<Scene>(params.get('scene') === 'admin' ? 'admin' : 'home');
  useEffect(() => {
    setTheme(theme);
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);
  const panel = params.get('panel') !== '0';
  return (
    <LocationProvider>
      <div class={`app-shell ui-app-shell${panel ? ' nyh-has-panel' : ''}`}>
        <TopBar onMenuClick={noop} drawerOpen={false} onLogin={noop} user={null} />
        {panel ? <Panel theme={theme} setT={setT} scene={scene} setScene={(s) => { setScene(s); scrollTo(0, 0); }} /> : null}
        <main class="app-main">{scene === 'admin' ? <AdminAnnouncementsPage /> : <Home />}</main>
        <BottomNav user={null} onLogin={noop} />
        <LazySeasonalDeco />
      </div>
      <ToastHost label="通知" />
    </LocationProvider>
  );
}

async function main(): Promise<void> {
  await setLocale('zh-TW');
  await ensureFeatureLocale('admin-announcements');
  const stub = { load: async () => ({ default: () => null }), titleKey: 'home.title' };
  registerFeatures([{ id: 'home', status: 'enabled', routes: ['/', '/tournaments', '/teams', '/activities', '/profile', '/profile/qr'].map((path) => ({ path, ...stub })) }]);
  render(<App />, document.getElementById('app')!);
  await new Promise((r) => setTimeout(r, 400));
  document.querySelectorAll('img').forEach((i) => i.classList.add('img-loaded'));
  (window as unknown as { __READY: boolean }).__READY = true;
}
main().catch((e) => { (window as unknown as { __ERR: string }).__ERR = String(e?.stack || e); });
