import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { IosPushView } from './state';
import { deferred, installFakeApp, removeFakeApp } from './testkit';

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

describe('新版同意格', () => {
  const showCell = async () => {
    const { IosLatestCellSlot } = await slots();

    return render(
      <IosLatestCellSlot
        uid="U-jia"
        label="私訊"
        openText="開啟"
        toggle={<input type="checkbox" aria-label="App 私訊" checked />}
        missing={
          <span class="pn-none">
            <span aria-hidden="true">—</span>
            <span class="pn-sr">沒有 App 通知</span>
          </span>
        }
      />,
    );
  };

  afterEach(() => {
    vi.doUnmock('./IosLatestCell');
    vi.doUnmock('@/features/ios-login/consent');
  });

  it('一般瀏覽器不載入新版同意元件、ios-consent 或 App 通道', async () => {
    channel(false);

    const cellLoaded = vi.fn();
    const consentLoaded = vi.fn();

    vi.doMock('./IosLatestCell', async () => {
      cellLoaded();
      return await vi.importActual<typeof import('./IosLatestCell')>('./IosLatestCell');
    });

    vi.doMock('@/features/ios-login/consent', () => {
      consentLoaded();
      return {
        getIosConsentLatest: () => 'yes',
        subscribeIosConsent: () => () => undefined,
        askIosLatest: vi.fn(),
      };
    });

    const page = await showCell();

    await act(async () => {
      await vi.dynamicImportSettled();
    });

    expect(cellLoaded).not.toHaveBeenCalled();
    expect(consentLoaded).not.toHaveBeenCalled();
    expect(h.bridge).toBe(0);
    expect(page.container.querySelector('input, button')).toBeNull();

    page.unmount();

    // 同一組監測在有通道時必須能偵測真正的載入。
    channel(true);
    const ios = await showCell();
    await waitFor(() => expect(ios.getByRole('checkbox', { name: 'App 私訊' })).toBeTruthy());

    expect(cellLoaded).toHaveBeenCalledTimes(1);
    expect(consentLoaded).toHaveBeenCalledTimes(1);
  });

  it('有通道但沒有 push 功能，不下載同意元件', async () => {
    h.features = ['account'];
    channel(true);

    const loaded = vi.fn();

    vi.doMock('./IosLatestCell', () => {
      loaded();
      return { default: () => <button type="button">不應出現</button> };
    });

    const page = await showCell();

    await waitFor(() => expect(page.container.querySelector('.pn-none')).not.toBeNull());
    expect(loaded).not.toHaveBeenCalled();
    expect(page.container.querySelector('input, button')).toBeNull();
  });

  it('載入期間只有空位，完成前不出現開關、開啟或破折號', async () => {
    const loading = deferred<void>();
    const started = vi.fn();

    vi.doMock('@/features/ios-login/consent', async () => {
      started();
      await loading.promise;
      return {
        getIosConsentLatest: () => 'no',
        subscribeIosConsent: () => () => undefined,
        askIosLatest: vi.fn(),
      };
    });

    const page = await showCell();

    await waitFor(() => expect(started).toHaveBeenCalledTimes(1));

    expect(page.container.querySelector('.pn-cell-wait[aria-busy="true"]')).not.toBeNull();
    expect(page.container.querySelector('input, button, .pn-none')).toBeNull();
    expect(page.container.textContent).toBe('');

    await act(async () => {
      loading.resolve(undefined);
      await loading.promise;
    });

    await waitFor(() => {
      expect(page.getByRole('button', { name: '開啟 App 私訊' })).toBeTruthy();
    });

    expect(page.container.querySelector('.pn-cell-wait, input, .pn-none')).toBeNull();
  });

  it('ios-consent 載入失敗，顯示破折號與沒有 App 通知的報讀文字', async () => {
    const attempted = vi.fn();

    vi.doMock('@/features/ios-login/consent', () => {
      attempted();
      throw new Error('offline');
    });

    const page = await showCell();

    await waitFor(() => expect(page.container.querySelector('.pn-none')).not.toBeNull());

    expect(attempted).toHaveBeenCalledTimes(1);
    expect(page.container.querySelector('[aria-hidden="true"]')?.textContent).toBe('—');
    expect(page.container.querySelector('.pn-sr')?.textContent).toBe('沒有 App 通知');
    expect(page.container.querySelector('input, button, .pn-cell-wait')).toBeNull();
  });

  it('新版同意元件本身載入失敗，也顯示破折號', async () => {
    const attempted = vi.fn();

    vi.doMock('./IosLatestCell', () => {
      attempted();
      throw new Error('offline');
    });

    const page = await showCell();

    await waitFor(() => expect(page.container.querySelector('.pn-none')).not.toBeNull());

    expect(attempted).toHaveBeenCalledTimes(1);
    expect(page.container.querySelector('[aria-hidden="true"]')?.textContent).toBe('—');
    expect(page.container.querySelector('.pn-sr')?.textContent).toBe('沒有 App 通知');
    expect(page.container.querySelector('input, button, .pn-cell-wait')).toBeNull();
  });

  it('新版同意狀態切換立即重繪，卸載後取消訂閱', async () => {
    let latest: 'yes' | 'no' | 'later' = 'later';
    const listeners = new Set<() => void>();
    const ask = vi.fn();
    const stop = vi.fn();

    vi.doMock('@/features/ios-login/consent', () => ({
      getIosConsentLatest: () => latest,
      askIosLatest: ask,
      subscribeIosConsent: (listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
          stop();
        };
      },
    }));

    const page = await showCell();
    const button = await page.findByRole('button', { name: '開啟 App 私訊' });

    expect(button.textContent).toBe('開啟');
    expect(page.queryByRole('checkbox')).toBeNull();
    expect(listeners.size).toBe(1);

    fireEvent.click(button);
    expect(ask.mock.calls).toStrictEqual([[]]);
    expect(page.queryByRole('checkbox')).toBeNull();

    await act(async () => {
      latest = 'yes';
      for (const listener of listeners) listener();
    });

    expect(page.getByRole('checkbox', { name: 'App 私訊' })).toBeTruthy();
    expect(page.queryByRole('button')).toBeNull();

    await act(async () => {
      latest = 'no';
      for (const listener of listeners) listener();
    });

    expect(page.getByRole('button', { name: '開啟 App 私訊' })).toBeTruthy();
    expect(page.queryByRole('checkbox')).toBeNull();

    page.unmount();

    expect(stop).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
  });

  it('載入尚未完成就卸載，不建立同意狀態訂閱', async () => {
    const loading = deferred<void>();
    const started = vi.fn();
    const subscribe = vi.fn(() => () => undefined);

    vi.doMock('@/features/ios-login/consent', async () => {
      started();
      await loading.promise;
      return {
        getIosConsentLatest: () => 'yes',
        subscribeIosConsent: subscribe,
        askIosLatest: vi.fn(),
      };
    });

    const page = await showCell();

    await waitFor(() => expect(started).toHaveBeenCalledTimes(1));
    page.unmount();

    await act(async () => {
      loading.resolve(undefined);
      await loading.promise;
      await vi.dynamicImportSettled();
    });

    expect(subscribe).not.toHaveBeenCalled();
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
