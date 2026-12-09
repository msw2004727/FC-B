// 站內搜尋截圖台（站長 12-09 同意的預覽）：正式元件 TopBar、HomeBannerCarousel、HomeNextActivity、BottomNav＋首頁樣式，
// 加上正式的 HomeSearchEntry／HomeSearchPage。索引讀取的 fetch 換成下方假資料（REST 文件形狀），不連 Firestore、不呼叫 Functions；
// 截圖腳本另擋所有非本機請求。?theme=light|dark ?lang=zh-TW|en|ja|ko|th|vi；搜尋頁的開啟與輸入由截圖腳本操作。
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
import '@/features/events/legacy/activity.css';
import '@/features/home/legacy/home.css';
import '@/features/home/legacy/home-glass.css';
import '@/ui/busy-spinner.css';
import { setLocale } from '@/i18n/i18n';
import { setTheme } from '@/core/theme';
import { TopBar } from '@/ui/TopBar';
import { BottomNav } from '@/ui/BottomNav';
import { SportIcon } from '@/ui/SportIcon';
import { HomeBannerCarousel } from '@/features/home/components/legacy/HomeBannerCarousel';
import type { BannerDoc } from '@/features/home/data/banners';
import { HomeNextActivity } from '@/features/home/components/legacy/HomeNextActivity';
import { createGuestViewer } from '@/features/profile/data/viewer';
import { HomeSearchEntry } from '@/features/home-search/HomeSearchEntry';
import type { Locale } from '@/i18n/locales';
import type { SearchDoc } from '@/features/home-search/match';

const params = new URLSearchParams(location.search);
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
const lang = (params.get('lang') || 'zh-TW') as Locale;
setTheme(theme);
document.documentElement.setAttribute('data-theme', theme);

/** 假索引（今天 2026-12-09）。 */
const DOCS: SearchDoc[] = [
  { k: 'event', id: 'e1', n: '週三夜踢｜五人制足球', p: '西屯足球場', d: '2026-12-10', s: 'open', sp: 'football', t: ['足球', 'PLAY'] },
  { k: 'event', id: 'e2', n: '新手團｜西屯羽球入門', p: '西屯運動中心', d: '2026-12-13', s: 'open', sp: 'badminton', t: ['羽球', '新手團'] },
  { k: 'event', id: 'e3', n: '週末籃球鬥牛', p: '西屯運動中心', d: '2026-12-14', s: 'full', sp: 'basketball', t: ['籃球'] },
  { k: 'event', id: 'e4', n: '西屯早晨慢跑', p: '秋紅谷公園', d: '2026-12-11', s: 'open', sp: 'running', t: ['跑步'] },
  { k: 'event', id: 'e5', n: '桌球夜間交流', p: '西屯運動中心', d: '2026-12-18', s: 'open', sp: 'table_tennis', t: ['桌球'] },
  { k: 'event', id: 'e6', n: '匹克球揪團', p: '西屯運動中心', d: '2026-12-19', s: 'soon', sp: 'pickleball', t: ['匹克球'] },
  { k: 'event', id: 'e7', n: '排球練習場', p: '西屯國小', d: '2026-12-20', s: 'open', sp: 'volleyball', t: ['排球'] },
  { k: 'event', id: 'e8', n: '夜間足球練習', p: '西屯足球場', d: '2026-12-03', s: 'ended', sp: 'football', t: ['足球'] },
  { k: 'event', id: 'e9', n: '羽球雙打交流', p: '西屯運動中心', d: '2026-11-29', s: 'ended', sp: 'badminton', t: ['羽球'] },
  { k: 'event', id: 'e10', n: '新手友善桌球體驗', p: '北屯運動中心', d: '2026-12-12', s: 'open', sp: 'table_tennis', t: ['桌球', '新手'] },
  { k: 'event', id: 'e11', n: '入門匹克球教學', p: '南屯運動中心', d: '2026-12-16', s: 'open', sp: 'pickleball', t: ['匹克球', '教學', '入門'] },
  { k: 'event', id: 'e12', n: '新手團｜大安排球', p: '大安運動中心', d: '2026-12-15', s: 'full', sp: 'volleyball', t: ['排球', '新手團'] },
  { k: 'event', id: 'e13', n: '新手團 足球基礎課', p: '百齡河濱公園', d: '2026-12-01', s: 'ended', sp: 'football', t: ['足球', '新手團'] },
  { k: 'event', id: 'e14', n: '週六足球友誼賽', p: '南屯足球場', d: '2026-12-12', s: 'open', sp: 'football', t: ['足球'] },
  { k: 'competition', id: 'c1', n: '2026 西屯盃五人制足球賽', p: '西屯足球場', d: '2026-12-20', s: 'open', t: ['足球'] },
  { k: 'competition', id: 'c2', n: '台中冬季羽球聯賽', p: '西屯運動中心', d: '2026-12-27', s: 'soon', t: ['羽球'] },
  { k: 'competition', id: 'c3', n: '社區籃球錦標賽', p: '西屯運動中心', d: '2026-11-15', s: 'ended', t: ['籃球'] },
  { k: 'competition', id: 'c4', n: '新手盃桌球賽', p: '北屯運動中心', d: '2027-01-10', s: 'open', t: ['桌球', '新手'] },
  { k: 'club', id: 'k1', n: '西屯 FC', p: '台中市西屯區', c: 48, t: ['足球'] },
  { k: 'club', id: 'k2', n: '西屯羽球同好會', p: '台中市西屯區', c: 126, t: ['羽球'] },
  { k: 'club', id: 'k3', n: '新手羽球團', p: '台中市北屯區', c: 35, t: ['羽球', '新手'] },
  { k: 'club', id: 'k4', n: '台中新手足球團', p: '台中市南屯區', c: 22, t: ['足球', '新手'] },
  { k: 'venue', id: 'v1', n: '西屯足球場', p: '台中市西屯區', c: 6 },
  { k: 'venue', id: 'v2', n: '西屯運動中心', p: '台中市西屯區', c: 9 },
  { k: 'venue', id: 'v3', n: '西屯國小', p: '台中市西屯區', c: 1 },
];
const RECENT = ['西屯足球場', '週三夜踢', '羽球'];
const POPULAR = ['足球', '羽球', '新手團', '西屯', '匹克球', '比賽'];
const KIND = { event: 'e', competition: 'c', club: 'k', venue: 'v' } as const;
const REST_DOC = {
  fields: {
    v: { integerValue: '1' },
    parts: { integerValue: '1' },
    builtAt: { timestampValue: '2026-12-09T04:30:00Z' },
    hot: { arrayValue: { values: POPULAR.map((p) => ({ stringValue: p })) } },
    syn: { stringValue: '[]' },
    data: { stringValue: JSON.stringify(DOCS.map((d) => [KIND[d.k], d.id, d.n, d.p ?? '', d.t ?? [], d.d ?? '', d.s === 'soon' ? 'upcoming' : d.s ?? '', d.sp ?? '', d.c ?? 0, ''])) },
  },
};
const realFetch = window.fetch.bind(window);
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (String(input).includes('/documents/searchIndex/public')) return new Response(JSON.stringify(REST_DOC), { status: 200 });
  return realFetch(input, init);
}) as typeof fetch;
try {
  localStorage.removeItem('toosterx_search_idx_v1');
  localStorage.setItem('toosterx_search_recent_v1', JSON.stringify(RECENT));
} catch {
  /* ignore */
}

