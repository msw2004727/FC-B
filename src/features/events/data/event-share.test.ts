import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { canUseShareTargetPicker, loadShareLiff, shareEvent, type ShareLiff } from './event-share';
import { LINE_SHARE_ORIGIN } from '@/ui/mini-app-share-url';

const sdk = vi.hoisted(() => ({
  isLoggedIn: vi.fn(() => false),
  isApiAvailable: vi.fn(() => false),
  shareTargetPicker: vi.fn(async () => ({ status: 'success' as const })),
}));

vi.mock('@line/liff', () => ({ default: sdk }));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  localStorage.setItem('toosterx:share-card', '07'); // 下一張是 10
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const event = { id: 'public-1', title: '活動', date: '今天', location: '球場' };

function options(loggedIn = false) {
  return { loggedIn, signal: new AbortController().signal, showToast: vi.fn() };
}

function picker(): ShareLiff {
  return {
    isLoggedIn: () => true,
    isApiAvailable: () => true,
    shareTargetPicker: vi.fn(async () => ({ status: 'success' as const })),
  };
}

it('LIFF 不存在、未登入或 API 不可用時不提供 picker', async () => {
  expect(await loadShareLiff()).toBe(sdk);
  expect(canUseShareTargetPicker(null)).toBe(false);
  expect(canUseShareTargetPicker(sdk)).toBe(false);
  expect(canUseShareTargetPicker(picker())).toBe(true);
});

it('登入者複製 OG 文字，LINE 好友使用 Mini App Flex', async () => {
  const copy = vi.fn(async () => true);
  const opt = options(true);
  await shareEvent(event, opt, {
    loadLiff: async () => null,
    showSheet: async () => 'copy',
    copy,
  });
  expect(copy).toHaveBeenCalledExactlyOnceWith(
    '＜活動＞\n日期：今天\n地點：球場\nhttps://toosterx.com/event-share/public-1?v=20260707&card=10',
  );
  expect(opt.showToast).toHaveBeenCalledWith('連結已複製');

  const liff = picker();
  await shareEvent(event, opt, {
    loadLiff: async () => liff,
    showSheet: async () => 'line',
  });
  expect(liff.shareTargetPicker).toHaveBeenCalledWith([expect.objectContaining({
    type: 'flex',
    altText: `＜活動＞\n日期：今天\n地點：球場\n${LINE_SHARE_ORIGIN}/2009525300-AuPGQ0sh?event=public-1`,
  })]);
  expect(opt.showToast).toHaveBeenCalledWith('活動已分享到 LINE');
});

it('LINE 社群走 R/share，取消不執行分享', async () => {
  const openLine = vi.fn();
  const opt = options(true);
  await shareEvent(event, opt, {
    loadLiff: async () => null,
    showSheet: async () => 'line-share',
    openLine,
  });
  const ogUrl = 'https://toosterx.com/event-share/public-1?v=20260707&card=10';
  expect(openLine).toHaveBeenCalledExactlyOnceWith(`＜活動＞\n日期：今天\n地點：球場\n${ogUrl}`, ogUrl);
  openLine.mockClear();
  await shareEvent(event, opt, {
    loadLiff: async () => null,
    showSheet: async () => 'cancel',
    openLine,
  });
  expect(openLine).not.toHaveBeenCalled();
});

it('每次分享依序換圖；取消與好友卡片不消耗；開窗被擋改複製時是同一張', async () => {
  const urls: string[] = [];
  const last = (): string | null => localStorage.getItem('toosterx:share-card');
  const run = (choice: 'line' | 'line-share' | 'copy' | 'cancel', openLine: (text: string, url: string) => boolean = (_t, url) => { urls.push(url.slice(-2)); return true; }) => shareEvent(event, options(true), {
    loadLiff: async () => picker(),
    showSheet: async () => choice,
    copy: async (text) => { urls.push(text.slice(-2)); return true; },
    openLine,
  });
  await run('line-share');
  await run('cancel');
  await run('line');
  await run('copy');
  await run('line-share');
  expect(urls).toEqual(['10', '07', '10']);
  let tried = '';
  await run('line-share', (_t, url) => { tried = url.slice(-2); return false; });
  expect(urls.at(-1)).toBe('07');
  expect(tried).toBe('07');
  expect(last()).toBe('07');
});

