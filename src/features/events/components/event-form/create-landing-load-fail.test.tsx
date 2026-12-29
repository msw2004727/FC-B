import { act, cleanup, render } from '@testing-library/preact';
import { afterEach, expect, it, vi } from 'vitest';
import { createLanding, detectCreateLanding } from '@/core/create-landing';
import { createGuestViewer } from '@/features/profile/data/viewer';
import { useCreateEventEntry } from './use-create-event-entry';

// 接續程式（create-resume）載不到：記號與代號一起從網址拿掉，不留在開團中。
const show = vi.hoisted(() => vi.fn());
vi.mock('./create-resume', () => { throw new Error('chunk'); });
vi.mock('@/ui/Toast', () => ({ toast: { show } }));

function Probe() {
  useCreateEventEntry(createGuestViewer(), { resume: true });
  return null;
}
async function open(url: string): Promise<void> {
  history.replaceState({ keep: 1 }, '', url);
  detectCreateLanding();
  await act(async () => { render(<Probe />); });
  await act(async () => { await vi.dynamicImportSettled(); });
}
afterEach(() => {
  cleanup();
  createLanding.here = createLanding.waiting = false;
  history.replaceState(null, '', '/');
  show.mockClear();
});

it.each([
  ['?fcbCreate=1767000000000&fcbAd=f01a', ''],
  ['?a=1&fcbCreate=1767000000000&fcbAd=f01a', '?a=1'],
  ['?fcbCreate=1767000000000&fcbAd=f01a&b=2', '?b=2'],
  ['?a=1&fcbCreate=1767000000000&fcbAd=f01a&b=2', '?a=1&b=2'],
  ['?fcbAd=f01a&a=1&fcbCreate=1767000000000', '?a=1'],
  ['?a=1&fcbCreate=1767000000000&b=2', '?a=1&b=2'],
])('%s → %s', async (before, after) => {
  await open(`/${before}#x`);
  expect(location.search + location.hash).toBe(`${after}#x`);
  expect(history.state).toEqual({ keep: 1 });
  expect(document.documentElement.hasAttribute('data-fcb-creating')).toBe(false);
});

it('從專用網址進站時載不到：提示載入失敗，停在首頁', async () => {
  await open('/create-event?utm_source=facebook');
  expect(location.pathname + location.search).toBe('/?utm_source=facebook');
  expect(show).toHaveBeenCalledWith({ message: '活動建立功能載入失敗，請稍後再試' });
  expect(document.documentElement.hasAttribute('data-fcb-creating')).toBe(false);
});
