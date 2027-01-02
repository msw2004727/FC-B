import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DailyAppPrompt, promptedToday } from './DailyAppPrompt';
import { createLanding } from '@/core/create-landing';
import { StoreModal } from '@/features/app-download/StoreModal';

const state = vi.hoisted(() => ({
  ios: false, android: false, enabled: true,
  viewer: {} as { uid: string | null; authPending?: boolean; sportPromptDue?: boolean },
}));
vi.mock('@/features/profile/data/viewer', () => ({ useViewer: () => state.viewer }));
vi.mock('@/core/android-app', () => ({ isIosApp: () => state.ios, isAndroidApp: () => state.android }));
vi.mock('@/data/site-display', () => ({ readSiteDisplay: async () => ({ dailyAppPrompt: state.enabled }) }));
vi.mock('@/features/sport-prefs/data', () => ({ isSeenLocal: () => false, SPORT_PREFS_OFF_KEY: 'fcb:spOff' }));

const modal = () => document.querySelector('.store-modal');
async function tick(ms = 1600): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    await vi.dynamicImportSettled();
  });
}

beforeEach(() => {
  expect(StoreModal).toBeTypeOf('function');
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date('2027-01-02T15:59:50Z'));
  state.ios = state.android = createLanding.here = false;
  state.enabled = true;
  state.viewer = { uid: null };
  history.replaceState(null, '', '/');
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  createLanding.here = false;
  history.replaceState(null, '', '/');
});

it('訪客延後看到商店，關閉後同日回首頁不重複，台北跨日恢復', async () => {
  const r = render(<DailyAppPrompt />);
  await tick(1400);
  expect(modal()).toBeNull();
  await tick(200);
  expect(modal()?.classList.contains('store-marquee')).toBe(true);
  expect(modal()?.querySelector('.ui-modal__title')?.textContent).toBe('熱門活動不漏接\n搶先報名快一步！');
  expect(promptedToday()).toBe(true);
  const close = modal()!.querySelector('.modal-close')!;
  expect(close.textContent).toBe('點擊關閉');
  fireEvent.click(close);
  expect(modal()).toBeNull();
  r.unmount();
  const next = render(<DailyAppPrompt />);
  await tick();
  expect(modal()).toBeNull();
  next.unmount();
  vi.setSystemTime(new Date('2027-01-02T16:00:00Z'));
  state.viewer = { uid: 'member', sportPromptDue: false };
  render(<DailyAppPrompt />);
  await tick();
  expect(modal()).toBeTruthy();
});

it('點彈窗內文不關閉，點外面關閉後當日不重複', async () => {
  const r = render(<DailyAppPrompt />);
  await tick();
  const overlay = modal()!;
  const title = overlay.querySelector('.ui-modal__title')!;
  fireEvent.pointerDown(title);
  fireEvent.click(title);
  expect(modal()).toBe(overlay);
  fireEvent.pointerDown(overlay);
  fireEvent.click(overlay);
  expect(modal()).toBeNull();
  r.unmount();
  render(<DailyAppPrompt />);
  await tick();
  expect(modal()).toBeNull();
});

it.each(['/activities', '/events/123', '/teams', '/teams/123', '/profile'])('%s 直接進站也顯示，換頁當日不再提示', async path => {
  history.replaceState(null, '', path);
  const r = render(<DailyAppPrompt />);
  await tick();
  expect(modal()).toBeTruthy();
  fireEvent.click(modal()!.querySelector('.modal-close')!);
  r.unmount();
  history.replaceState(null, '', '/');
  render(<DailyAppPrompt />);
  await tick();
  expect(modal()).toBeNull();
});

it('收合的私訊抽屜不擋首頁提示', async () => {
  render(<div aria-hidden="true"><div aria-modal="true" /></div>);
  render(<DailyAppPrompt />);
  await tick();
  expect(modal()).toBeTruthy();
});

it('其他對話框已經關閉也不連續打擾', async () => {
  render(<DailyAppPrompt />);
  const other = render(<div aria-modal="true" />);
  await tick(100);
  other.unmount();
  await tick();
  expect(modal()).toBeNull();
  expect(promptedToday()).toBe(false);
});

it.each(['ios', 'android', 'off', 'login', 'sports', 'creating', 'landing', 'hidden', 'dialog', 'interact', 'storage', 'leave', 'other tab'])('%s 不自動開啟', async (kind) => {
  history.replaceState(null, '', '/teams');
  if (kind === 'ios' || kind === 'android') state[kind] = true;
  if (kind === 'off') state.enabled = false;
  if (kind === 'login') state.viewer.authPending = true;
  if (kind === 'sports') state.viewer = { uid: 'member', sportPromptDue: true };
  if (kind === 'creating') history.replaceState(null, '', '/?fcbCreate=1');
  if (kind === 'landing') createLanding.here = true;
  if (kind === 'hidden') vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  if (kind === 'storage') vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  const r = render(<DailyAppPrompt />);
  if (kind === 'dialog') render(<div aria-modal="true" />);
  if (kind === 'interact') fireEvent.pointerDown(document.body);
  if (kind === 'leave') r.unmount();
  if (kind === 'other tab') localStorage.setItem('fcb:app-download-last-shown', '2027/01/02');
  await tick();
  expect(modal()).toBeNull();
  expect(promptedToday()).toBe(kind === 'other tab');
});
