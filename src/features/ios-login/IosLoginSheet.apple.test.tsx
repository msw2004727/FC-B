import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';

import { _resetOverlayBackForTest } from '@/core/overlay-back';
import { setLocale } from '@/i18n/i18n';

// 登入框的 Apple 部分與分流頁；接點、控制邏輯用真的，App 與登入資料層用替身。
const h = vi.hoisted(() => ({ signIn: vi.fn() }));
vi.mock('@/data/auth', () => ({
  prepareAppSignIn: async () => ({ ok: true, generation: 1 }), signInWithAppToken: h.signIn, getCurrentUser: async () => null,
}));
vi.mock('@/data/firebase', () => ({ releaseFirebaseAuthHold: vi.fn() }));

type Site = { begin(): Promise<{ ticket: string }>; choose(t: string): Promise<unknown>; finish(...a: unknown[]): Promise<unknown> };
const w = window as unknown as { fcbIosLogin: Site; webkit?: unknown };
const TOKEN = `x.${btoa(JSON.stringify({ uid: 'U-apple', claims: { authSource: 'apple' } }))}.fake`;
let Sheet: typeof import('./IosLoginSheet').IosLoginSheet;
let sent: string[];
let replies: ((value: unknown) => void)[];
let config: unknown;
const onClose = vi.fn();
const fetchMock = vi.fn(async () => ({ ok: true, json: async () => config }));

function app(names: string[]): void {
  const handler = { postMessage: (m: { type: string }) => {
    sent.push(m.type);
    return new Promise((resolve) => { if (m.type === 'cancel') resolve({}); else replies.push(resolve); });
  } };
  w.webkit = { messageHandlers: Object.fromEntries(names.map((name) => [name, handler])) };
}
const settle = () => act(() => new Promise<void>((resolve) => { setTimeout(resolve, 20); }));
const buttons = () => [...document.querySelectorAll('#mobile-line-login-hint-modal button')].map((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim());
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const dialogTitle = () => document.querySelector('#mobile-line-login-hint-modal h3')!;
const body = () => document.querySelector('.line-login-hint-body')!.innerHTML;
async function mount(): Promise<void> {
  render(<LocationProvider><Sheet onClose={onClose} /></LocationProvider>);
  await settle();
}
async function choose(): Promise<{ ticket: string; chosen: Promise<unknown> }> {
  await mount();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button('使用 Apple 登入'));
  await settle();
  const { ticket } = await w.fcbIosLogin.begin();
  let chosen!: Promise<unknown>;
  await act(() => { chosen = w.fcbIosLogin.choose(ticket); });
  return { ticket, chosen };
}

beforeAll(async () => { await setLocale('zh-TW'); });
beforeEach(async () => {
  vi.resetModules();
  _resetOverlayBackForTest();
  vi.stubGlobal('location', { origin: 'https://toosterx.com', pathname: '/', search: '', hash: '', href: 'https://toosterx.com/', reload: vi.fn() });
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  onClose.mockClear();
  h.signIn.mockReset().mockResolvedValue(undefined);
  config = { iosAppleLogin: true };
  sent = [];
  replies = [];
  app(['toosterxLogin', 'toosterxAppleLogin']);
  await setLocale('zh-TW');
  (await import('./bridge')).installIosLogin();
  Sheet = (await import('./IosLoginSheet')).IosLoginSheet;
});
afterEach(() => {
  cleanup();
  delete w.webkit;
  vi.unstubAllGlobals();
});

