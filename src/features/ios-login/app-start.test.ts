import { afterEach, expect, it, vi } from 'vitest';

vi.mock('./IosConsentGate', () => ({ IosConsentGate: () => null }));
vi.mock('./bridge', () => ({ installIosLogin: vi.fn() }));

const w = window as unknown as { webkit?: unknown };
afterEach(() => {
  delete w.webkit;
  vi.unstubAllGlobals();
});

it('啟動時先讀 Apple 開關；App 沒有新接點就不讀', async () => {
  const fetched = vi.fn(async () => ({ ok: true, json: async () => ({ iosAppleLogin: true }) }));
  vi.stubGlobal('fetch', fetched);
  const { startIosApp } = await import('./app-start');
  startIosApp();
  expect(fetched).not.toHaveBeenCalled();
  w.webkit = { messageHandlers: { toosterxAppleLogin: { postMessage: vi.fn() } } };
  startIosApp();
  expect(fetched).toHaveBeenCalledTimes(1);
});
