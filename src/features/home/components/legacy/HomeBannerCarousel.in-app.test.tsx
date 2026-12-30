import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';

const h = vi.hoisted(() => ({ route: vi.fn(), openExternal: vi.fn(), hosts: vi.fn() }));
vi.mock('preact-iso', () => ({ useLocation: () => ({ route: h.route }) }));
vi.mock('@/core/open-external', () => ({ openExternal: h.openExternal }));
vi.mock('@/features/banner-page/data/hosts', async (load) => ({ ...(await load<object>()), loadInAppHosts: h.hosts }));

import { HomeBannerCarousel } from './HomeBannerCarousel';

const URL_A = 'https://a.site.example/start/';
const noop = (): void => undefined;
const props = { onOpenNearbyMap: noop, onOpenSearchModal: noop, onOpenCreateEvent: noop, canCreate: false };

async function click(over = {}): Promise<void> {
  const { container } = render(<HomeBannerCarousel banners={[{ id: 'b', _docId: 'ban1', status: 'active', image: 'https://img.example/a.webp', linkUrl: URL_A, inApp: true, ...over }]} {...props} />);
  await new Promise((done) => setTimeout(done, 20));
  fireEvent.click(container.querySelector('#banner-track .banner-slide') as HTMLElement);
}

beforeEach(() => { vi.clearAllMocks(); h.hosts.mockResolvedValue(new Set(['a.site.example'])); });
afterEach(cleanup);

describe('橫幅點擊：在 App 內開或照舊開外部', () => {
  it('已同意且網站在清單：站內開，網址只帶橫幅代號', async () => {
    await click();
    expect(h.route).toHaveBeenCalledWith('/w/ban1');
    expect(h.openExternal).not.toHaveBeenCalled();
  });

  it.each([
    ['網站不在清單', () => h.hosts.mockResolvedValue(new Set(['other.example'])), {}],
    ['清單讀不到', () => h.hosts.mockResolvedValue(new Set()), {}],
    ['清單還沒讀完', () => h.hosts.mockReturnValue(new Promise(() => {})), {}],
  ])('%s：開外部', async (_name, setup, over) => {
    setup();
    await click(over);
    expect(h.openExternal).toHaveBeenCalledWith(URL_A);
    expect(h.route).not.toHaveBeenCalled();
  });

  it('沒有同意的橫幅：開外部，也不多讀清單', async () => {
    await click({ inApp: false });
    await waitFor(() => expect(h.openExternal).toHaveBeenCalledWith(URL_A));
    expect(h.hosts).not.toHaveBeenCalled();
  });
});
