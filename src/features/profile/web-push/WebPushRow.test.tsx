import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';

vi.mock('@/ui/Toast', () => ({ toast: { show: vi.fn() } }));
const qaState = vi.hoisted(() => ({ value: { persona: 'memberA', agent: null } as unknown }));
vi.mock('@/features/qa-login/data/qa-session', () => ({
  useQaSession: (uid: string | null) => (uid === null ? null : qaState.value),
}));
vi.mock('@/data/liff-init', () => ({ getReadyLiff: vi.fn(() => null) }));
vi.mock('@/ui/SideDrawer', () => ({
  PwaModals: ({ step }: { step: string }) => <div data-testid="pwa-modal" data-step={step} />,
}));

import { getReadyLiff } from '@/data/liff-init';
import { setLocale } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';
import { WEB_PUSH_VAPID_KEY_ID } from './config';
import { _resetWebPushFlowsForTest, _setWebPushDepsForTest } from './flows';
import { _resetWebPushDictForTest } from './i18n';
import { clearWebPushRecord, hash32, writeWebPushRecord } from './store';
import { fakeWorld, trackedSub, type FakeWorld } from './test-fakes';
import { WebPushRow, withOpenExternalBrowser, type WebPushReport } from './WebPushRow';
import { _setDeferredInstallPromptForTest, type BeforeInstallPromptEvent } from '@/features/pwa/pwa-install';
import { WebPushCallError } from './wp-callables';

const EP = 'https://fcm.googleapis.com/fcm/send/a';

function use(world: FakeWorld): FakeWorld {
  _setWebPushDepsForTest(world.deps);
  return world;
}

async function seedOn(world: FakeWorld, uid = 'u1'): Promise<void> {
  trackedSub(world, EP);
  writeWebPushRecord({ v: 1, uidHash: await hash32(uid), endpointHash: await hash32(EP), keyId: WEB_PUSH_VAPID_KEY_ID, reportedAt: world.state.now });
}

function stateOf(c: Element): string | null {
  return c.querySelector('.wp-block')?.getAttribute('data-wp-state') ?? null;
}

function openOf(c: Element): HTMLButtonElement {
  return c.querySelector('.wp-row .wp-open') as HTMLButtonElement;
}

/** 推播頁籤重設計：已開啟時橫幅收起，狀態改由 onReport 回報。 */
function reporter(): { fn: (r: WebPushReport | null) => void; last: () => WebPushReport | null } {
  let last: WebPushReport | null = null;
  return { fn: (r) => { last = r; }, last: () => last };
}

function sheetOf(): HTMLElement | null {
  return document.querySelector('.wp-sheet');
}

beforeEach(async () => {
  clearWebPushRecord();
  _resetWebPushFlowsForTest();
  _resetWebPushDictForTest();
  qaState.value = { persona: 'memberA', agent: null };
  vi.mocked(toast.show).mockClear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await setLocale('zh-TW');
});

afterEach(() => {
  cleanup();
  _setWebPushDepsForTest(null);
  _setDeferredInstallPromptForTest(null);
  vi.restoreAllMocks();
});

