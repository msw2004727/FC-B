import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { IosPushView } from './state';
import { installFakeApp, removeFakeApp } from './testkit';

const h = vi.hoisted(() => ({
  view: 'off' as string, askable: true, busy: false, result: 'on' as string, confirm: true,
  enable: vi.fn(), disable: vi.fn(), settings: vi.fn(), want: vi.fn(), toast: vi.fn(),
  loaded: 0, bridge: 0, features: ['push'] as string[],
}));
vi.mock('./state', () => {
  h.loaded += 1;
  return {
    iosPushView: () => h.view as IosPushView,
    iosPushAskable: () => h.askable,
    iosPushBusy: () => h.busy,
    subscribeIosPush: () => () => undefined,
    wantIosPush: h.want,
    enableIosPush: h.enable,
    disableIosPush: h.disable,
    openIosPushSettings: h.settings,
  };
});
// 只有 App 通道模組會載入它，用來看通道模組有沒有被下載
vi.mock('@/data/auth', () => { h.bridge += 1; return { getLastKnownAuthUid: () => undefined }; });
vi.mock('@/ui/Toast', () => ({ toast: { show: h.toast } }));
vi.mock('@/ui/AppConfirm', () => ({ appConfirm: async () => h.confirm }));

const channel = (on: boolean): void => {
  if (on) installFakeApp(h.features);
  else removeFakeApp();
};
const slots = () => import('./IosPushSlot');

beforeEach(() => {
  vi.resetModules();
  Object.assign(h, { view: 'off', askable: true, busy: false, confirm: true, loaded: 0, bridge: 0, features: ['push'] });
  for (const fn of [h.enable, h.disable, h.settings, h.want, h.toast]) fn.mockReset();
  h.enable.mockImplementation(async () => h.result);
  h.disable.mockResolvedValue('off');
  h.settings.mockResolvedValue(true);
  h.want.mockResolvedValue(undefined);
  h.result = 'on';
  channel(true);
});
afterEach(() => {
  cleanup();
  channel(false);
});

describe('入口', () => {
  const all = async () => {
    const s = await slots();
    const page = render(<><s.IosPushPromptSlot uid="U-jia" waitlisted /><s.IosPushBannerSlot uid="U-jia" /><s.IosPushDeviceSlot uid="U-jia" /></>);
    // 第一次載入通道模組要一點時間，太早看會把「有下載」看成沒有
    await act(async () => { await new Promise((r) => setTimeout(r, 1500)); });
    return { page, asked: await s.willAskIosPush('U-jia') };
  };

  it('瀏覽器、LINE、Android、舊版 App（沒有通道）：不畫、不下載', async () => {
    channel(false);
    const { page, asked } = await all();
    expect([page.container.innerHTML, h.loaded, h.bridge, asked]).toEqual(['', 0, 0, false]);
  });

  it('App 沒有 push 功能：不畫、不下載', async () => {
    h.features = ['account'];
    channel(true);
    const { page, asked } = await all();
    expect([page.container.innerHTML, h.loaded, asked]).toEqual(['', 0, false]);
  });

  it('有 push 功能：下載並顯示', async () => {
    const { page, asked } = await all();
    await waitFor(() => expect(page.container.querySelectorAll('.ios-push-prompt, .ios-push-banner')).toHaveLength(2));
    expect(asked).toBe(true);
    expect(h.want).toHaveBeenCalledWith('U-jia');
  });

  it('沒有開放：不畫', async () => {
    h.view = 'hidden';
    h.askable = false;
    const { page, asked } = await all();
    expect([page.container.innerHTML, asked]).toEqual(['', false]);
  });
});

describe('活動頁那一列', () => {
  const show = async (waitlisted = true) => {
    const { default: Prompt } = await import('./IosPushPrompt');
    return render(<Prompt uid="U-jia" waitlisted={waitlisted} />);
  };

  it('說明網頁與電腦通知會停；正取不寫候補', async () => {
    expect((await show()).container.textContent).toBe('開啟手機通知候補遞補、活動異動即時跳出開啟後，網頁與電腦通知會停開啟');
    cleanup();
    expect((await show(false)).container.textContent).not.toContain('候補');
  });

  it('不按就不問；按了才開啟', async () => {
    const page = await show();
    expect(h.enable).not.toHaveBeenCalled();
    fireEvent.click(page.getByRole('button', { name: '開啟' }));
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith({ message: '已開啟手機通知' }));
    expect(h.enable).toHaveBeenCalledWith('U-jia');
  });

  it.each([['failed', 1], ['blocked', 0], ['stale', 0]])('結果 %s：提示 %i 次', async (result, times) => {
    h.result = result;
    fireEvent.click((await show()).getByRole('button', { name: '開啟' }));
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(h.toast).toHaveBeenCalledTimes(times);
  });
});

describe('個人頁', () => {
  const show = async (onChange?: (on: boolean) => void) => {
    const [{ default: Banner }, { default: Device }] = await Promise.all([import('./IosPushBanner'), import('./IosPushDevice')]);
    return render(<><Banner uid="U-jia" onChange={onChange} /><Device uid="U-jia" /></>);
  };

  it('沒開：只有橫幅，寫明網頁與電腦通知會停', async () => {
    const page = await show();
    expect(page.container.querySelector('.ios-push-device')).toBeNull();
    expect(page.getByText('開啟後，網頁與電腦通知會停')).toBeTruthy();
  });

  it('被系統封鎖：前往設定，沒有開啟鈕', async () => {
    h.view = 'blocked';
    const page = await show();
    expect(page.queryByRole('button', { name: '開啟' })).toBeNull();
    fireEvent.click(page.getByRole('button', { name: '前往設定' }));
    expect(h.settings).toHaveBeenCalledWith('U-jia');
  });

  it('已開：橫幅收起、回報已開啟；按「⋯」確認後才關', async () => {
    h.view = 'on';
    const onChange = vi.fn();
    const page = await show(onChange);
    expect(page.container.querySelector('.ios-push-banner')).toBeNull();
    expect(onChange).toHaveBeenLastCalledWith(true);
    expect(page.getByText('網頁與電腦通知已停')).toBeTruthy();
    fireEvent.click(page.getByRole('button', { name: '更多' }));
    h.confirm = false;
    fireEvent.click(page.getByRole('button', { name: '關閉這台裝置的通知' }));
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(h.disable).not.toHaveBeenCalled();
    h.confirm = true;
    fireEvent.click(page.getByRole('button', { name: '關閉這台裝置的通知' }));
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith({ message: '已關閉手機通知' }));
  });
});
