import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const loaded = vi.hoisted(() => ({ count: 0, installed: 0 }));
vi.mock('./bridge', () => {
  loaded.count += 1;
  return { installIosApp: () => { loaded.installed += 1; } };
});

beforeEach(() => {
  vi.resetModules();
  loaded.count = 0;
  loaded.installed = 0;
});

afterEach(() => {
  delete (window as unknown as { webkit?: unknown }).webkit;
});

describe('功能通道的載入點', () => {
  it('舊版 App（沒有 toosterxApp）不下載', async () => {
    (window as unknown as { webkit?: unknown }).webkit = { messageHandlers: { toosterxLogin: {} } };
    const { installIosLogin } = await import('@/features/ios-login/bridge');
    installIosLogin();
    await new Promise((r) => setTimeout(r, 20));
    expect(loaded).toEqual({ count: 0, installed: 0 });
  });

  it('有通道才載入並安裝', async () => {
    (window as unknown as { webkit?: unknown }).webkit = { messageHandlers: { toosterxApp: {} } };
    const { installIosLogin } = await import('@/features/ios-login/bridge');
    installIosLogin();
    await vi.waitFor(() => expect(loaded.installed).toBe(1));
  });
});
