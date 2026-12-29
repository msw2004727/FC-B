import { act, cleanup, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMinimalViewer, type ViewerView } from '@/features/profile/data/viewer';
import * as resumeModule from './create-resume';
import { useCreateEventEntry, type CreateEventEntry } from './use-create-event-entry';

// 接續程式下載得慢：下載完之前使用者已經離開、又回來。
const mocks = vi.hoisted(() => ({ waiting: [] as (() => void)[] }));
vi.mock('./create-resume-loader', () => ({
  loadCreateResume: () => new Promise((ok) => { mocks.waiting.push(() => ok(resumeModule)); }),
}));
vi.mock('./create-event-sheets-loader', () => ({
  getCreateEventSheets: () => null,
  loadCreateEventSheets: vi.fn(),
  scheduleCreateEventSheetsPrefetch: () => () => undefined,
}));
vi.mock('@/features/home/data/event-form-loader', () => ({ loadEventFormModal: async () => () => null }));
vi.mock('../../data/event-create-guard', () => ({ canCreateEvent: () => true }));
vi.mock('../../data/event-create-context', () => ({
  createEventContextFromViewer: (v: ViewerView) => (v.uid ? { capabilities: v.capabilities } : null),
}));

const USED = 'fcb:create-used';
const member: ViewerView = {
  ...createMinimalViewer('u1'),
  capabilities: ['create'],
  permissionSources: { rolePermissions: null, userGrants: [], customRoles: [] },
};
let entry: CreateEventEntry;
function Probe() {
  entry = useCreateEventEntry(member, { resume: true });
  return null;
}
const go = (url: string): void => history.replaceState(null, '', url);
async function mount(): Promise<ReturnType<typeof render>> {
  let view!: ReturnType<typeof render>;
  await act(async () => { view = render(<Probe />); });
  return view;
}
/** 所有還在等的下載一起完成（同一個檔，先要求的先拿到）。 */
async function downloaded(): Promise<void> {
  await act(async () => { mocks.waiting.splice(0).forEach((ok) => ok()); });
  await act(async () => { await vi.advanceTimersByTimeAsync(600); });
}

describe('接續程式下載中', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    mocks.waiting.length = 0;
  });
  afterEach(() => {
    cleanup();
    resumeModule._resetCreateResumeForTest();
    go('/');
    vi.useRealTimers();
  });

  it('離開首頁、返回同一個網址後才下載完：不接續，記號拿掉', async () => {
    const url = `/?fcbCreate=${Date.now() - 1000}`;
    go(url);
    const first = await mount();
    go('/activities');
    first.unmount();
    go(url);
    await mount();
    await downloaded();
    expect(entry.formOpen).toBe(false);
    expect(location.search).toBe('');
  });

  it('首頁原地重掛：照常接續', async () => {
    go(`/?fcbCreate=${Date.now() - 1000}`);
    (await mount()).unmount();
    await mount();
    await downloaded();
    expect(entry.formOpen).toBe(true);
  });

  it.each([
    ['不是數字', () => 'm01a'],
    ['位數不對', () => '123'],
    ['已過期', () => String(Date.now() - 11 * 60_000)],
    ['未來的時間', () => String(Date.now() + 60_000)],
  ])('記號%s：離開首頁或取消登入都不存進本機', async (_name, value) => {
    go(`/?fcbCreate=${value()}`);
    const first = await mount();
    go('/activities');
    first.unmount();
    await downloaded();
    expect(localStorage.getItem(USED)).toBeNull();
    go(`/?fcbCreate=${value()}`);
    window.dispatchEvent(new CustomEvent('fcb:create-void'));
    expect(localStorage.getItem(USED)).toBeNull();
    expect(location.search).toBe('');
  });

  it.each([
    ['已過期', () => Date.now() - 11 * 60_000],
    ['未來的時間', () => Date.now() + 60_000],
  ])('記號%s：接續程式載入後才處理或取消登入，也不存進本機', async (_name, value) => {
    for (const cancel of [false, true]) {
      go(`/?fcbCreate=${value()}`);
      const view = await mount();
      await act(async () => { mocks.waiting.splice(0).forEach((ok) => ok()); });
      if (cancel) window.dispatchEvent(new CustomEvent('fcb:create-void'));
      await act(async () => { await vi.advanceTimersByTimeAsync(600); });
      expect(entry.formOpen).toBe(false);
      expect(location.search).toBe('');
      expect(localStorage.getItem(USED)).toBeNull();
      view.unmount();
    }
  });

  it('有效的記號：離開首頁後記成用過', async () => {
    const value = String(Date.now() - 1000);
    go(`/?fcbCreate=${value}`);
    const first = await mount();
    go('/activities');
    first.unmount();
    await downloaded();
    expect(localStorage.getItem(USED)).toBe(JSON.stringify([value]));
  });
});
