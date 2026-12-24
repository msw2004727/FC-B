import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { LOCALES } from '@/i18n/locales';

const w = window as unknown as { webkit?: unknown };
const native = { messageHandlers: { toosterxLogin: { postMessage: vi.fn() }, toosterxAppleLogin: { postMessage: vi.fn() } } };
const fetchMock = vi.fn();
let flag: typeof import('./apple-flag');
const config = (value: unknown) => ({ ok: true, json: async () => value });

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal('fetch', fetchMock.mockReset());
  w.webkit = native;
  flag = await import('./apple-flag');
});
afterEach(() => {
  delete w.webkit;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('App 沒有新接點：不顯示，也不讀設定', async () => {
  w.webkit = { messageHandlers: { toosterxLogin: native.messageHandlers.toosterxLogin } };
  await flag.loadAppleFlag();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(flag.isAppleOffered()).toBe(false);
  delete w.webkit;
  expect(flag.isAppleOffered()).toBe(false);
});

it.each([[true, true], [false, false], ['true', false], [1, false], [undefined, false]])('設定值 %j → 顯示 %s；讀過就不再讀', async (value, shown) => {
  fetchMock.mockResolvedValue(config({ iosAppleLogin: value }));
  expect(flag.isAppleOffered()).toBe(false);
  await flag.loadAppleFlag();
  expect(flag.isAppleOffered()).toBe(shown);
  await flag.loadAppleFlag();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it.each([
  ['斷網', () => Promise.reject(new Error('offline'))],
  ['伺服器錯誤', () => Promise.resolve({ ok: false })],
  ['內容壞掉', () => Promise.resolve({ ok: true, json: async () => { throw new Error('x'); } })],
])('%s：先顯示；下次再讀，讀到關就收起', async (_name, fail) => {
  fetchMock.mockImplementationOnce(fail).mockResolvedValueOnce(config({ iosAppleLogin: false }));
  const seen = vi.fn();
  flag.subscribeAppleFlag(seen);
  await flag.loadAppleFlag();
  expect(flag.isAppleOffered()).toBe(true);
  expect(seen).toHaveBeenCalled();
  await flag.loadAppleFlag();
  expect(flag.isAppleOffered()).toBe(false);
});

it('一直沒有回應：當成讀取失敗', async () => {
  vi.useFakeTimers();
  fetchMock.mockImplementation((_url: string, { signal }: { signal: AbortSignal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')));
  }));
  const done = flag.loadAppleFlag();
  await vi.advanceTimersByTimeAsync(flag.APPLE_FLAG_TIMEOUT_MS);
  await done;
  expect(flag.isAppleOffered()).toBe(true);
});

it('同時要兩次只讀一次；後端說沒開：這一頁都不顯示', async () => {
  fetchMock.mockResolvedValue(config({ iosAppleLogin: true }));
  await Promise.all([flag.loadAppleFlag(), flag.loadAppleFlag()]);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  flag.pauseApple();
  expect(flag.isAppleOffered()).toBe(false);
  await flag.loadAppleFlag();
  expect(flag.isAppleOffered()).toBe(false);
});

it('開關要開之前，七語黑白 14 張官方按鈕圖必須都在，且和來源紀錄相同', () => {
  const { iosAppleLogin } = JSON.parse(readFileSync(resolve('public/runtime-config.json'), 'utf8')) as { iosAppleLogin: unknown };
  expect(typeof iosAppleLogin).toBe('boolean');
  const dir = 'src/features/ios-login/apple-button';
  const source = readFileSync(resolve(dir, 'SOURCE.md'), 'utf8');
  const recorded = LOCALES.flatMap((locale) => ['black', 'white'].map((color) => {
    const file = resolve(dir, `${locale}-${color}.png`);
    if (!existsSync(file)) return false;
    return source.includes(`${locale}-${color}.png \`${createHash('sha256').update(readFileSync(file)).digest('hex')}\``);
  }));
  expect(recorded).toHaveLength(14);
  expect(iosAppleLogin === false || recorded.every(Boolean)).toBe(true);
  expect(recorded.every(Boolean)).toBe(true);
});
