import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';

const h = vi.hoisted(() => ({
  id: 'ban1', banners: [] as unknown[], rest: null as unknown[] | null, emulator: false, local: false, restCalls: 0, fromCache: false as boolean | undefined, sdkOk: true, hosts: new Set<string>(), route: vi.fn(), goBack: vi.fn(), openExternal: vi.fn(),
}));
vi.mock('preact-iso', () => ({ useLocation: () => ({ route: h.route }), useRoute: () => ({ params: { id: h.id } }) }));
vi.mock('@/core/back-guard', () => ({ useGoBack: () => h.goBack }));
vi.mock('@/core/open-external', () => ({ openExternal: h.openExternal }));
vi.mock('@/features/home/data/banners', async (load) => ({ ...(await load<object>()), loadActiveBanners: async (deps: { onResult?: (m: { fromCache: boolean | undefined }) => void }) => { if (!h.sdkOk) return []; deps.onResult?.({ fromCache: h.fromCache }); return h.banners; } }));
vi.mock('@/features/home/data/banners-rest', () => ({ fetchBannersViaRest: async () => { h.restCalls += 1; return h.rest; } }));
vi.mock('@/data/firebase', async (load) => ({ ...(await load<object>()), shouldUseEmulator: () => h.emulator, isLocalOrPrivateHostname: () => h.local }));
vi.mock('../data/hosts', async (load) => ({ ...(await load<object>()), loadInAppHosts: async () => h.hosts }));

import BannerWebPage from './BannerWebPage';

const URL_A = 'https://a.site.example/start/';
const row = (over = {}) => ({ id: 'ban1', _docId: 'ban1', status: 'active', slotName: '開團教學', linkUrl: URL_A, inAppUrl: URL_A, ...over });

beforeEach(() => { h.id = 'ban1'; h.banners = [row()]; h.rest = null; h.emulator = false; h.local = false; h.restCalls = 0; h.fromCache = false; h.sdkOk = true; h.hosts = new Set(['a.site.example']); vi.clearAllMocks(); });
afterEach(cleanup);

async function frame(): Promise<HTMLIFrameElement> {
  const { container } = render(<BannerWebPage />);
  await waitFor(() => expect(container.querySelector('iframe')).not.toBeNull());
  return container.querySelector('iframe')!;
}

describe('橫幅網頁', () => {
  it('隔離設定逐字固定，不給任何 allow 權限', async () => {
    const el = await frame();
    expect(el.getAttribute('src')).toBe(URL_A);
    expect(el.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox');
    expect(el.hasAttribute('allow')).toBe(false);
    expect(el.hasAttribute('allowfullscreen')).toBe(false);
    expect(document.querySelector('.web-frame__bar')!.textContent).toBe('開團教學a.site.example');
  });

  it.each([
    ['沒同意', () => { h.banners = [row({ inAppUrl: '' })]; }],
    ['同意後換過連結', () => { h.banners = [row({ inAppUrl: `${URL_A}old` })]; }],
    ['網站不在清單', () => { h.hosts = new Set(['other.example']); }],
    ['清單讀不到', () => { h.hosts = new Set(); }],
  ])('%s：不內嵌，改給用瀏覽器開啟', async (_name, setup) => {
    setup();
    const { container, findByText } = render(<BannerWebPage />);
    fireEvent.click(await findByText('用瀏覽器開啟'));
    expect(h.openExternal).toHaveBeenCalledWith(URL_A);
    expect(container.querySelector('iframe')).toBeNull();
  });

  it('REST 讀得到就用它，不等資料庫 SDK', async () => {
    h.rest = h.banners;
    h.banners = [];
    expect((await frame()).getAttribute('src')).toBe(URL_A);
  });

  it.each(['emulator', 'local'] as const)('%s 環境不發 REST，只走 SDK', async (key) => {
    h[key] = true;
    await frame();
    expect(h.restCalls).toBe(0);
  });

  it.each([
    ['讀取失敗', () => { h.sdkOk = false; }],
    ['離線只有空的快取', () => { h.banners = []; h.fromCache = true; }],
    ['離線快取只有別張橫幅', () => { h.banners = [row({ id: 'ban2', _docId: 'ban2' })]; h.fromCache = true; }],
  ])('%s：顯示載入失敗，可以重試', async (_name, setup) => {
    setup();
    const { container, findByText } = render(<BannerWebPage />);
    await findByText('橫幅載入失敗，請稍後重試');
    h.sdkOk = true; h.fromCache = false; h.banners = [row()];
    fireEvent.click(await findByText('重試'));
    await waitFor(() => expect(container.querySelector('iframe')).not.toBeNull());
  });

  it('代號查不到：不內嵌、也不拿代號當網址', async () => {
    h.id = 'https%3A%2F%2Fa.site.example%2F';
    const { container, findByText } = render(<BannerWebPage />);
    await findByText('找不到這個網頁');
    expect(container.querySelector('iframe')).toBeNull();
  });

  it('返回：框裡沒換過頁走上一頁，換過頁直接回首頁', async () => {
    const el = await frame();
    const back = document.querySelector<HTMLButtonElement>('.web-frame__bar button')!;
    fireEvent.load(el);
    fireEvent.click(back);
    expect(h.goBack).toHaveBeenCalledTimes(1);
    fireEvent.load(el);
    fireEvent.click(back);
    expect(h.route).toHaveBeenCalledWith('/', true);
    expect(h.goBack).toHaveBeenCalledTimes(1);
  });

  it('框裡點錨點（沒有重新載入、但多一筆瀏覽紀錄）：返回一次就離開', async () => {
    const el = await frame();
    fireEvent.load(el);
    history.pushState(null, '', '#anchor');
    fireEvent.click(document.querySelector<HTMLButtonElement>('.web-frame__bar button')!);
    expect(h.route).toHaveBeenCalledWith('/', true);
    expect(h.goBack).not.toHaveBeenCalled();
  });

  it('框裡跳去沒核准的網站：收掉內嵌並說明；其他政策回報不影響', async () => {
    await frame();
    const fire = (directive: string) => document.dispatchEvent(Object.assign(new Event('securitypolicyviolation'), { effectiveDirective: directive }));
    fire('img-src');
    expect(document.querySelector('iframe')).not.toBeNull();
    fire('frame-src');
    await waitFor(() => expect(document.querySelector('iframe')).toBeNull());
    expect(document.querySelector('[role="alert"]')!.textContent).toContain('無法在 App 內顯示');
  });
});
