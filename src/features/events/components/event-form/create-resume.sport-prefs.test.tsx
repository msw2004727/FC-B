import { act, cleanup, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createMinimalViewer,
  type ViewerView,
} from '@/features/profile/data/viewer';
import { SportPrefsLoader } from '@/features/home/components/SportPrefsLoader';
import * as sheetsModule from './create-event-sheets';
import { _resetCreateResumeForTest } from './create-resume';
import { useCreateEventEntry } from './use-create-event-entry';

// 首頁的兩個自動視窗放在一起：開頁帶著開團記號時，運動偏好讓路。
const spots = vi.hoisted(() => ({ markSeen: vi.fn(), enabled: vi.fn(async () => true) }));
vi.mock('@/features/sport-prefs/data', () => ({
  isSeenLocal: () => false,
  isSportPrefsEnabled: spots.enabled,
  loadOwnedSports: async () => [],
  markSeenLocal: spots.markSeen,
  SPORT_PREFS_OFF_KEY: 'fcb:spOff',
}));
vi.mock('@/features/sport-prefs/callables', () => ({ saveSportPrefs: vi.fn() }));
vi.mock('@/features/sport-prefs/SportPrefsModal', () => ({
  SportPrefsModal: () => <div id="sport-prefs-modal">sport-prefs</div>,
}));
vi.mock('./create-event-sheets-loader', () => ({
  getCreateEventSheets: () => sheetsModule,
  loadCreateEventSheets: async () => sheetsModule,
  scheduleCreateEventSheetsPrefetch: () => () => undefined,
}));
vi.mock('../../data/event-create-guard', () => ({ canCreateEvent: () => true }));
vi.mock('../../data/event-create-context', () => ({
  createEventContextFromViewer: (v: ViewerView) => (v.permissionSources?.rolePermissions ? {} : null),
}));

const loading = createMinimalViewer('u1');
const full: ViewerView = {
  ...createMinimalViewer('u1'),
  permissionSources: { rolePermissions: [], userGrants: [], customRoles: [] },
};

function Home({ viewer }: { viewer: ViewerView }) {
  const entry = useCreateEventEntry(viewer, { resume: true });
  return (
    <>
      <SportPrefsLoader uid={viewer.uid} due />
      {entry.overlays}
    </>
  );
}

async function tick(ms: number): Promise<void> {
  for (let i = 0; i < 5; i += 1) await act(async () => { await vi.dynamicImportSettled(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  for (let i = 0; i < 5; i += 1) await act(async () => { await vi.dynamicImportSettled(); });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  _resetCreateResumeForTest();
  history.replaceState(null, '', '/');
  vi.useRealTimers();
});

describe('開團接續與運動偏好', () => {
  it.each([
    ['資料超過 1.2 秒才到', 3000],
    ['資料很快就到', 200],
  ])('%s：開出開團、運動偏好不跳也不記看過', async (_name, wait) => {
    history.replaceState(null, '', `/?fcbCreate=${Date.now() - 1000}`);
    const view = render(<Home viewer={loading} />);
    await tick(wait);
    expect(screen.queryByText('sport-prefs')).toBeNull();
    await act(async () => { view.rerender(<Home viewer={full} />); });
    await tick(400);
    expect(screen.getByText('選擇活動類型')).toBeTruthy();
    await tick(3000);
    expect(spots.enabled).toHaveBeenCalled();
    expect(screen.queryByText('sport-prefs')).toBeNull();
    expect(spots.markSeen).not.toHaveBeenCalled();
  });

  it('對照：沒有開團記號時照常跳出', async () => {
    render(<Home viewer={full} />);
    await tick(1500);
    expect(screen.getByText('sport-prefs')).toBeTruthy();
  });
});