describe('U 推播列', () => {
  it('C 讀取中 → O 可開啟（DOM：.wp-block > .line-notify-row.wp-row ＋ .wp-sep；右側「開啟」按鈕）', async () => {
    use(fakeWorld());
    const { container } = render(<WebPushRow uid="u1" env="capable" iosStandalone={false} uiPublic={false} />);
    expect(container.querySelector('.wp-spin[role="status"]')).not.toBeNull();
    await waitFor(() => expect(stateOf(container)).toBe('off'));
    const row = container.querySelector('.wp-block > .line-notify-row.wp-row')!;
    expect(row.textContent).toContain('開啟電腦通知');
    expect(row.querySelector('.line-notify-sub')?.textContent).toBe('報名結果、候補遞補即時跳出');
    expect(openOf(container).textContent).toBe('開啟');
    expect(container.querySelector('.wp-row input[type="checkbox"]')).toBeNull();
    expect(container.querySelector('.wp-block + .wp-sep')).not.toBeNull();
  });

  it('手機／平板（WebPushSlot 傳 mobile）寫「開啟手機通知」；電腦寫「開啟電腦通知」', async () => {
    use(fakeWorld());
    const { container, rerender } = render(<WebPushRow uid="u1" env="capable" iosStandalone={false} uiPublic={false} mobile />);
    await waitFor(() => expect(stateOf(container)).toBe('off'));
    expect(container.querySelector('.wp-row')?.textContent).toContain('開啟手機通知');
    rerender(<WebPushRow uid="u1" env="capable" iosStandalone={false} uiPublic={false} mobile={false} />);
    expect(container.querySelector('.wp-row')?.textContent).toContain('開啟電腦通知');
  });

  it('按「開啟」：同步詢問權限 → S（轉圈）→ 橫幅收起、回報 on＋開啟提示；沒有安裝事件就不出面板', async () => {
    const w = use(fakeWorld());
    const rep = reporter();
    const { container } = render(<WebPushRow uid="u1" env="capable" iosStandalone={false} uiPublic={false} onReport={rep.fn} />);
    await waitFor(() => expect(stateOf(container)).toBe('off'));
    expect(rep.last()).toMatchObject({ on: false, busy: false });
    let syncCalls: string[] = [];
    act(() => {
      fireEvent.click(openOf(container));
      syncCalls = [...w.calls];
    });
    expect(syncCalls).toContain('requestPermission');
    expect(stateOf(container)).toBe('sending');
    expect(container.querySelector('.wp-row .wp-spin')).not.toBeNull();
    await waitFor(() => expect(rep.last()?.on).toBe(true));
    expect(container.querySelector('.wp-block')).toBeNull();
    expect(toast.show).toHaveBeenCalledWith({ message: '已開啟手機／電腦通知' });
    expect(sheetOf()).toBeNull();
  });

  it('開啟成功且有安裝事件：出「開啟通知」面板，第二次點擊才 prompt()，用過就清；略過只關面板', async () => {
    use(fakeWorld());
    const prompt = vi.fn(() => Promise.resolve());
    const ev = { prompt, userChoice: Promise.resolve({ outcome: 'accepted', platform: 'web' }) } as unknown as BeforeInstallPromptEvent;
    _setDeferredInstallPromptForTest(ev);
    const { container } = render(<WebPushRow uid="u1" env="capable" iosStandalone={false} uiPublic={false} />);
    await waitFor(() => expect(stateOf(container)).toBe('off'));
    fireEvent.click(openOf(container));
    await waitFor(() => expect(sheetOf()).not.toBeNull());
    expect(prompt).not.toHaveBeenCalled();
    expect(sheetOf()!.textContent).toContain('允許通知');
    // 面板已打勾「允許通知」，不再跳「已開啟」提示（會蓋住第二步）。
    expect(toast.show).not.toHaveBeenCalled();
    fireEvent.click(sheetOf()!.querySelector('.wp-step-b')!);
    expect(prompt).toHaveBeenCalledTimes(1);
    const { getDeferredInstallPrompt } = await import('@/features/pwa/pwa-install');
    expect(getDeferredInstallPrompt()).toBeNull();
    await waitFor(() => expect(sheetOf()).toBeNull());
  });

  it('已經是主畫面 App：即使有安裝事件也不出面板，改跳開啟提示', async () => {
    use(fakeWorld());
    const prompt = vi.fn(() => Promise.resolve());
    _setDeferredInstallPromptForTest({ prompt, userChoice: Promise.resolve({ outcome: 'accepted', platform: 'web' }) } as unknown as BeforeInstallPromptEvent);
    const mm = vi.fn((q: string) => ({ matches: q.includes('standalone'), media: q, addEventListener() {}, removeEventListener() {} }));
    const orig = window.matchMedia;
    window.matchMedia = mm as unknown as typeof window.matchMedia;
    try {
      const { container } = render(<WebPushRow uid="u1" env="capable" iosStandalone={false} uiPublic={false} />);
      await waitFor(() => expect(stateOf(container)).toBe('off'));
      fireEvent.click(openOf(container));
      await waitFor(() => expect(toast.show).toHaveBeenCalledWith({ message: '已開啟手機／電腦通知' }));
      expect(sheetOf()).toBeNull();
      expect(prompt).not.toHaveBeenCalled();
    } finally {
      window.matchMedia = orig;
    }
  });

  it('面板開著時安裝事件被首頁浮球用掉：按安裝不呼叫 prompt()，只關面板', async () => {
    use(fakeWorld());
    const prompt = vi.fn(() => Promise.resolve());
    _setDeferredInstallPromptForTest({ prompt, userChoice: Promise.resolve({ outcome: 'accepted', platform: 'web' }) } as unknown as BeforeInstallPromptEvent);
    const { container } = render(<WebPushRow uid="u1" env="capable" iosStandalone={false} uiPublic={false} />);
    await waitFor(() => expect(stateOf(container)).toBe('off'));
    fireEvent.click(openOf(container));
    await waitFor(() => expect(sheetOf()).not.toBeNull());
    const { clearDeferredInstallPrompt } = await import('@/features/pwa/pwa-install');
    clearDeferredInstallPrompt();
    fireEvent.click(sheetOf()!.querySelector('.wp-step-b')!);
    expect(prompt).not.toHaveBeenCalled();
    await waitFor(() => expect(sheetOf()).toBeNull());
  });

  it('安裝面板第一步「允許通知」只有打勾，不再重複「已完成」', async () => {
    use(fakeWorld());
    _setDeferredInstallPromptForTest({ prompt: vi.fn(() => Promise.resolve()), userChoice: Promise.resolve({ outcome: 'accepted', platform: 'web' }) } as unknown as BeforeInstallPromptEvent);
    const { container } = render(<WebPushRow uid="u1" env="capable" iosStandalone={false} uiPublic={false} />);
    await waitFor(() => expect(stateOf(container)).toBe('off'));
    fireEvent.click(openOf(container));
    await waitFor(() => expect(sheetOf()).not.toBeNull());
    expect(sheetOf()!.textContent).not.toContain('已完成');
  });

  it('回報的 disable 只在開著時關；關著時呼叫不會變成開啟', async () => {
    const w = use(fakeWorld());
    const rep = reporter();
    render(<WebPushRow uid="u1" env="capable" iosStandalone={false} uiPublic={false} onReport={rep.fn} />);
    await waitFor(() => expect(rep.last()).toMatchObject({ on: false, busy: false }));
    act(() => { rep.last()!.disable(); });
    expect(w.calls).not.toContain('requestPermission');
    expect(rep.last()?.busy).toBe(false);
  });

  it('展開時不詢問權限', async () => {
    const w = use(fakeWorld());
    const { container } = render(<WebPushRow uid="u1" env="capable" iosStandalone={false} uiPublic={false} />);
    await waitFor(() => expect(stateOf(container)).toBe('off'));
    expect(w.calls).not.toContain('requestPermission');
  });

  it('N → 關閉（回報的 disable）→ O＋關閉提示；失敗 → O＋失敗提示；封鎖 → B 無提示', async () => {
    const w = use(fakeWorld({ permission: 'granted' }));
    await seedOn(w);
    const rep = reporter();
    const { container } = render(<WebPushRow uid="u1" env="capable" iosStandalone={false} uiPublic={false} onReport={rep.fn} />);
    await waitFor(() => expect(rep.last()?.on).toBe(true));
    act(() => {
      rep.last()!.disable();
    });
    await waitFor(() => expect(stateOf(container)).toBe('off'));
    expect(toast.show).toHaveBeenCalledWith({ message: '已關閉手機／電腦通知' });

    w.state.registerError = new WebPushCallError('internal');
    fireEvent.click(openOf(container));
    await waitFor(() => expect(toast.show).toHaveBeenCalledWith({ message: '開啟失敗，請稍後再試', tone: 'error' }));
    expect(stateOf(container)).toBe('off');

    cleanup();
    vi.mocked(toast.show).mockClear();
    use(fakeWorld({ answer: 'denied' }));
    const r = render(<WebPushRow uid="u1" env="capable" iosStandalone={false} uiPublic={false} />);
    await waitFor(() => expect(stateOf(r.container)).toBe('off'));
    fireEvent.click(openOf(r.container));
    await waitFor(() => expect(stateOf(r.container)).toBe('blocked'));
    expect(toast.show).not.toHaveBeenCalled();
  });

  it('B 已封鎖：標籤＋警示步驟（瀏覽器／iPhone）；回前景重查 → O', async () => {
    const w = use(fakeWorld({ permission: 'denied' }));
    const { container } = render(<WebPushRow uid="u1" env="capable" iosStandalone={false} uiPublic={false} />);
    await waitFor(() => expect(stateOf(container)).toBe('blocked'));
    expect(container.querySelector('.wp-row .line-notify-status.unbound')?.textContent).toBe('已封鎖');
    expect(container.querySelector('.line-notify-hint.wp-hint.warn > span')?.textContent).toBe('網址列左側圖示 → 通知 → 允許');
    expect(openOf(container)).toBeNull();
    w.state.permission = 'default';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    // effect 在繪製後才掛監聽：每次重試都送一次回前景事件。
    await waitFor(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      expect(stateOf(container)).toBe('off');
    });
    cleanup();
    use(fakeWorld({ permission: 'denied' }));
    const ios = render(<WebPushRow uid="u1" env="capable" iosStandalone uiPublic={false} />);
    await waitFor(() => expect(stateOf(ios.container)).toBe('blocked'));
    expect(ios.container.querySelector('.wp-hint.warn > span')?.textContent).toBe('設定 → 通知 → ToosterX → 允許');
  });

  it('L1／L2：按「開啟」出選項面板；用外部瀏覽器同步開啟（Mini App 走 liff.openWindow）；未綁定才有「改收 LINE 通知」', () => {
    use(fakeWorld());
    const assign = vi.fn();
    const loc = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { ...loc, href: 'https://toosterx.com/profile#x', assign } });
    try {
      const bind = vi.fn();
      const a = render(<WebPushRow uid="u1" env="line-android" iosStandalone={false} uiPublic={false} onBindLine={bind} />);
      expect(a.container.querySelector('.wp-row .line-notify-sub')?.textContent).toBe('LINE 裡收不到通知');
      fireEvent.click(openOf(a.container));
      const opts = sheetOf()!.querySelectorAll('.wp-opt');
      expect(opts).toHaveLength(2);
      expect(opts[0]!.classList.contains('is-rec')).toBe(true);
      expect(opts[0]!.textContent).toContain('用 Chrome 開啟');
      fireEvent.click(opts[0]!);
      expect(assign).toHaveBeenCalledWith('https://toosterx.com/profile?openExternalBrowser=1#x');
      fireEvent.click(openOf(a.container));
      fireEvent.click(sheetOf()!.querySelectorAll('.wp-opt')[1]!);
      expect(bind).toHaveBeenCalledTimes(1);
      cleanup();
      const openWindow = vi.fn();
      vi.mocked(getReadyLiff).mockReturnValue({ isInClient: () => true, openWindow } as never);
      const b = render(<WebPushRow uid="u1" env="line-ios" iosStandalone={false} uiPublic={false} />);
      fireEvent.click(openOf(b.container));
      const ib = sheetOf()!.querySelectorAll('.wp-opt');
      expect(ib).toHaveLength(1);
      expect(ib[0]!.textContent).toContain('用 Safari 開啟');
      fireEvent.click(ib[0]!);
      expect(openWindow).toHaveBeenCalledWith({ url: 'https://toosterx.com/profile#x', external: true });
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: loc });
      vi.mocked(getReadyLiff).mockReturnValue(null);
    }
    expect(withOpenExternalBrowser('https://a.com/p?x=1')).toBe('https://a.com/p?x=1&openExternalBrowser=1');
  });

  it('I：按「開啟」出三步驟面板，「圖解」開既有 iPhone 安裝教學（PwaModals ios）', async () => {
    use(fakeWorld());
    const { container, findByTestId } = render(<WebPushRow uid="u1" env="ios-home" iosStandalone={false} uiPublic={false} />);
    fireEvent.click(openOf(container));
    expect(sheetOf()!.querySelectorAll('.wp-steps > li')).toHaveLength(3);
    fireEvent.click(sheetOf()!.querySelector('.wp-step-b.is-ghost')!);
    expect((await findByTestId('pwa-modal')).getAttribute('data-step')).toBe('ios');
  });

  it('H：沒有 SW 註冊 → 不畫（連分隔線也沒有）', async () => {
    use(fakeWorld({ hasRegistration: false }));
    const { container } = render(<WebPushRow uid="u1" env="capable" iosStandalone={false} uiPublic={false} />);
    await waitFor(() => expect(container.querySelector('.wp-spin')).toBeNull());
    expect(container.innerHTML).toBe('');
  });

  it('Q5：不是 QA 帳號 → 不畫；開通前 QA 判斷中 → 也不畫（不放空白，審查 P2-2）；開通後判斷中才放等高空白', () => {
    use(fakeWorld());
    qaState.value = null;
    const a = render(<WebPushRow uid="u1" env="line-android" iosStandalone={false} uiPublic={false} />);
    expect(a.container.innerHTML).toBe('');
    cleanup();
    qaState.value = undefined;
    const b = render(<WebPushRow uid="u1" env="line-android" iosStandalone={false} uiPublic={false} />);
    expect(b.container.innerHTML).toBe('');
    cleanup();
    const c = render(<WebPushRow uid="u1" env="line-android" iosStandalone={false} uiPublic />);
    expect(c.container.querySelector('.wp-row')).not.toBeNull();
  });

  it('L-43：uid 換人 → 重設並重查（舊 uid 的結果丟棄）', async () => {
    const w = use(fakeWorld({ permission: 'granted' }));
    await seedOn(w, 'u1');
    const rep = reporter();
    const { container, rerender } = render(<WebPushRow uid="u1" env="capable" iosStandalone={false} uiPublic={false} onReport={rep.fn} />);
    await waitFor(() => expect(rep.last()?.on).toBe(true));
    rerender(<WebPushRow uid="u2" env="capable" iosStandalone={false} uiPublic={false} onReport={rep.fn} />);
    await waitFor(() => expect(stateOf(container)).toBe('off'));
    expect(rep.last()?.on).toBe(false);
  });

  it('未開啟各狀態都是橫幅 .wp-c.is-banner；已開啟（含關閉送出中）橫幅收起、回報 busy；鈴鐺圖示不給讀屏', async () => {
    const banner = (c: Element): boolean => !!c.querySelector('.wp-block.wp-c.is-banner');
    const w = use(fakeWorld());
    const rep = reporter();
    const a = render(<WebPushRow uid="u1" env="capable" iosStandalone={false} uiPublic={false} onReport={rep.fn} />);
    expect(stateOf(a.container)).toBe('loading');
    expect(banner(a.container)).toBe(true);
    await waitFor(() => expect(stateOf(a.container)).toBe('off'));
    const icon = a.container.querySelector('.wp-block > .wp-c-icon')!;
    expect(icon.getAttribute('aria-hidden')).toBe('true');
    expect(a.container.querySelector('.wp-block > .wp-c-icon + .line-notify-row.wp-row')).not.toBeNull();
    act(() => {
      fireEvent.click(openOf(a.container));
    });
    expect(stateOf(a.container)).toBe('sending');
    expect(banner(a.container)).toBe(true);
    await waitFor(() => expect(rep.last()?.on).toBe(true));
    expect(banner(a.container)).toBe(false);
    // 關閉送出中：仍算已開啟（不先跳回橫幅），回報 busy。
    w.deps.unregister = () => new Promise<never>(() => {});
    act(() => {
      rep.last()!.disable();
    });
    expect(banner(a.container)).toBe(false);
    expect(rep.last()).toMatchObject({ on: true, busy: true });
    cleanup();
    expect(rep.last()).toBeNull();

    use(fakeWorld({ permission: 'denied' }));
    const b = render(<WebPushRow uid="u1" env="capable" iosStandalone={false} uiPublic={false} />);
    await waitFor(() => expect(stateOf(b.container)).toBe('blocked'));
    expect(banner(b.container)).toBe(true);
    expect(b.container.querySelector('.wp-c.is-banner > .wp-hint.warn')).not.toBeNull();
    cleanup();

    for (const env of ['line-android', 'line-ios', 'ios-home'] as const) {
      const r = render(<WebPushRow uid="u1" env={env} iosStandalone={false} uiPublic={false} />);
      expect(banner(r.container)).toBe(true);
      expect(openOf(r.container)).not.toBeNull();
      cleanup();
    }
  });

  it('語系切換只換字（外語按需載入）', async () => {
    use(fakeWorld());
    const { container } = render(<WebPushRow uid="u1" env="ios-home" iosStandalone={false} uiPublic={false} />);
    await act(async () => {
      await setLocale('en');
    });
    await waitFor(() => expect(openOf(container)?.textContent).toBe('Turn on'));
    expect(container.querySelector('.wp-row')?.textContent).toContain('Phone alerts');
    await act(async () => {
      await setLocale('zh-TW');
    });
  });
});
