import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';

const h = vi.hoisted(() => ({ route: vi.fn(), openExternal: vi.fn(), fetch: vi.fn() }));
vi.mock('preact-iso', () => ({ useLocation: () => ({ route: h.route }) }));
vi.mock('@/core/open-external', () => ({ openExternal: h.openExternal }));

import '@/features/banner-page/data/hosts';
import { HomeBannerCarousel } from './HomeBannerCarousel';

const URL_A = 'https://a.site.example/start/';
const noop = (): void => undefined;
const props = { onOpenNearbyMap: noop, onOpenSearchModal: noop, onOpenCreateEvent: noop, canCreate: false };

async function click(over = {}): Promise<void> {
  const { container } = render(<HomeBannerCarousel banners={[{ id: 'b', _docId: 'ban1', status: 'active', image: 'https://img.example/a.webp', linkUrl: URL_A, inAppUrl: URL_A, ...over }]} {...props} />);
  await new Promise((done) => setTimeout(done, 50));
  fireEvent.click(container.querySelector('#banner-track .banner-slide') as HTMLElement);
}

const list = (...inAppHosts: string[]) => async () => new Response(JSON.stringify({ inAppHosts }));

beforeEach(() => { vi.clearAllMocks(); h.fetch.mockImplementation(list('a.site.example')); vi.stubGlobal('fetch', h.fetch); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('橫幅點擊：在 App 內開或照舊開外部', () => {
  it('已同意且網站在清單：站內開，網址只帶橫幅代號', async () => {
    await click();
    expect(h.route).toHaveBeenCalledWith('/w/ban1');
    expect(h.openExternal).not.toHaveBeenCalled();
  });

  it.each([
    ['網站不在清單', () => h.fetch.mockImplementation(list('other.example')), {}],
    ['清單讀不到', () => h.fetch.mockRejectedValue(new Error('offline')), {}],
    ['同意的是另一個網址', () => {}, { inAppUrl: `${URL_A}?x=1` }],
    ['清單還沒讀完', () => h.fetch.mockReturnValue(new Promise(() => {})), {}],
  ])('%s：開外部', async (_name, setup, over) => {
    setup();
    await click(over);
    expect(h.openExternal).toHaveBeenCalledWith(URL_A);
    expect(h.route).not.toHaveBeenCalled();
  });

  it('沒有同意的橫幅：開外部，也不多讀清單', async () => {
    await click({ inAppUrl: '' });
    await waitFor(() => expect(h.openExternal).toHaveBeenCalledWith(URL_A));
    expect(h.fetch).not.toHaveBeenCalled();
  });
});
