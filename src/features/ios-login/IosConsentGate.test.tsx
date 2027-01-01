import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { LocationProvider, useLocation } from 'preact-iso';

import { _resetOverlayBackForTest } from '@/core/overlay-back';
import { emit } from '@/core/events';
import { setLocale } from '@/i18n/i18n';

import { _resetIosConsentForTest, confirmedIosConsentUid } from './consent';
import { IosConsentGate } from './IosConsentGate';

// 同意框、不同意說明、全文層與撤回。
const h = vi.hoisted(() => ({ call: vi.fn(), signOut: vi.fn(), current: null as { uid: string } | null, apple: false as boolean | null, push: 'hidden' }));
vi.mock('@/data/callables', () => ({ callFn: h.call }));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ auth: { currentUser: h.current } }) }));
vi.mock('@/data/auth', () => ({ signOutAndReload: h.signOut }));
vi.mock('@/data/apple-member', () => ({ useAppleMember: () => h.apple }));
vi.mock('@/features/ios-push/IosPushSlot', () => ({ useIosPushView: () => h.push }));

const A = `U${'a'.repeat(32)}`;
const yes = { accepted: true, currentVersion: 'ios-1', latestVersion: 'ios-2', latestAccepted: true, latestDeferred: false };
const no = { accepted: false, currentVersion: 'ios-1' };
let go: (path: string) => void;

function Route(): null {
  go = useLocation().route;
  return null;
}
const view = (uid: string | null) => <LocationProvider><Route /><IosConsentGate uid={uid} /></LocationProvider>;
function mount(uid: string | null = A) {
  h.current = uid === null ? null : { uid };
  return render(view(uid));
}
const ask = () => screen.queryByRole('dialog', { name: 'iPhone App 補充說明' });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const settle = () => act(() => new Promise<void>((resolve) => { setTimeout(resolve, 20); }));
const accepts = () => h.call.mock.calls.filter(([, r]) => (r as { action: string }).action !== 'status');

/** jsdom 不會載入子頁：假裝存檔頁載入完成。 */
function loadFrame(title = 'iPhone App 補充說明（第 2 版） — ToosterX'): HTMLIFrameElement {
  const frame = document.querySelector('iframe')!;
  const doc = document.implementation.createHTMLDocument(title);
  doc.body.innerHTML = '<p>全文</p><a href="https://example.com/">外部</a>';
  Object.defineProperty(frame, 'contentDocument', { configurable: true, value: doc });
  fireEvent.load(frame);
  return frame;
}

