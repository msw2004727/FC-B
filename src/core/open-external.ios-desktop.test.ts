import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shareCompetition } from '@/features/competitions/data/competition-share';
import type { CompetitionsT } from '@/features/competitions/i18n';
import { competition as makeCompetition } from '@/features/competitions/testing/screen-fixtures';
import { shareEvent } from '@/features/events/data/event-share';
import { _resetLeavingForTest, isLeaving } from './leaving';
import {
  _resetOpenExternalForTest,
  _setLocationAssignForTest,
  isDesktopBrowser,
  lineShareUrl,
  openExternal,
  openHttpAnchor,
  openStaticPage,
  openWindow,
} from './open-external';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const IOS_APP = `${IPHONE} ToosterXiOS/1.0`;
const SAFARI = `${IPHONE} Version/18.0 Safari/604.1`;
const LINE = `${IPHONE} Safari Line/14.18.0`;
const ANDROID = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

const assign = vi.fn();
let open: ReturnType<typeof vi.spyOn>;

function setUa(ua: string, touch = 0): void {
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(ua);
  Object.defineProperty(window.navigator, 'maxTouchPoints', { configurable: true, value: touch });
}

beforeEach(() => {
  assign.mockReset();
  _setLocationAssignForTest(assign);
  open = vi.spyOn(window, 'open').mockReturnValue(null);
});

afterEach(() => {
  _resetLeavingForTest();
  _resetOpenExternalForTest();
  vi.restoreAllMocks();
  Reflect.deleteProperty(window.navigator, 'maxTouchPoints');
});

const URL_ = 'https://liff.line.me/1-a?event=e1';
const TEXT = `＜活動 A&B＞\n地點：球場\n${URL_}`;
const R_SHARE = `https://line.me/R/share?text=${encodeURIComponent(TEXT)}`;
const LINEIT = `https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(URL_)}&text=${encodeURIComponent('＜活動 A&B＞\n地點：球場')}`;

describe('iPhone App：站外網址走同頁換頁，由 App 交給系統開', () => {
  beforeEach(() => setUa(IOS_APP, 5));

  it('openExternal、openHttpAnchor、openWindow 都不呼叫 window.open', () => {
    const preventDefault = vi.fn();
    openExternal('https://www.google.com/maps?q=1');
    openHttpAnchor({ preventDefault, button: 0 }, 'https://example.com/a');
    expect(openWindow('https://line.me/R/ti/p/@830utvza', 'sporthub_line')).toBe(true);
    expect(assign.mock.calls).toEqual([
      ['https://www.google.com/maps?q=1'], ['https://example.com/a'], ['https://line.me/R/ti/p/@830utvza'],
    ]);
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
  });

  it('App 會取消換頁、網頁留在原地，所以不標記離站', () => {
    openExternal('https://example.com/a');
    openWindow('https://example.com/b', '_blank');
    expect(isLeaving()).toBe(false);
  });

  it('站內頁照舊同頁換頁並標記離站', () => {
    openStaticPage('/manual.html');
    expect(assign).toHaveBeenCalledExactlyOnceWith('/manual.html');
    expect(isLeaving()).toBe(true);
  });
});

describe('分享到 LINE 的網址', () => {
  it.each([['Windows', WINDOWS, 10], ['Mac', MAC, 0]])('%s 電腦用網頁版分享頁，文字不重複放連結', (_name, ua, touch) => {
    setUa(ua, touch);
    expect(isDesktopBrowser()).toBe(true);
    expect(lineShareUrl(TEXT, URL_)).toBe(LINEIT);
  });

  it.each([
    ['iPhone App', IOS_APP, 5], ['LINE', LINE, 5], ['Android', ANDROID, 5], ['iPhone Safari', SAFARI, 5], ['iPad', MAC, 5],
    ['電腦版 LINE', `${WINDOWS} Line/9.0`, 0],
  ])('%s 維持原網址', (_name, ua, touch) => {
    setUa(ua, touch);
    expect(isDesktopBrowser()).toBe(false);
    expect(lineShareUrl(TEXT, URL_)).toBe(R_SHARE);
  });
});

