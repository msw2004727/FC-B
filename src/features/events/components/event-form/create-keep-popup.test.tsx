import { act, cleanup, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLanding, detectCreateLanding } from '@/core/create-landing';
import { _resetFailedPreloadsForTest, installFailedPreloadRecorder } from '@/core/failed-preloads';
import { _resetRefreshReloadForTest, refreshThenReload } from '@/core/refresh-reload';
import { _resetReloadSafetyForTest, showChunkFailurePrompt } from '@/core/reload-safety';
import { createGuestViewer, createMinimalViewer, type ViewerView } from '@/features/profile/data/viewer';
import { SportPrefsGate } from '@/features/sport-prefs/SportPrefsGate';
import { _resetCreateResumeForTest } from './create-resume';
import { useCreateEventEntry, type CreateEventEntry } from './use-create-event-entry';

// 按「重新載入」到真的重載之間（刷新缺檔最多 3 秒）：自動跳出的運動偏好要讓路，不可讓開團記號作廢；
// 使用者自己做的事仍照原規則作廢。用真的閘門、真的手動重載流程。
vi.mock('@/core/tally', async (original) => ({ ...(await original<typeof import('@/core/tally')>()), tally: () => undefined }));
vi.mock('@/core/route-loading', () => ({ beginRouteLoading: () => 1, endRouteLoading: () => undefined }));
vi.mock('./create-event-sheets-loader', () => ({
  getCreateEventSheets: () => ({}),
  loadCreateEventSheets: vi.fn(),
  scheduleCreateEventSheetsPrefetch: () => () => undefined,
}));
vi.mock('@/features/home/data/event-form-loader', () => ({ loadEventFormModal: () => Promise.reject(new Error('chunk')) }));
vi.mock('../../data/event-create-guard', () => ({ canCreateEvent: () => true }));
vi.mock('../../data/event-create-context', () => ({ createEventContextFromViewer: (v: ViewerView) => (v.uid ? {} : null) }));
vi.mock('@/features/sport-prefs/data', () => ({
  isSeenLocal: () => false,
  isSportPrefsEnabled: async () => true,
  loadOwnedSports: async () => [],
  markSeenLocal: () => undefined,
  SPORT_PREFS_OFF_KEY: 'x',
}));
vi.mock('@/features/sport-prefs/callables', () => ({ saveSportPrefs: async () => undefined }));
vi.mock('@/features/sport-prefs/SportPrefsModal', () => ({
  SportPrefsModal: () => <div id="sport-prefs-modal" class="modal open" aria-modal="true" />,
}));

const full = (uid = 'u1'): ViewerView => ({
  ...createMinimalViewer(uid),
  permissionSources: { rolePermissions: null, userGrants: [], customRoles: [] },
});
let entry: CreateEventEntry;
let view: ReturnType<typeof render>;
let reloadedAt = '';
/** 重載前才發現不能重載。 */
let blocked = false;
function Page({ value }: { value: ViewerView }) {
  entry = useCreateEventEntry(value, { resume: true });
  return <SportPrefsGate uid="u1" home />;
}
async function tick(ms: number): Promise<void> {
  for (let t = 0; t < ms; t += 100) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
      await vi.dynamicImportSettled();
    });
  }
}
const popup = (): Element | null => document.getElementById('sport-prefs-modal');

/** 等不到檔案而放棄、底部有「重新載入」；按下後刷新缺檔要 delay 毫秒。 */
async function pressReload(url: string, delay: number): Promise<void> {
  history.replaceState(null, '', url);
  detectCreateLanding();
  installFailedPreloadRecorder();
  const link = document.createElement('link');
  link.rel = 'modulepreload';
  link.href = '/assets/a-00000000.js';
  document.head.appendChild(link);
  link.dispatchEvent(new Event('error'));
  const manual = (): void => {
    void refreshThenReload({
      fetchImpl: () => new Promise((ok) => { setTimeout(() => ok(new Response('x')), delay); }),
      reload: () => { reloadedAt = location.pathname; },
      canReload: () => !blocked,
      onBlocked: () => undefined,
    });
  };
  showChunkFailurePrompt(manual, 'chunk-load');
  await act(async () => { view = render(<Page value={full()} />); });
  await tick(4_000);
  expect(createLanding.url).toMatch(/^\/create-event/);
  expect(popup()).toBeNull();
  document.querySelector<HTMLButtonElement>('[data-sw-reload-now]')!.click();
}
const resumed = (): string => `/?fcbCreate=${Date.now() - 5_000}`;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  reloadedAt = '';
  blocked = false;
});
afterEach(() => {
  cleanup();
  _resetReloadSafetyForTest();
  _resetRefreshReloadForTest();
  _resetFailedPreloadsForTest();
  _resetCreateResumeForTest();
  Object.assign(createLanding, { here: false, waiting: false, url: '', at: 0, step: 0, ad: '', byHand: false });
  document.querySelectorAll('link').forEach((node) => node.remove());
  document.body.innerHTML = '';
  history.replaceState(null, '', '/');
  vi.useRealTimers();
});

describe.each([['登入回來', resumed], ['專用網址', () => '/create-event']])('%s、放棄後按「重新載入」', (_name, url) => {
  it.each([200, 2_500, 5_000])('刷新要 %d 毫秒：運動偏好先不跳，重載後接著開團', async (delay) => {
    await pressReload(url(), delay);
    for (let t = 0; t < 4_000 && !reloadedAt; t += 100) {
      await tick(100);
      if (!reloadedAt) expect(popup()).toBeNull();
    }
    expect(reloadedAt).toBe('/create-event');
  });
});

it.each<[string, () => void | Promise<void>, string?]>([
  ['登出', () => act(async () => { view.rerender(<Page value={createGuestViewer()} />); })],
  ['換帳號', () => act(async () => { view.rerender(<Page value={full('u2')} />); })],
  ['取消登入', () => { window.dispatchEvent(new Event('fcb:create-void')); }],
  ['又按一次', () => act(async () => { void entry.onClick(); })],
  ['自己打開別的彈窗', () => { document.body.insertAdjacentHTML('beforeend', '<div aria-modal="true"></div>'); }],
  ['離開首頁', () => { history.replaceState(null, '', '/activities'); }, '/activities'],
])('按「重新載入」後、真的重載前%s：照樣作廢', async (_name, act_, path = '/') => {
  await pressReload(resumed(), 2_500);
  await tick(1_000);
  expect(createLanding.url).toBe('/create-event');
  await act_();
  await tick(3_000);
  expect(createLanding.url).toBe('');
  expect(reloadedAt).toBe(path);
});

it('最後沒有重載：不再讓路，運動偏好照常出來', async () => {
  blocked = true;
  await pressReload(resumed(), 2_500);
  await tick(2_400);
  expect(popup()).toBeNull();
  await tick(3_000);
  expect(reloadedAt).toBe('');
  expect(popup()).not.toBeNull();
});