describe('登入框', () => {
  it('有新接點且開關開：順序是 LINE、Apple、取消、審查登入', async () => {
    await mount();
    expect(buttons()).toEqual(['關閉', 'iPhone App 補充說明', '用 LINE 登入', '使用 Apple 登入', '取消', 'Reviewer sign-in']);
    expect(document.querySelector('.line-login-hint-note')!.textContent).toBe('已經是會員，請用這個');
    expect(document.querySelector('.line-login-hint-or')!.textContent).toBe('或');
  });

  it('沒有新接點、或開關沒開：和只有 LINE 時完全相同；前者不讀設定', async () => {
    app(['toosterxLogin']);
    await mount();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(buttons()).toEqual(['關閉', 'iPhone App 補充說明', '用 LINE 登入', '取消', 'Reviewer sign-in']);
    const old = body();
    cleanup();
    app(['toosterxLogin', 'toosterxAppleLogin']);
    config = { iosAppleLogin: false };
    await mount();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(body()).toBe(old);
  });

  it('沒勾按 Apple：只提示，不送', async () => {
    await mount();
    fireEvent.click(button('使用 Apple 登入'));
    await settle();
    expect(screen.getByRole('alert').textContent).toBe('請先勾選同意，再登入');
    expect(sent).toEqual([]);
  });

  it('進行中：兩顆都不能按，環只在被按的那一顆', async () => {
    await mount();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(button('使用 Apple 登入'));
    await settle();
    const [line, apple] = [...document.querySelectorAll<HTMLButtonElement>('.line-login-hint-open')];
    expect([line!.disabled, apple!.disabled]).toEqual([true, true]);
    expect([line!.getAttribute('aria-busy'), apple!.getAttribute('aria-busy')]).toEqual(['false', 'true']);
    expect(button('取消').disabled).toBe(false);
  });

  it('按 LINE：等待文字換掉 LINE 下面那行小字，只出現一次', async () => {
    await mount();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(button('用 LINE 登入'));
    await settle();
    expect(document.querySelector('.line-login-hint-note')!.textContent).toBe('登入中，請稍候');
    expect(screen.getAllByText('登入中，請稍候')).toHaveLength(1);
    await act(() => { replies[0]!({ ok: false, code: 'L24' }); });
    await settle();
    expect(document.querySelector('.line-login-hint-note')!.textContent).toBe('已經是會員，請用這個');
  });

  it('等待文字：平常留空位，等待中一直在，失敗後收掉換成錯誤', async () => {
    await mount();
    const wait = () => document.querySelector('.ios-login-wait');
    expect(wait()!.textContent).toBe('');
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(button('使用 Apple 登入'));
    await settle();
    expect(wait()!.textContent).toBe('登入中，請稍候');
    expect(document.querySelectorAll('.ios-apple.is-collapsed .signup-ring-arc:not(.is-fill)')).toHaveLength(1);
    await act(() => { replies[0]!({ ok: false, code: 'L24' }); });
    await settle();
    expect(wait()).toBeNull();
    expect(document.querySelector('.ios-login .is-collapsed')).toBeNull();
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it.each([
    ['L20', '時間太久了，請再按一次 Apple 登入'], ['L22', '現在登入不了，請稍後再試'], ['L18', '說明已更新，請重新載入'],
    ['L23', 'Apple 登入沒有完成。請確認這支 iPhone 已登入 Apple 帳號'], ['L24', '登入沒有完成，請再試一次'],
  ])('%s → %s', async (code, message) => {
    await mount();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(button('使用 Apple 登入'));
    await settle();
    await act(() => { replies[0]!({ ok: false, code }); });
    await settle();
    expect(screen.getByRole('alert').textContent).toBe(message + code);
    // 代號和最後一段綁在一起，不會自己掉到下一行
    expect([...screen.getByRole('alert').querySelectorAll('.ios-phrase')].at(-1)!.textContent!.endsWith(code)).toBe(true);
    if (code === 'L18') {
      fireEvent.click(button('重新載入'));
      expect(location.reload).toHaveBeenCalledTimes(1);
    } else expect(screen.queryByRole('button', { name: '重新載入' })).toBeNull();
  });

  it('L21：提示暫停，Apple 收起，LINE 還在', async () => {
    await mount();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(button('使用 Apple 登入'));
    await settle();
    await act(() => { replies[0]!({ ok: false, code: 'L21' }); });
    await settle();
    expect(screen.getByRole('alert').textContent).toBe('Apple 登入暫停使用，請稍後再試L21');
    expect(screen.queryByRole('button', { name: '使用 Apple 登入' })).toBeNull();
    expect(button('用 LINE 登入').disabled).toBe(false);
  });
});

describe('分流頁', () => {
  it('同一個框換內容：標題、說明、兩顆、小字；沒有取消與審查登入；焦點在標題', async () => {
    await choose();
    await settle();
    expect(document.querySelectorAll('dialog')).toHaveLength(1);
    expect(dialogTitle().textContent).toBe('你加入過 ToosterX 嗎？');
    expect(document.activeElement).toBe(dialogTitle());
    expect(buttons()).toEqual(['關閉', '我有 LINE 會員，用 LINE 登入', '我是新會員，建立帳號']);
    expect(document.querySelector('.ios-choice-text')!.textContent).toBe('用 Apple 建立的是新會員，不會有原本 LINE 會員的資料。');
    expect(document.querySelector('.line-login-hint-note')!.textContent).toBe('Apple 帳號目前只能在 iPhone App 使用');
  });

  it('新會員：環在那一顆，兩顆與 ✕ 都不能按；登入後關框', async () => {
    const { ticket, chosen } = await choose();
    fireEvent.click(button('我是新會員，建立帳號'));
    await expect(chosen).resolves.toEqual({ ok: true, choice: 'new' });
    await settle();
    const [line, fresh] = [...document.querySelectorAll<HTMLButtonElement>('.line-login-hint-open')];
    expect([line!.disabled, fresh!.disabled, button('關閉').disabled]).toEqual([true, true, true]);
    expect([line!.getAttribute('aria-busy'), fresh!.getAttribute('aria-busy')]).toEqual(['false', 'true']);
    expect(document.querySelector('.line-login-hint-note')!.textContent).toBe('登入中，請稍候');
    await act(async () => { await w.fcbIosLogin.finish(ticket, TOKEN, { provider: 'apple', suggestedName: null }); });
    expect(onClose).toHaveBeenCalled();
  });

  it('有 LINE 會員：回登入框並自動開始 LINE，勾選保留', async () => {
    const { chosen } = await choose();
    fireEvent.click(button('我有 LINE 會員，用 LINE 登入'));
    await expect(chosen).resolves.toEqual({ ok: true, choice: 'line' });
    await act(() => { replies[0]!({ ok: false, code: 'L26' }); });
    await settle();
    expect(sent).toEqual(['apple', 'line']);
    expect(dialogTitle().textContent).toBe('登入 ToosterX');
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.querySelector('.line-login-hint-open')!.getAttribute('aria-busy')).toBe('true');
  });

  it.each(['✕', '返回鍵或 Esc'])('%s：離開，不送取消', async (how) => {
    const { chosen } = await choose();
    if (how === '✕') fireEvent.click(button('關閉'));
    else fireEvent(document.querySelector('dialog')!, new Event('cancel', { cancelable: true }));
    await expect(chosen).resolves.toEqual({ ok: true, choice: 'leave' });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(sent).toEqual(['apple']);
  });
});