describe('開新視窗', () => {
  it.each([['LINE', LINE, 5], ['Android', ANDROID, 5], ['iPhone Safari', SAFARI, 5]])('%s 維持 window.open，回 null 不當成被擋', (_n, ua, touch) => {
    setUa(ua, touch);
    expect(openWindow(R_SHARE, '_blank')).toBe(true);
    expect(open).toHaveBeenCalledExactlyOnceWith(R_SHARE, '_blank');
    expect(assign).not.toHaveBeenCalled();
  });

  it('電腦被擋回 false，有開成回 true', () => {
    setUa(WINDOWS);
    expect(openWindow(LINEIT, '_blank')).toBe(false);
    open.mockReturnValue({} as Window);
    expect(openWindow(LINEIT, '_blank')).toBe(true);
  });
});

describe('活動與賽事的「分享到 LINE」', () => {
  const ct = ((key: string) => key) as unknown as CompetitionsT;
  const event = { id: 'e1', title: '活動', date: '今天', location: '球場' };
  const competition = makeCompetition({ id: 'cp_TESTabcdefghij012345' });
  const base = () => ({ loggedIn: true, signal: new AbortController().signal, showToast: vi.fn() });
  const deps = () => ({ loadLiff: async () => null, showSheet: async () => 'line-share' as const, copy: vi.fn(async () => true) });

  it('iPhone App 交給系統開，不複製', async () => {
    setUa(IOS_APP, 5);
    const d = deps();
    await shareEvent(event, base(), d);
    expect(assign).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^https:\/\/line\.me\/R\/share\?text=/));
    expect(open).not.toHaveBeenCalled();
    expect(d.copy).not.toHaveBeenCalled();
  });

  it('電腦開網頁版分享頁；開得成不複製，被擋就複製連結並提示', async () => {
    localStorage.removeItem('toosterx:share-card');
    setUa(WINDOWS);
    open.mockReturnValue({} as Window);
    const ok = deps();
    await shareEvent(event, base(), ok);
    const opened = new URL(String(open.mock.calls[0]?.[0]));
    expect(opened.origin + opened.pathname).toBe('https://social-plugins.line.me/lineit/share');
    expect(opened.searchParams.get('url')).toMatch(/^https:\/\/toosterx\.com\/event-share\/e1\?v=\d+&card=07$/);
    expect(opened.searchParams.get('text')).toBe('＜活動＞\n日期：今天\n地點：球場');
    expect(ok.copy).not.toHaveBeenCalled();

    open.mockReturnValue(null);
    const blocked = deps();
    const opt = base();
    await shareEvent(event, opt, blocked);
    expect(blocked.copy).toHaveBeenCalledOnce();
    expect(opt.showToast).toHaveBeenCalledExactlyOnceWith('連結已複製');
  });

  it('賽事同一套', async () => {
    setUa(IOS_APP, 5);
    await shareCompetition(competition, { ...base(), ct }, deps());
    expect(assign).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
    setUa(WINDOWS);
    const blocked = deps();
    const opt = { ...base(), ct };
    await shareCompetition(competition, opt, blocked);
    expect(String(open.mock.calls[0]?.[0])).toMatch(/^https:\/\/social-plugins\.line\.me\/lineit\/share\?url=/);
    expect(blocked.copy).toHaveBeenCalledOnce();
    expect(opt.showToast).toHaveBeenCalledExactlyOnceWith('shareCopied');
  });
});

describe('角色說明頁（靜態）的官方帳號按鈕', () => {
  it.each([['iPhone App', IOS_APP, 0, 1], ['Android', ANDROID, 1, 0]])('%s', (_n, ua, opens, assigns) => {
    const html = readFileSync(join(process.cwd(), 'public/roles/index.html'), 'utf8');
    const body = /function goLineAt\(\)\{[\s\S]*?\n\}/.exec(html)?.[0] ?? '';
    const win = { open: vi.fn(), location: { assign: vi.fn() } };
    const close = vi.fn();
    new Function('window', 'navigator', 'LINE_AT_URL', 'closeApplyGuide', `${body}; goLineAt();`)(win, { userAgent: ua }, 'https://line.me/x', close);
    expect(win.open).toHaveBeenCalledTimes(opens);
    expect(win.location.assign).toHaveBeenCalledTimes(assigns);
    expect(close).toHaveBeenCalledOnce();
  });
});
