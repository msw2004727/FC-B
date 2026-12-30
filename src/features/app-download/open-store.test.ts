import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const liff = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('@/data/liff-init', () => ({ getReadyLiff: () => liff.value }));
import { _resetOpenExternalForTest, _setLocationAssignForTest } from '@/core/open-external';
import { APP_STORE_URL, GOOGLE_PLAY_URL, openStore } from './open-store';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';

const realLocation = window.location;
const assign = vi.fn();
const open = vi.fn();

function env(ua: string, touch = 0): void {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
  Object.defineProperty(navigator, 'maxTouchPoints', { value: touch, configurable: true });
}

beforeEach(() => {
  liff.value = null;
  assign.mockReset();
  open.mockReset();
  vi.stubGlobal('open', open);
  Object.defineProperty(window, 'location', { configurable: true, value: { origin: 'https://toosterx.com', href: 'https://toosterx.com/', assign } });
  _setLocationAssignForTest(assign);
});

afterEach(() => {
  _resetOpenExternalForTest();
  Object.defineProperty(window, 'location', { configurable: true, value: realLocation });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('openStore', () => {
  it('商城網址照站長給的寫法', () => {
    expect([APP_STORE_URL, GOOGLE_PLAY_URL]).toEqual(['https://toosterx.com/ios', 'https://toosterx.com/Android']);
  });

  it.each([['iPhone', IPHONE, 5], ['安卓', ANDROID, 5], ['iPad（自稱 Mac）', MAC, 5]])('%s：同分頁開，不留空白分頁', (_n, ua, touch) => {
    env(ua, touch);
    openStore(APP_STORE_URL);
    expect(assign.mock.calls).toEqual([[APP_STORE_URL]]);
    expect(open).not.toHaveBeenCalled();
  });

  it.each([['Windows', WINDOWS], ['Mac', MAC]])('電腦 %s：開在全站外連共用分頁並清掉 opener，本站留著', (_n, ua) => {
    env(ua);
    const win = { opener: window };
    open.mockReturnValue(win);
    openStore(GOOGLE_PLAY_URL);
    expect(open.mock.calls).toEqual([[GOOGLE_PLAY_URL, 'toosterx_external']]);
    expect(win.opener).toBeNull();
    expect(assign).not.toHaveBeenCalled();
  });

  it('LINE 內建瀏覽器：改用手機瀏覽器開', () => {
    env(`${IPHONE} Line/14.19.1`, 5);
    openStore(APP_STORE_URL);
    expect(assign.mock.calls).toEqual([[`${APP_STORE_URL}?openExternalBrowser=1`]]);
  });

  it('LINE Mini App：走 liff.openWindow；丟錯就退回網址參數', () => {
    env(`${ANDROID} Line/14.19.1 LIFF`, 5);
    const openWindow = vi.fn();
    liff.value = { isInClient: () => true, openWindow };
    openStore(GOOGLE_PLAY_URL);
    expect(openWindow.mock.calls).toEqual([[{ url: GOOGLE_PLAY_URL, external: true }]]);
    expect(assign).not.toHaveBeenCalled();
    openWindow.mockImplementation(() => { throw new Error('x'); });
    openStore(GOOGLE_PLAY_URL);
    expect(assign.mock.calls).toEqual([[`${GOOGLE_PLAY_URL}?openExternalBrowser=1`]]);
  });
});
