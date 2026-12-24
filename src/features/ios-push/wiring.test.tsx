import { act, cleanup, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installFakeApp, removeFakeApp, settle, type FakeApp } from './testkit';

// 接進個人頁推播卡與頁面用的狀態：App 通道、推播狀態、卡片都是真的，只換掉 App、後端與登入者。
const h = vi.hoisted(() => ({ call: vi.fn(), prefs: vi.fn(), open: true, uid: 'U-jia' }));
vi.mock('@/data/callables', () => ({ callFn: h.call }));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ auth: { currentUser: { uid: h.uid } }, db: {} }) }));
vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => h.uid }));
vi.mock('@/data/liff-init', () => ({ getReadyLiff: () => null }));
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
  });

  it('Apple 會員、已開：有這台裝置，每日新活動可以關', async () => {
    await boot();
    app.status = { ok: true, permission: 'authorized', enabled: true, refresh: false };
    const { container } = await card(true);
    await waitFor(() => expect(container.querySelector('.ios-push-device')).toBeTruthy());
    expect(container.innerHTML).not.toMatch(/LINE|綁定|is-line|line-toggle|line-notify-b/);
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
});