it('活動自己指定分享圖時不換圖；只有封面圖或運動類別照換', async () => {
  const copied: string[] = [];
  const run = (extra: object) => shareEvent({ ...event, ...extra }, options(true), {
    loadLiff: async () => null,
    showSheet: async () => 'copy',
    copy: async (text) => { copied.push(text.split('?')[1] || ''); return true; },
  });
  await run({ shareImageUrl: 'https://img.test/own.jpg', sportTag: 'football' });
  await run({ image: 'https://img.test/cover.jpg', sportTag: 'football' });
  expect(copied).toEqual(['v=20260707', 'v=20260707&card=10']);
});

it('訪客系統分享在同一個手勢內呼叫，用分享頁網址', () => {
  const nativeShare = vi.fn(async () => {});
  void shareEvent(event, options(), { nativeShare });
  // 還沒 await 就已經呼叫：中間沒有任何等待
  expect(nativeShare).toHaveBeenCalledExactlyOnceWith({
    text: '＜活動＞\n日期：今天\n地點：球場\nhttps://toosterx.com/event-share/public-1?v=20260707&card=10',
  });
});

it('訪客 native share 失敗才複製，AbortError 不複製', async () => {
  const copy = vi.fn(async () => true);
  const opt = options();
  await shareEvent(event, opt, {
    loadLiff: async () => null,
    nativeShare: async () => { throw new Error('failed'); },
    copy,
  });
  expect(copy).toHaveBeenCalledOnce();
  expect(opt.showToast).toHaveBeenCalledWith('分享內容已複製到剪貼簿');
  copy.mockClear();
  await shareEvent(event, opt, {
    loadLiff: async () => null,
    nativeShare: async () => { throw new DOMException('cancel', 'AbortError'); },
    copy,
  });
  expect(copy).not.toHaveBeenCalled();
});

it('並行分享去重，拒絕後可重試', async () => {
  let reject!: (error: Error) => void;
  const loadLiff = vi.fn(() => new Promise<ShareLiff | null>((_resolve, fail) => {
    reject = fail;
  }));
  const first = shareEvent(event, options(), { loadLiff });
  await shareEvent(event, options(), { loadLiff });
  expect(loadLiff).toHaveBeenCalledOnce();
  reject(new Error('failed'));
  await first;
  const copy = vi.fn(async () => false);
  const opt = options();
  await shareEvent(event, opt, {
    loadLiff: async () => null,
    nativeShare: undefined,
    copy,
  });
  expect(copy).toHaveBeenCalledOnce();
  expect(opt.showToast).toHaveBeenCalledWith('複製失敗，請手動複製');
});

it('卸載後完成的非同步結果不再開選單或 toast', async () => {
  let resolve!: (value: ShareLiff | null) => void;
  const controller = new AbortController();
  const showSheet = vi.fn(async () => 'copy' as const);
  const showToast = vi.fn();
  const pending = shareEvent(event, {
    loggedIn: true,
    signal: controller.signal,
    showToast,
  }, {
    loadLiff: () => new Promise((done) => { resolve = done; }),
    showSheet,
  });
  controller.abort();
  resolve(null);
  await pending;
  expect(showSheet).not.toHaveBeenCalled();
  expect(showToast).not.toHaveBeenCalled();
});

it('名額以按下分享那一刻為準，複製文字、替代文字、Flex 卡片一致', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 10, 6, 10, 30)); // 台北 11/06 18:30
  try {
    const counted = { ...event, current: 12, max: 20 };
    const capacity = '名額：已報 12／20 人（11/06 18:30 分享時）';
    const copy = vi.fn(async () => true);
    await shareEvent(counted, options(true), {
      loadLiff: async () => null,
      showSheet: async () => 'copy',
      copy,
    });
    expect(copy).toHaveBeenCalledExactlyOnceWith(
      `＜活動＞\n日期：今天\n地點：球場\n${capacity}\nhttps://toosterx.com/event-share/public-1?v=20260707&card=10`,
    );
    const liff = picker();
    await shareEvent(counted, options(true), {
      loadLiff: async () => liff,
      showSheet: async () => 'line',
    });
    const [[messages]] = vi.mocked(liff.shareTargetPicker).mock.calls as unknown as [[Array<{ altText: string; contents: unknown }>]];
    expect(messages[0]?.altText).toContain(capacity);
    expect(JSON.stringify(messages[0]?.contents)).toContain('已報 12／20 人（11/06 18:30 分享時）');
  } finally {
    vi.useRealTimers();
  }
});
