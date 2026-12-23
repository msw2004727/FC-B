// 接線測試：運動提醒泡泡由側邊選單的延後檔帶進來，和右上角選單、常駐的私訊抽屜一起跑（顧問 §3.2073 批 A）。
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { _resetSportFilterForTest, getActiveSport, sportReminder } from '@/core/sport-filter';
import { DmDrawer } from '@/features/inbox/dock/DmDrawer';
import { setLocale } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';
import { TopBar } from '@/ui/TopBar';
import { LazySideDrawer, _resetSideDrawerLoaderForTest, loadSideDrawer } from './LazySideDrawer';

vi.mock('@/features/events/data/events-repo', () => ({
  getEventsRepo: () => ({ getSnapshot: () => ({ active: [], terminal: [] }) }),
}));
vi.mock('@/features/profile/friends/use-friends', () => ({ loadFriendsModule: () => new Promise(() => undefined) }));
vi.mock('@/features/inbox/data/inbox-store', () => ({
  useInboxStore: () => ({ uid: 'x', threads: [], threadsStatus: 'ready', messages: [], messagesStatus: 'ready' }),
  ensureInboxStore: () => undefined,
}));

const noop = (): void => undefined;
const App = ({ dm = false }: { dm?: boolean }): preact.JSX.Element => (
  <LocationProvider>
    <TopBar drawerOpen={false} onMenuClick={noop} />
    <LazySideDrawer open={false} onClose={noop} user={null} onLogin={noop} loginPending={false} />
    <DmDrawer uid="me" open={dm} onClose={noop} />
  </LocationProvider>
);
const bubble = (): Element | null => document.querySelector('.sport-reminder');
async function choose(sport: string): Promise<void> {
  fireEvent.click(document.querySelector('#sport-picker-btn')!);
  await waitFor(() => expect(document.querySelector('#sport-picker-dropdown')!.classList.contains('open')).toBe(true));
  fireEvent.click(document.querySelector(`.sport-picker-item[data-sport="${sport}"]`)!);
}

beforeAll(async () => { await setLocale('zh-TW'); });
beforeEach(() => {
  localStorage.clear();
  window.history.replaceState({}, '', '/');
  _resetSportFilterForTest();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  _resetSideDrawerLoaderForTest();
  _resetSportFilterForTest();
});

it('選足球：出泡泡、不出吐司；收合中的私訊抽屜不算彈窗；可切回全部', async () => {
  await loadSideDrawer();
  const spy = vi.spyOn(toast, 'show');
  render(<App />);
  expect(document.querySelector('.dm-panel[aria-modal="true"]')).not.toBeNull();
  await waitFor(() => expect(sportReminder.pick).toBeDefined());
  await choose('football');
  await waitFor(() => expect(bubble()?.textContent).toContain('目前只顯示足球'));
  expect(bubble()!.closest('[aria-live="polite"]')).not.toBeNull();
  expect(spy).not.toHaveBeenCalled();
  fireEvent.click(document.querySelector('.sport-reminder__all')!);
  expect(getActiveSport()).toBe('all');
  expect(bubble()).toBeNull();
});

it('私訊抽屜打開時等它收合才出現', async () => {
  await loadSideDrawer();
  const view = render(<App dm />);
  await waitFor(() => expect(sportReminder.pick).toBeDefined());
  await choose('football');
  await act(() => new Promise((r) => setTimeout(r, 700)));
  expect(bubble()).toBeNull();
  view.rerender(<App />);
  await waitFor(() => expect(bubble()).not.toBeNull());
});

it('延後檔載入失敗：退回原吐司，沒有泡泡', async () => {
  vi.spyOn(console, 'error').mockImplementation(noop);
  const importer = vi.fn(() => Promise.reject(new Error('載入失敗')));
  _resetSideDrawerLoaderForTest(importer);
  await loadSideDrawer().catch(noop);
  const spy = vi.spyOn(toast, 'show');
  render(<App />);
  await choose('football');
  expect(spy).toHaveBeenCalledWith({ message: '已切換為 足球' });
  expect(bubble()).toBeNull();
});