// 小視窗用到才載入：先載好，「不跳」的測試才不會因為還沒載入就過
beforeAll(async () => { await setLocale('zh-TW'); await import('./IosLatestGate'); });
beforeEach(() => {
  _resetOverlayBackForTest();
  _resetIosConsentForTest();
  localStorage.clear();
  history.replaceState(null, '', '/');
  h.apple = false;
  h.push = 'hidden';
  h.call.mockReset().mockResolvedValue(no);
  h.signOut.mockReset().mockResolvedValue(true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('什麼時候跳', () => {
  it('沒登入：不跳、不呼叫', async () => {
    mount(null);
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(h.call).not.toHaveBeenCalled();
  });
  it('有紀錄：不跳；沒紀錄但後端說同意：不跳', async () => {
    h.call.mockResolvedValue(yes);
    mount();
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(confirmedIosConsentUid()).toBe(A);
  });
  it('斷網：不擋瀏覽，也不算已同意；恢復連線再問', async () => {
    h.call.mockRejectedValueOnce(Object.assign(new Error('internal'), { code: 'functions/internal' }));
    mount();
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(confirmedIosConsentUid()).toBeNull();
    await act(() => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(ask()).not.toBeNull());
  });
  it.each(['/account/delete', '/privacy', '/terms', '/ios-app-notice', '/ios-app-notice-1.html', '/ios-app-notice-2'])('%s：不蓋同意框；離開後才跳', async (path) => {
    history.replaceState(null, '', path);
    mount();
    await settle();
    expect(ask()).toBeNull();
    await act(() => { go('/'); });
    await waitFor(() => expect(ask()).not.toBeNull());
  });
  it('換帳號：甲的框不留給乙', async () => {
    const ui = mount();
    await waitFor(() => expect(ask()).not.toBeNull());
    h.call.mockResolvedValue(yes);
    h.current = { uid: 'U-other' };
    await act(() => { emit('auth:changed', { uid: 'U-other' }); });
    ui.rerender(view('U-other'));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(confirmedIosConsentUid()).toBe('U-other');
  });
});

describe('同意框', () => {
  const open = async () => {
    mount();
    await waitFor(() => expect(ask()).not.toBeNull());
  };
  it('沒有 ✕；Esc、返回鍵都關不掉', async () => {
    await open();
    expect(document.querySelector('#mobile-line-login-hint-modal .modal-close')).toBeNull();
    fireEvent.keyDown(button('不同意'), { key: 'Escape' });
    await act(() => { window.dispatchEvent(new PopStateEvent('popstate')); });
    await settle();
    expect(document.activeElement?.tagName, '返回鍵後焦點仍在標題').toBe('H3');
    await settle();
    expect(ask()).not.toBeNull();
    await act(() => { window.dispatchEvent(new PopStateEvent('popstate')); });
    await settle();
    expect(ask()).not.toBeNull();
  });
  it('同意成功才關框', async () => {
    await open();
    let done: (v: typeof yes) => void = () => undefined;
    h.call.mockImplementation(() => new Promise((resolve) => { done = resolve; }));
    click('同意並繼續');
    await settle();
    expect(ask()).not.toBeNull();
    expect(button('不同意').disabled).toBe(true);
    await act(async () => { done(yes); });
    await waitFor(() => expect(ask()).toBeNull(), { timeout: 3000 });
    expect(confirmedIosConsentUid()).toBe(A);
  });
  it.each([
    ['internal', '連不上伺服器，請確認網路後再試'],
    ['TRY_LATER', '目前無法儲存，請稍後再試'],
    ['RATE_LIMITED', '今天操作太多次，請明天再試'],
    ['ACCOUNT_NOT_ELIGIBLE', '帳號資料還沒準備好或正在刪除中，請稍後再試'],
    ['UNAUTHENTICATED', '登入已失效，請登出後重新登入'],
    ['weird', '沒有完成，請再試一次'],
    ['APP_CONSENT_REQUIRED', '說明已更新，請重新載入'],
  ])('%s：框留著，顯示看得懂的字', async (message, shown) => {
    await open();
    h.call.mockRejectedValue(Object.assign(new Error(message), { code: message === 'internal' ? 'functions/internal' : 'functions/x' }));
    click('同意並繼續');
    expect((await screen.findByRole('alert')).textContent).toBe(shown);
    expect(ask()).not.toBeNull();
    expect(confirmedIosConsentUid()).toBeNull();
    if (message === 'APP_CONSENT_REQUIRED') expect(button('重新載入')).toBeTruthy();
    else await waitFor(() => expect(button('同意並繼續').disabled).toBe(false));
  });
  it('同意送出中：圈持續轉（共用樣式有套到這個框）', async () => {
    await open();
    h.call.mockImplementation(() => new Promise(() => undefined));
    click('同意並繼續');
    await waitFor(() => expect(document.querySelector('.ios-consent-box.action-ring-spin .is-collapsed .signup-ring-arc')).not.toBeNull());
  });
  it('看完整說明：開一層全文，沒有撤回；關掉回同意框', async () => {
    await open();
    click('看完整說明');
    const frame = loadFrame();
    expect(frame.getAttribute('src')).toBe('/ios-app-notice-2');
    expect(screen.queryByRole('button', { name: '撤回同意' })).toBeNull();
    expect(frame.contentDocument!.querySelector('a')!.getAttribute('target')).toBe('_blank');
    fireEvent.click(document.querySelector('.ios-notice .ui-modal__close')!);
    expect(document.querySelector('iframe')).toBeNull();
    expect(ask()).not.toBeNull();
  });
  it('讀到別的頁面：顯示讀不到，可再試', async () => {
    await open();
    click('看完整說明');
    loadFrame('ToosterX');
    expect(screen.getByRole('alert').textContent).toBe('讀不到說明，請確認網路後再試');
    click('再試一次');
    loadFrame();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('焦點', () => {
  const heading = () => document.querySelector<HTMLElement>('#mobile-line-login-hint-modal h3')!;
  const inBox = () => document.querySelector('dialog.ios-consent-box')!.contains(document.activeElement);

  it('打開時在標題上，不落在任何控制項；對話框名稱仍在', async () => {
    mount();
    await waitFor(() => expect(ask()).not.toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(heading()));
    expect(heading().tabIndex).toBe(-1);
  });
  it('換到不同意畫面也在標題上', async () => {
    mount();
    await waitFor(() => expect(ask()).not.toBeNull());
    click('不同意');
    await waitFor(() => expect(document.activeElement?.textContent).toBe('不同意就會登出'));
    expect(inBox()).toBe(true);
  });
  it('焦點不跑出框：標題按 Shift+Tab 到最後一顆，再按 Tab 回第一顆', async () => {
    mount();
    await waitFor(() => expect(ask()).not.toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(heading()));
    expect(fireEvent.keyDown(heading(), { key: 'Tab', shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(button('不同意'));
    expect(fireEvent.keyDown(button('不同意'), { key: 'Tab' })).toBe(false);
    // jsdom 不套樣式，藏起來的 ✕ 也算得到；真正的順序在瀏覽器核
    expect(inBox()).toBe(true);
    expect(document.activeElement).not.toBe(button('不同意'));
  });
  it('全文層打開時焦點在框本身，Tab 到關閉鈕', async () => {
    mount();
    await waitFor(() => expect(ask()).not.toBeNull());
    click('看完整說明');
    const panel = document.querySelector<HTMLElement>('.ios-notice > .ui-modal__panel')!;
    await waitFor(() => expect(document.activeElement).toBe(panel));
    fireEvent.keyDown(panel, { key: 'Tab' });
    expect(document.activeElement).toBe(panel.querySelector('.ui-modal__close'));
  });
});

describe('不同意', () => {
  const decline = async (uid = A) => {
    mount(uid);
    await waitFor(() => expect(ask()).not.toBeNull());
    click('不同意');
  };
  it('按不同意：送出開團接續作廢', async () => {
    let n = 0;
    const listener = (): void => { n += 1; };
    window.addEventListener('fcb:create-void', listener);
    await decline();
    expect(n).toBe(1);
    window.removeEventListener('fcb:create-void', listener);
  });
  it('說明畫面三個選擇；回去看說明', async () => {
    await decline();
    expect(screen.getByRole('dialog', { name: '不同意就會登出' }).textContent).toContain('網站和 LINE 照常可以登入。');
    for (const name of ['回去看說明', '登出', '刪除帳號']) expect(button(name).disabled).toBe(false);
    click('回去看說明');
    expect(ask()).not.toBeNull();
  });
  it('Apple 會員（代號格式和 LINE 會員一樣）：不提 LINE', async () => {
    h.apple = true;
    await decline();
    const said = screen.getByRole('dialog').textContent;
    expect(said).toContain('日後同意，就能再登入。');
    expect(said).not.toContain('LINE');
  });
  it('還不知道是哪一種會員：兩句都不寫，按鈕照常', async () => {
    h.apple = null;
    await decline();
    const said = screen.getByRole('dialog').textContent;
    expect(said).not.toContain('LINE');
    expect(said).not.toContain('日後同意');
    expect(button('登出').disabled).toBe(false);
  });
  it('登出：不記撤回；進行中有轉圈且不能重按', async () => {
    await decline();
    h.signOut.mockReturnValue(new Promise(() => undefined));
    click('登出');
    await waitFor(() => expect(h.signOut).toHaveBeenCalledTimes(1));
    expect(button('登出').disabled).toBe(true);
    expect(button('登出').querySelector('.busy-spinner')).not.toBeNull();
    expect(accepts()).toEqual([]);
  });
  it('刪除帳號：去刪除頁、不蓋框；離開再跳', async () => {
    await decline();
    click('刪除帳號');
    await waitFor(() => expect(location.pathname).toBe('/account/delete'));
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(() => { go('/'); });
    await waitFor(() => expect(ask()).not.toBeNull());
  });
});

describe('撤回', () => {
  /** 側邊選單的連結（靜態頁那張卡加的）在 App 內改開這一層。 */
  async function openFromLink() {
    h.call.mockResolvedValue(yes);
    mount();
    await settle();
    const link = document.body.appendChild(Object.assign(document.createElement('a'), { href: '/ios-app-notice', textContent: '補充說明' }));
    const own = vi.fn();
    link.addEventListener('click', own);
    await act(() => { fireEvent.click(link); });
    link.remove();
    expect(own).not.toHaveBeenCalled();
    loadFrame();
    click('撤回同意');
  }
  it('先出現同一個說明畫面；按登出才記撤回，再登出', async () => {
    await openFromLink();
    expect(screen.getByRole('dialog', { name: '不同意就會登出' })).toBeTruthy();
    expect(accepts()).toEqual([]);
    const order: string[] = [];
    h.call.mockImplementation(async () => { order.push('withdraw'); return no; });
    h.signOut.mockImplementation(async () => { order.push('signOut'); return true; });
    click('登出');
    await waitFor(() => expect(order).toEqual(['withdraw', 'signOut']));
    expect(confirmedIosConsentUid()).toBeNull();
    expect(localStorage.getItem('toosterx:auth:ios-consent')).toBeNull();
  });
  it('撤回失敗：不登出，顯示原因', async () => {
    await openFromLink();
    h.call.mockRejectedValue(Object.assign(new Error('TRY_LATER'), { code: 'functions/unavailable' }));
    click('登出');
    expect((await screen.findByRole('alert')).textContent).toBe('目前無法儲存，請稍後再試');
    expect(h.signOut).not.toHaveBeenCalled();
    expect(confirmedIosConsentUid()).toBe(A);
  });
  it('回去看說明：回到全文，沒有撤回任何東西', async () => {
    await openFromLink();
    click('回去看說明');
    expect(document.querySelector('iframe')).not.toBeNull();
    expect(accepts()).toEqual([]);
  });
});

describe('新版說明的小視窗', () => {
  const old = { ...yes, latestAccepted: false, latestAsk: true };
  const more = () => screen.queryByRole('dialog', { name: '私訊和站內信也能跳通知了' });
  const begin = async (push: string, path = '/') => {
    h.push = push;
    h.call.mockResolvedValue(old);
    history.replaceState(null, '', path);
    mount();
    await settle();
  };
  it.each(['hidden', 'off', 'blocked'])('手機通知 %s：不跳', async (push) => {
    await begin(push);
    expect(more()).toBeNull();
  });
  it.each(['/events/new', '/create-event', '/events/abc', '/profile/edit', '/terms'])('%s：不跳，回首頁才跳', async (path) => {
    await begin('on', path);
    expect(more()).toBeNull();
    await act(() => { go('/'); });
    await waitFor(() => expect(more()).not.toBeNull());
  });
  it('已同意新版：不跳', async () => {
    h.push = 'on';
    h.call.mockResolvedValue(yes);
    mount();
    await settle();
    expect(more()).toBeNull();
  });
  it('站內信和私訊推播沒有都開：不跳', async () => {
    h.push = 'on';
    h.call.mockResolvedValue({ ...old, latestAsk: false });
    mount();
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('先不要：送一次就收起，仍算已同意', async () => {
    await begin('on');
    await waitFor(() => expect(more()).not.toBeNull());
    click('先不要');
    await settle();
    expect(more()).toBeNull();
    expect(accepts().map(([, r]) => r)).toEqual([{ action: 'later', version: 'ios-2' }]);
    expect(confirmedIosConsentUid()).toBe(A);
  });
  it('同意並開啟：送新版後收起', async () => {
    await begin('on');
    await waitFor(() => expect(more()).not.toBeNull());
    h.call.mockResolvedValue(yes);
    click('同意並開啟');
    await waitFor(() => expect(more()).toBeNull(), { timeout: 5000 });
    expect(accepts().map(([, r]) => r)).toEqual([{ action: 'accept', version: 'ios-2' }]);
  });
  it('Esc 收起：不算回答，7 天內不再跳，滿 7 天再問', async () => {
    await begin('on');
    await waitFor(() => expect(more()).not.toBeNull());
    fireEvent.keyDown(more()!, { key: 'Escape' });
    await settle();
    expect(more()).toBeNull();
    expect(accepts()).toEqual([]);
    const reopen = async (days: number) => {
      cleanup();
      _resetOverlayBackForTest();
      _resetIosConsentForTest();
      vi.spyOn(Date, 'now').mockReturnValue(start + days * 86_400_000);
      mount();
      await settle();
    };
    const start = Date.now();
    await reopen(6.9);
    expect(more()).toBeNull();
    await reopen(7.1);
    await waitFor(() => expect(more()).not.toBeNull());
  });
});
