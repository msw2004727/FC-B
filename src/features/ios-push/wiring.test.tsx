import { act, cleanup, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installFakeApp, removeFakeApp, settle, type FakeApp } from './testkit';

// 接進個人頁推播卡與頁面用的狀態：App 通道、推播狀態、卡片都是真的，只換掉 App、後端與登入者。
const h = vi.hoisted(() => ({ call: vi.fn(), prefs: vi.fn(), open: true, uid: 'U-jia' }));
vi.mock('@/data/callables', () => ({ callFn: h.call }));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ auth: { currentUser: { uid: h.uid } }, db: {} }) }));
vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => h.uid }));
vi.mock('@/data/liff-init', () => ({ getReadyLiff: () => null }));
const ui = vi.hoisted(() => ({ confirm: vi.fn(), toast: vi.fn(), save: vi.fn() }));
vi.mock('@/ui/AppConfirm', () => ({ appConfirm: ui.confirm }));
vi.mock('@/ui/Toast', () => ({ toast: { show: ui.toast } }));
vi.mock('@/features/profile/data/line-notify-settings', async (original) => ({
  ...(await original<typeof import('@/features/profile/data/line-notify-settings')>()), saveLineNotify: ui.save }));
vi.mock('@/features/sport-prefs/data', () => ({ useSportPrefsEnabled: () => true }));
vi.mock('@/features/sport-prefs/callables', () => ({ saveSportPrefs: h.prefs }));

let app: FakeApp;
async function boot(features?: string[]): Promise<void> {
  app = installFakeApp(features);
  (await import('@/features/ios-app/bridge')).installIosApp({ settled: () => true, watch: () => () => undefined });
}
const calls = (): string[] => h.call.mock.calls.map(([name, req]) => `${String(name)}.${(req as { action: string }).action}`);

beforeEach(() => {
  vi.resetModules();
  h.open = true;
  ui.confirm.mockReset().mockResolvedValue(true);
  ui.toast.mockReset();
  ui.save.mockReset().mockResolvedValue(undefined);
  h.prefs.mockReset().mockResolvedValue({ newEventNotify: false });
  h.call.mockReset().mockImplementation(async (_n, { action }: { action: string }) => (action === 'status' ? { open: h.open } : { ok: true }));
});
afterEach(() => { cleanup(); removeFakeApp(); });

