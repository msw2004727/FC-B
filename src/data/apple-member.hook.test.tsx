import { cleanup, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ read: vi.fn(), getFirebase: vi.fn() }));
vi.mock('firebase/auth', () => ({ getIdTokenResult: h.read }));
vi.mock('./firebase', () => ({ getFirebase: h.getFirebase }));

const APP = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 ToosterXiOS/1.0';
let mod: typeof import('./apple-member');
let seen: (boolean | null)[];

function Probe({ uid }: { uid: string }) {
  seen.push(mod.useAppleMember(uid));
  return null;
}

beforeEach(async () => {
  vi.resetModules();
  seen = [];
  h.read.mockReset().mockResolvedValue({ claims: { authSource: 'apple' } });
  h.getFirebase.mockReset().mockResolvedValue({ auth: { currentUser: { uid: 'U-a' } } });
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(APP);
  mod = await import('./apple-member');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('不在 iOS App：第一次畫就是否，什麼都不讀', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 15) Chrome/140');
  render(<Probe uid="U-a" />);
  await expect(mod.isAppleMember('U-a')).resolves.toBe(false);
  expect(new Set(seen)).toEqual(new Set([false]));
  expect(h.getFirebase).not.toHaveBeenCalled();
  expect(h.read).not.toHaveBeenCalled();
});

it('iOS App：先是還不知道，讀到才有結果；再進來直接有答案、不重讀', async () => {
  const view = render(<Probe uid="U-a" />);
  await waitFor(() => expect(seen.at(-1)).toBe(true));
  expect(seen[0]).toBeNull();
  expect(seen).not.toContain(false);
  view.unmount();
  seen = [];
  render(<Probe uid="U-a" />);
  expect(seen).toEqual([true]);
  expect(h.read).toHaveBeenCalledTimes(1);
});

it('讀不到：當成不是，下次重新讀', async () => {
  h.read.mockRejectedValueOnce(new Error('offline'));
  await expect(mod.isAppleMember('U-a')).resolves.toBe(false);
  await expect(mod.isAppleMember('U-a')).resolves.toBe(true);
});

it('換成別人：不沿用上一位的結果', async () => {
  await expect(mod.isAppleMember('U-a')).resolves.toBe(true);
  await expect(mod.isAppleMember('U-b')).resolves.toBe(false);
  const view = render(<Probe uid="U-a" />);
  view.rerender(<Probe uid="U-b" />);
  expect(seen.at(-1)).toBeNull();
  await waitFor(() => expect(seen.at(-1)).toBe(false));
});

it('一直沒有回應：3 秒後當成不是', async () => {
  vi.useFakeTimers();
  h.read.mockReturnValue(new Promise(() => undefined));
  const done = vi.fn();
  void mod.isAppleMember('U-a').then(done);
  await vi.advanceTimersByTimeAsync(2900);
  expect(done).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(200);
  expect(done).toHaveBeenCalledWith(false);
});
