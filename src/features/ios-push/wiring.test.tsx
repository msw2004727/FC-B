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
  const card = async (appOnly: boolean, lineNotify?: unknown) => {
    const [{ LegacyLineNotifyCard }, i18n] = await Promise.all([
      import('@/features/profile/components/legacy/LegacyLineNotifyCard'), import('@/i18n/i18n')]);
    await i18n.setLocale('zh-TW');
    const page = render(<LegacyLineNotifyCard embedded appOnly={appOnly} uid="U-jia" profile={{ uid: 'U-jia', displayName: '小安', lineNotify } as never} onSaved={() => undefined} />);
    await waitFor(() => expect(page.container.querySelector('.ios-push-banner, .ios-push-device')).toBeTruthy(), { timeout: 8000 });
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    return page;
  };
  const rows = (root: Element) => [...root.querySelectorAll('.is-tiers .pn-row')].map((r) => r.textContent);

  it('Apple 會員、還沒開：只有手機通知與三列，整張卡沒有 LINE', async () => {
    await boot();
    const { container } = await card(true);
    expect(container.innerHTML).not.toMatch(/LINE|綁定|is-line|line-toggle|line-notify-b/);
    expect(container.querySelector('.edu-info-btn, .pn-way, .pn-head')).toBeNull();
    expect(rows(container)).toEqual(['重要報名結果・候補遞補固定', '重要活動取消・改時間地點固定', '可選每日新活動']);
    expect(container.querySelector<HTMLInputElement>('#ne-toggle')!.disabled).toBe(true);
    expect(container.querySelector('.ios-push-note')).toBeNull();
  });

  it('Apple 會員、已開：有這台裝置，每日新活動可以關', async () => {
    await boot();
    app.status = { ok: true, permission: 'authorized', enabled: true, refresh: false };
    const { container } = await card(true);
    await waitFor(() => expect(container.querySelector('.ios-push-device')).toBeTruthy());
    expect(container.innerHTML).not.toMatch(/LINE|綁定|is-line|line-toggle|line-notify-b/);
    await waitFor(() => expect(container.querySelector('.ios-push-note')?.textContent).toBe('要停止就關閉這台裝置的通知'));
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
    expect(rows(container)).toHaveLength(4);
    expect(container.textContent).not.toContain('改時間地點固定');
  });

  const line = (activity: boolean) => ({ bound: true, settings: { activity, system: true } });
  const activityRow = (root: Element) => root.querySelector('#line-toggle-activity')!.closest('.pn-row')!;
  const icons = (root: Element) => ({ bell: Boolean(activityRow(root).querySelector('.pn-ch > svg')), dim: Boolean(activityRow(root).querySelector('.is-line.is-dim')) });
  const turnOff = async (root: Element) => {
    await act(async () => { root.querySelector<HTMLInputElement>('#line-toggle-activity')!.click(); await new Promise((r) => setTimeout(r, 50)); });
  };

  it('LINE 會員、手機通知已開：關掉活動異動前後都講明手機仍會收到，只有 LINE 圖示變暗', async () => {
    await boot();
    app.status = { ok: true, permission: 'authorized', enabled: true, refresh: false };
    const { container } = await card(false, line(true));
    await waitFor(() => expect(container.querySelector('.is-phone')).toBeTruthy());
    expect(icons(container)).toEqual({ bell: true, dim: false });
    expect(container.querySelector('#line-toggle-activity')!.getAttribute('aria-label')).toBe('LINE 活動異動・取消・留言');
    await turnOff(container);
    expect(ui.confirm).toHaveBeenCalledWith('關掉後，活動異動與取消不會用 LINE 通知你；活動取消、改時間地點的手機通知仍會收到。確定要關閉嗎？');
    expect(ui.save).toHaveBeenCalledWith('U-jia', line(false));
    expect(ui.toast).toHaveBeenCalledWith({ message: '已關閉 LINE，手機通知仍會收到' });
    expect(app.types()).not.toContain('push.disable');
    cleanup();
    const after = await card(false, line(false));
    await waitFor(() => expect(icons(after.container)).toEqual({ bell: true, dim: true }));
    await act(async () => { await new Promise((r) => setTimeout(r, 1500)); });
    expect(after.container.querySelector('.ios-push-note')).toBeNull();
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
    for (const text of ['報名結果、候補遞補 — 手機通知', '活動取消、改時間地點 — 手機通知', '活動異動、取消、留言 — LINE，可單獨關閉', '俱樂部審核、站內信 — LINE', '每日新活動 — 手機通知', '登出後這台裝置就不再收到通知']) expect(body.textContent).toContain(text);
    expect(body.textContent).not.toMatch(OLD);
  });

  it('「?」在 App 內、手機通知沒開放：只寫 LINE，不提手機通知', async () => {
    h.open = false;
    await boot();
    const { IosPushInfoSlot } = await import('./IosPushSlot');
    const { container } = render(<IosPushInfoSlot uid="U-jia" />);
    await waitFor(() => expect(container.textContent).toContain('活動異動、取消、留言 — LINE'));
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

  it('手機通知沒開：確認句、提示、圖示與名稱都照舊', async () => {
    await boot();
    const { container } = await card(false, line(true));
    expect(container.querySelector('.is-phone, .is-dim, .is-mute')).toBeNull();
    expect(container.querySelector('#line-toggle-activity')!.getAttribute('aria-label')).toBe('活動異動・取消・留言');
    await turnOff(container);
    expect(ui.confirm).toHaveBeenCalledWith('關掉後，活動異動與取消也不會用 LINE 通知你。確定要關閉嗎？');
    expect(ui.toast).toHaveBeenCalledWith({ message: '已關閉活動異動・取消・留言' });
    cleanup();
    expect(icons((await card(false, line(false))).container)).toEqual({ bell: false, dim: false });
  });
});