const BANNERS: BannerDoc[] = [
  { id: 'b1', _docId: 'b1', status: 'active', image: `${location.origin}/dev-harness/home-search-banner.svg` },
];
const noop = (): void => undefined;

function SportEntry(): preact.JSX.Element {
  const rows = [['football', '足球', 18], ['badminton', '羽球', 12], ['basketball', '籃球', 7], ['pickleball', '匹克球', 5]] as const;
  return (
    <section class="home-dashboard-section" aria-labelledby="home-sport-entry-title">
      <div class="home-dashboard-title-row"><h3 id="home-sport-entry-title">運動快速入口</h3></div>
      <div class="home-sport-entry" id="home-sport-entry">
        {rows.map(([key, label, n]) => (
          <button key={key} class="home-sport-chip" type="button">
            <span class={`home-sport-chip-mark home-sport-chip-mark-${key}`} aria-hidden="true"><SportIcon sportKey={key} /></span>
            <span class="home-sport-chip-text">
              <span class="home-sport-chip-label">{label}</span>
              <span class="home-sport-chip-count">{`${n} 活動`}</span>
            </span>
          </button>
        ))}
        <button class="home-sport-chip home-sport-chip-more" type="button"><span class="home-sport-chip-more-text">查看更多</span></button>
      </div>
    </section>
  );
}

function App(): preact.JSX.Element {
  return (
    <LocationProvider>
      <div class="app-shell ui-app-shell">
        <TopBar onMenuClick={noop} drawerOpen={false} onLogin={noop} user={null} />
        <main class="app-main">
          <div class="legacy-ui home-root">
            <section class="page active" id="page-home">
              <HomeBannerCarousel banners={BANNERS} onOpenNearbyMap={noop} onOpenSearchModal={noop} onOpenCreateEvent={noop} canCreate={false} />
              {/* 站長 12-09：搜尋框放在「下一場活動」上方 */}
              <HomeSearchEntry onOpenFilter={noop} />
              <HomeNextActivity viewer={createGuestViewer()} onViewAll={noop} onFindActivity={noop} onCreateEvent={noop} onOpenDetail={noop} onAddToCalendar={noop} />
              <SportEntry />
            </section>
          </div>
        </main>
        <BottomNav user={null} onLogin={noop} />
      </div>
    </LocationProvider>
  );
}

async function main(): Promise<void> {
  await setLocale(lang);
  render(<App />, document.getElementById('app')!);
  await new Promise((r) => setTimeout(r, 600));
  (document.activeElement as HTMLElement | null)?.blur();
  (window as unknown as { __CPS_READY: boolean }).__CPS_READY = true;
}
main().catch((e) => { (window as unknown as { __CPS_ERROR: string }).__CPS_ERROR = String(e); });