describe('頁面用的狀態', () => {
  const watch = async (uid: string | null) => {
    const { useIosPushView } = await import('./IosPushSlot');
    const seen: string[] = [];
    const Probe = ({ who }: { who: string | null }) => { seen.push(useIosPushView(who)); return null; };
    const page = render(<Probe who={uid} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    return { seen, page, Probe };
  };

  it('能開：off；再進頁面第一次畫就知道，不再問後端', async () => {
    await boot();
    const { seen, page, Probe } = await watch('U-jia');
    await waitFor(() => expect(seen.at(-1)).toBe('off'));
    page.unmount();
    seen.length = 0;
    render(<Probe who="U-jia" />);
    expect(seen[0]).toBe('off');
    await settle();
    expect(calls()).toEqual(['iosPushDevice.status']);
  });

  it('記得的狀態不給別人用', async () => {
    await boot();
    const { seen, page, Probe } = await watch('U-jia');
    await waitFor(() => expect(seen.at(-1)).toBe('off'));
    seen.length = 0;
    page.rerender(<Probe who="U-yi" />);
    await settle();
    expect(new Set(seen)).toEqual(new Set(['hidden']));
  });

  it('沒開放、沒有 push 功能、瀏覽器、沒給 uid：hidden', async () => {
    h.open = false;
    await boot();
    expect(new Set((await watch('U-jia')).seen)).toEqual(new Set(['hidden']));
    h.call.mockClear();
    expect(new Set((await watch(null)).seen)).toEqual(new Set(['hidden']));
    for (const features of [['account'], null]) {
      cleanup(); removeFakeApp(); vi.resetModules();
      if (features) await boot(features);
      expect(new Set((await watch('U-jia')).seen)).toEqual(new Set(['hidden']));
    }
    expect(calls()).toEqual([]);
  });
});

describe('個人頁推播卡', () => {
  const card = async (appOnly: boolean, lineNotify?: unknown, appNotify?: unknown) => {
    const [{ LegacyLineNotifyCard }, i18n] = await Promise.all([
      import('@/features/profile/components/legacy/LegacyLineNotifyCard'), import('@/i18n/i18n')]);
    await i18n.setLocale('zh-TW');
    const page = render(<LegacyLineNotifyCard embedded appOnly={appOnly} uid="U-jia" profile={{ uid: 'U-jia', displayName: '小安', lineNotify, appNotify } as never} onSaved={() => undefined} />);
    await waitFor(() => expect(page.container.querySelector('.ios-push-banner, .ios-push-device')).toBeTruthy(), { timeout: 8000 });
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    return page;
  };
  const rows = (root: Element) => [...root.querySelectorAll('.is-tiers .pn-row')].map((r) => r.textContent);

  it('Apple 會員、還沒開：只有 App 欄與五列，整張卡沒有 LINE', async () => {
    await boot();
    const { container } = await card(true);
    expect(container.innerHTML).not.toMatch(/LINE|綁定|is-line|line-toggle|line-notify-b/);
    expect(container.querySelector('.edu-info-btn, .pn-way, .pn-head')).toBeNull();
    expect(rows(container)).toEqual([
      '重要報名結果・候補遞補',
      '重要活動取消・改時間地點',
      '一般俱樂部・站內信',
      '一般私訊',
      '可選每日新活動',
    ]);
    expect(container.querySelectorAll('.pn-columns .pn-col')).toHaveLength(1);
    expect(container.querySelector('.pn-col-app.is-muted')?.textContent).toBe('App');
    expect(container.querySelector('.pn-col-line, .pn-none, .pn-fixed')).toBeNull();

    const inputs = [...container.querySelectorAll<HTMLInputElement>('.pn-matrix input')];
    expect(inputs.map((el) => [el.id, el.disabled, el.checked])).toEqual([
      ['app-toggle-signup', true, true],
      ['app-toggle-activity', true, true],
      ['app-toggle-system', true, true],
      ['app-toggle-pm', true, true],
      ['ne-toggle', true, true],
    ]);
    expect(inputs[1]?.getAttribute('aria-label')).toBe('App 活動取消・改時間地點');
    expect(container.querySelector<HTMLInputElement>('#ne-toggle')!.disabled).toBe(true);
    expect(container.querySelector('.ios-push-note')).toBeNull();
  });

  it.each([
    [false, 'no'],
    [false, 'later'],
    [true, 'no'],
    [true, 'later'],
  ] as const)(
    '手機通知已開，appOnly=%s、新版同意=%s，兩格先顯示開啟，同意後立即換回開關',
    async (appOnly, initial) => {
      await boot();
      app.status = { ok: true, permission: 'authorized', enabled: true, refresh: false };

      const consent = await import('@/features/ios-login/consent');
      let latest: 'yes' | 'no' | 'later' = initial;
      const listeners = new Set<() => void>();

      const read = vi.spyOn(consent, 'getIosConsentLatest')
        .mockImplementation(() => latest);
      const ask = vi.spyOn(consent, 'askIosLatest')
        .mockImplementation(() => {});
      const subscribe = vi.spyOn(consent, 'subscribeIosConsent')
        .mockImplementation((listener) => {
          listeners.add(listener);
          return () => { listeners.delete(listener); };
        });

      try {
        const { container, unmount } = await card(
          appOnly,
          appOnly ? undefined : {
            bound: true,
            settings: { activity: true, system: true },
          },
        );

        await waitFor(() => expect(container.querySelectorAll('.pn-open')).toHaveLength(2));

        expect(container.querySelector('#app-toggle-system')).toBeNull();
        expect(container.querySelector('#app-toggle-pm')).toBeNull();
        expect(container.querySelector('#app-toggle-signup')).not.toBeNull();
        expect(container.querySelector('#app-toggle-activity')).not.toBeNull();
        expect(container.querySelector('#ne-toggle')).not.toBeNull();

        const buttons = [...container.querySelectorAll<HTMLButtonElement>('.pn-open')];
        expect(buttons.map((el) => [el.textContent, el.getAttribute('aria-label')])).toEqual([
          ['開啟', '開啟 App 俱樂部・站內信'],
          ['開啟', '開啟 App 私訊'],
        ]);

        if (appOnly) {
          expect(container.querySelector('.pn-col-line, .pn-line-switch')).toBeNull();
          expect(container.innerHTML).not.toMatch(/LINE|綁定|line-toggle/);
        } else {
          const lineSystem = container.querySelector<HTMLInputElement>('#line-toggle-system')!;
          expect([lineSystem.checked, lineSystem.disabled]).toEqual([true, false]);
        }

        await act(async () => {
          buttons[0]!.click();
          buttons[1]!.click();
        });

        expect(ask.mock.calls).toStrictEqual([[], []]);
        expect(container.querySelectorAll('.pn-open')).toHaveLength(2);
        expect(h.prefs).not.toHaveBeenCalled();
        expect(ui.save).not.toHaveBeenCalled();

        await act(async () => {
          latest = 'yes';
          for (const listener of listeners) listener();
        });

        expect(container.querySelector('.pn-open')).toBeNull();
        const system = container.querySelector<HTMLInputElement>('#app-toggle-system')!;
        const pm = container.querySelector<HTMLInputElement>('#app-toggle-pm')!;

        expect([system.checked, system.disabled, system.getAttribute('aria-label')])
          .toEqual([true, false, 'App 俱樂部・站內信']);
        expect([pm.checked, pm.disabled, pm.getAttribute('aria-label')])
          .toEqual([true, false, 'App 私訊']);

        h.prefs.mockResolvedValueOnce({
          favSports: [],
          newEventNotify: true,
          appNotify: { signup: true, activity: true, system: true, pm: false },
        });

        await act(async () => {
          pm.click();
          await settle();
        });

        expect(h.prefs.mock.calls).toStrictEqual([[{ appNotify: { pm: false } }]]);
        expect(ui.save).not.toHaveBeenCalled();

        unmount();
        expect(listeners.size).toBe(0);
      } finally {
        cleanup();
        subscribe.mockRestore();
        ask.mockRestore();
        read.mockRestore();
      }
    },
  );

  it('新種類推播還沒開放、也還沒同意：兩格顯示「—」，不放開關也不放開啟', async () => {
    await boot();
    app.status = { ok: true, permission: 'authorized', enabled: true, refresh: false };
    const consent = await import('@/features/ios-login/consent');
    const read = vi.spyOn(consent, 'getIosConsentLatest').mockReturnValue('soon');
    try {
      const { container } = await card(true);
      await waitFor(() => expect(container.querySelectorAll('.pn-none')).toHaveLength(2));
      expect([...container.querySelectorAll('.pn-none')].map((el) => el.textContent)).toEqual(['—沒有 App 通知', '—沒有 App 通知']);
      expect(container.querySelector('.pn-open, #app-toggle-system, #app-toggle-pm')).toBeNull();
      expect(container.querySelector('#app-toggle-signup')).not.toBeNull();
    } finally {
      cleanup();
      read.mockRestore();
    }
  });

  it('Apple 會員活動列使用原本的手機列名，關閉後只寫 appNotify.activity', async () => {
    await boot();
    app.status = { ok: true, permission: 'authorized', enabled: true, refresh: false };

    h.prefs.mockResolvedValueOnce({
      favSports: [],
      newEventNotify: true,
      appNotify: { signup: true, activity: false, system: true, pm: true },
    });

    const { container } = await card(true);
    const activity = container.querySelector<HTMLInputElement>('#app-toggle-activity')!;

    expect(activity.getAttribute('aria-label')).toBe('App 活動取消・改時間地點');

    await act(async () => {
      activity.click();
      await settle();
    });

    expect(ui.confirm).toHaveBeenCalledWith(
      '關掉後，活動異動與取消不會跳 App 通知，站內信照樣會收到。確定要關閉嗎？',
    );
    expect(h.prefs.mock.calls).toStrictEqual([[{ appNotify: { activity: false } }]]);
    expect(ui.save).not.toHaveBeenCalled();
    expect(ui.toast).toHaveBeenCalledWith({ message: '已關閉App 活動取消・改時間地點' });
    expect(app.types()).not.toContain('push.disable');
  });

  it('Apple 會員、已開：有這台裝置，每日新活動可以關', async () => {
    await boot();
    app.status = { ok: true, permission: 'authorized', enabled: true, refresh: false };
    const { container } = await card(true);
    await waitFor(() => expect(container.querySelector('.ios-push-device')).toBeTruthy());
    expect(container.innerHTML).not.toMatch(/LINE|綁定|is-line|line-toggle|line-notify-b/);
    await waitFor(() => expect(container.querySelector('.ios-push-note')?.textContent).toBe('要停止就關閉這台裝置的通知'));
    await waitFor(() => {
      expect(container.querySelectorAll('.pn-matrix input')).toHaveLength(5);
    });

    expect(container.querySelector('.pn-col-line, .pn-line-switch')).toBeNull();
    expect(container.querySelector('.pn-col-app.is-muted')).toBeNull();

    const appInputs = [...container.querySelectorAll<HTMLInputElement>('.pn-matrix input')];
    expect(appInputs.map((el) => [el.getAttribute('aria-label'), el.disabled])).toEqual([
      ['App 報名結果・候補遞補', false],
      ['App 活動取消・改時間地點', false],
      ['App 俱樂部・站內信', false],
      ['App 私訊', false],
      ['App 每日新活動', false],
    ]);

    const toggle = container.querySelector<HTMLInputElement>('#ne-toggle')!;
    expect([toggle.disabled, toggle.checked]).toEqual([false, true]);
    await act(async () => { toggle.click(); await settle(); });
    expect(h.prefs).toHaveBeenCalledWith({ newEventNotify: false });
  });

  it('LINE 會員：LINE 列與開關照舊', async () => {
    await boot();
    const { container } = await card(false, { bound: true, settings: { activity: true, system: true } });
    expect(container.querySelector('.is-line')).toBeTruthy();
    expect(container.querySelector<HTMLInputElement>('#line-toggle-activity')!.disabled).toBe(false);
    expect(rows(container)).toHaveLength(5);
    expect([...container.querySelectorAll('.pn-matrix .pn-col')].map((el) => el.textContent))
      .toEqual(['App', 'LINE']);
    expect([...container.querySelectorAll('[data-notify-row]')].map((el) =>
      el.getAttribute('data-notify-row'),
    )).toEqual(['signup', 'activity', 'system', 'pm', 'daily']);
    expect(container.querySelectorAll('.pn-line-switch')).toHaveLength(2);
    expect(container.querySelectorAll('.pn-app-switch')).toHaveLength(5);
    expect(container.textContent).not.toContain('改時間地點固定');
    expect(container.querySelector('.pn-fixed')).toBeNull();
  });

  const line = (activity: boolean) => ({ bound: true, settings: { activity, system: true } });
  const activityRow = (root: Element) => root.querySelector('#line-toggle-activity')!.closest('.pn-row')!;

  const activityState = (root: Element) => {
    const row = activityRow(root);
    const appToggle = row.querySelector<HTMLInputElement>('#app-toggle-activity')!;
    const lineToggle = row.querySelector<HTMLInputElement>('#line-toggle-activity')!;

    return {
      appIcon: Boolean(root.querySelector('.pn-col-app svg')),
      lineIcon: Boolean(root.querySelector('.pn-col-line svg')),
      appMuted: Boolean(root.querySelector('.pn-col-app.is-muted')),
      lineMuted: Boolean(root.querySelector('.pn-col-line.is-muted')),
      app: [appToggle.checked, appToggle.disabled],
      line: [lineToggle.checked, lineToggle.disabled],
      oldIcons: Boolean(row.querySelector('.pn-ch')),
    };
  };
  const turnOff = async (root: Element) => {
    await act(async () => { root.querySelector<HTMLInputElement>('#line-toggle-activity')!.click(); await new Promise((r) => setTimeout(r, 50)); });
  };

  it('LINE 會員、手機通知已開：保留手機提示，關閉 LINE 不改 App 開關或欄名', async () => {
    await boot();
    app.status = { ok: true, permission: 'authorized', enabled: true, refresh: false };
    const { container } = await card(false, line(true));
    await waitFor(() => expect(container.querySelector('.is-phone')).toBeTruthy());
    expect(activityState(container)).toEqual({
      appIcon: true,
      lineIcon: true,
      appMuted: false,
      lineMuted: false,
      app: [true, false],
      line: [true, false],
      oldIcons: false,
    });
    expect(container.querySelector('#line-toggle-activity')!.getAttribute('aria-label')).toBe('LINE 活動異動・取消・留言');
    await turnOff(container);
    expect(ui.confirm).toHaveBeenCalledWith('關掉後，活動異動與取消不會用 LINE 通知你；活動取消、改時間地點的手機通知仍會收到。確定要關閉嗎？');
    expect(ui.save).toHaveBeenCalledWith('U-jia', line(false));
    expect(ui.toast).toHaveBeenCalledWith({ message: '已關閉 LINE，手機通知仍會收到' });
    expect(app.types()).not.toContain('push.disable');
    cleanup();
    const after = await card(false, line(false));
    await waitFor(() => expect(activityState(after.container)).toEqual({
      appIcon: true,
      lineIcon: true,
      appMuted: false,
      lineMuted: false,
      app: [true, false],
      line: [false, false],
      oldIcons: false,
    }));
    expect(h.prefs).not.toHaveBeenCalled();
    await act(async () => { await new Promise((r) => setTimeout(r, 1500)); });
    expect(after.container.querySelector('.ios-push-note')).toBeNull();
  });

  it('App 的「活動」已經關掉：關閉 LINE 時不說手機通知仍會收到', async () => {
    await boot();
    app.status = { ok: true, permission: 'authorized', enabled: true, refresh: false };
    const { container } = await card(false, line(true), { signup: true, activity: false, system: true, pm: true });
    await waitFor(() => expect(container.querySelector('.is-phone')).toBeTruthy());
    await turnOff(container);
    expect(ui.confirm).toHaveBeenCalledWith('關掉後，活動異動與取消也不會用 LINE 通知你。確定要關閉嗎？');
    expect(ui.toast).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(ui.toast.mock.calls)).not.toContain('手機');
  });

  const help = async (root: Element) => {
    await act(async () => { root.querySelector<HTMLElement>('.edu-info-btn')!.click(); });
    return document.querySelector('.edu-info-dialog-body')!;
  };
  const OLD = /加入主畫面|Chrome|Safari|電腦會直接跳出/;

  it('「?」在 App 內：App 版說明，沒有瀏覽器的步驟', async () => {
    await boot();
    const { container } = await card(false, line(true));
    const body = await help(container);
    expect(body.textContent).not.toMatch(OLD);
    await waitFor(() => expect(body.textContent).toContain('按「開啟」後，手機會直接跳出通知，網頁與電腦通知會停。'));
    for (const text of ['每一項可以分開設定', '綠色是開啟，紅色是關閉', '「—」表示這個管道不會通知', '登出後這台裝置就不再收到通知']) expect(body.textContent).toContain(text);
    expect(body.textContent).not.toMatch(OLD);
  });

  it('「?」在 App 內、手機通知沒開放：只寫 LINE，不提手機通知', async () => {
    h.open = false;
    await boot();
    const { IosPushInfoSlot } = await import('./IosPushSlot');
    const { container } = render(<IosPushInfoSlot uid="U-jia" />);
    await waitFor(() => expect(container.textContent).toContain('「—」表示這個管道不會通知'));
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(container.textContent).not.toMatch(/手機|這台裝置|加入主畫面/);
  });

  it('「?」說明載入失敗：說載入失敗，不出現瀏覽器用的說明', async () => {
    vi.doMock('./IosPushInfo', () => { throw new Error('offline'); });
    try {
      await boot();
      const { container } = await card(false, line(true));
      const body = await help(container);
      await waitFor(() => expect(body.textContent).toBe('載入失敗，請稍後再試'));
    } finally { vi.doUnmock('./IosPushInfo'); }
  });

  it('「?」在瀏覽器：照舊的說明，一字不差', async () => {
    const [{ LegacyLineNotifyCard }, { PROFILE_INFO }, i18n] = await Promise.all([
      import('@/features/profile/components/legacy/LegacyLineNotifyCard'), import('@/features/profile/components/legacy/profile-info'), import('@/i18n/i18n')]);
    await i18n.setLocale('zh-TW');
    const { container } = render(<LegacyLineNotifyCard embedded uid="U-jia" profile={{ uid: 'U-jia', displayName: '小安', lineNotify: line(true) } as never} onSaved={() => undefined} />);
    await waitFor(() => expect(container.querySelector('.edu-info-btn')).toBeTruthy(), { timeout: 8000 });
    const body = await help(container);
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    const old = document.createElement('div');
    old.innerHTML = PROFILE_INFO.lineNotify.body;
    expect(body.innerHTML).toBe(old.innerHTML);
  });

  it('手機通知沒開：保留 LINE 確認句，報讀名稱與提示包含管道，只有 App 欄停用', async () => {
    await boot();
    const { container } = await card(false, line(true));
    expect(container.querySelector('.is-phone, .is-dim, .is-mute')).toBeNull();
    expect(container.querySelector('#line-toggle-activity')!.getAttribute('aria-label')).toBe('LINE 活動異動・取消・留言');
    await turnOff(container);
    expect(ui.confirm).toHaveBeenCalledWith('關掉後，活動異動與取消也不會用 LINE 通知你。確定要關閉嗎？');
    expect(ui.toast).toHaveBeenCalledWith({ message: '已關閉LINE 活動異動・取消・留言' });
    cleanup();
    expect(activityState((await card(false, line(false))).container)).toEqual({
      appIcon: true,
      lineIcon: true,
      appMuted: true,
      lineMuted: false,
      app: [true, true],
      line: [false, false],
      oldIcons: false,
    });
  });
});
