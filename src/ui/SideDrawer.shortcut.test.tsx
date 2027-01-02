// 抽屜頂部膠囊（3B）：可加到桌面時改「加到桌面」並呼叫加到桌面；其他環境維持「下載APP」，點了開「下載 App」彈窗。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { useRef, useState } from 'preact/hooks';
import { LocationProvider } from 'preact-iso';

vi.mock('@/i18n/i18n', async (importOriginal) => ({
  ...(await importOriginal()),
  useT: () => (key: string) => key,
}));
const api = {
  canCreateShortcut: vi.fn(async () => false),
  createHomeShortcut: vi.fn(async () => true),
  known: false,
};
vi.mock('@/features/pwa/shortcut', () => ({
  canCreateShortcut: () => api.canCreateShortcut(),
  createHomeShortcut: () => api.createHomeShortcut(),
  knownCanCreateShortcut: () => api.known,
}));
import { _resetForTest } from '@/core/feature-registry';
import { SideDrawer } from './SideDrawer';
import { TopBar } from './TopBar';
import { getToasts, toast } from './Toast';

function Harness(): preact.JSX.Element {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <LocationProvider>
      <TopBar menuRef={trigger} drawerOpen={open} onMenuClick={() => setOpen(true)} />
      <SideDrawer open={open} onClose={() => setOpen(false)} returnFocusRef={trigger} />
    </LocationProvider>
  );
}

async function openDrawer(): Promise<HTMLButtonElement> {
  render(<Harness />);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '選單' }));
    await Promise.resolve();
    await Promise.resolve();
  });
  return document.getElementById('pwa-install-btn') as HTMLButtonElement;
}

beforeEach(() => {
  _resetForTest();
  toast.clear();
  api.canCreateShortcut.mockReset().mockResolvedValue(false);
  api.createHomeShortcut.mockReset().mockResolvedValue(true);
  api.known = false;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('抽屜加到桌面（3B）', () => {
  it('不能加入（一般瀏覽器、PWA、未認證）：維持「下載APP」，點了開「下載 App」彈窗，選單不跟著關', async () => {
    const btn = await openDrawer();
    expect(btn.textContent).toBe('下載APP');
    await act(async () => {
      fireEvent.click(btn);
      await Promise.resolve();
    });
    expect(api.createHomeShortcut).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(document.querySelector('.store-modal.store-marquee[open] .store-marquee__runner')).not.toBeNull());
    fireEvent.click(document.querySelector('.store-modal .ui-modal__close')!);
    await vi.waitFor(() => expect(document.querySelector('.store-modal')).toBeNull());
    expect(document.querySelector('#side-drawer.open')).not.toBeNull();
  });

  it('iOS App 內：不顯示下載按鈕，版本號仍在', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 ToosterXiOS/1.0');
    expect(await openDrawer()).toBeNull();
    expect(document.getElementById('home-version-tag')).not.toBeNull();
  });

  it('安卓 App 內：不顯示下載按鈕，版本號仍在', async () => {
    sessionStorage.setItem('fcb:android-app', '1');
    try {
      expect(await openDrawer()).toBeNull();
      expect(document.getElementById('home-version-tag')).not.toBeNull();
    } finally {
      sessionStorage.removeItem('fcb:android-app');
    }
  });

  it('可加入：字改「加到桌面」，點了呼叫加到桌面、不開教學', async () => {
    api.canCreateShortcut.mockResolvedValue(true);
    const btn = await openDrawer();
    expect(btn.textContent).toBe('ui.shortcut.drawer');
    expect(btn.title).toBe('ui.shortcut.name');
    await act(async () => {
      fireEvent.click(btn);
      await Promise.resolve();
    });
    expect(api.createHomeShortcut).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.store-modal')).toBeNull();
    expect(getToasts().length).toBe(0);
  });

  it('加到桌面失敗：跳提示', async () => {
    api.canCreateShortcut.mockResolvedValue(true);
    api.createHomeShortcut.mockResolvedValue(false);
    const btn = await openDrawer();
    await act(async () => {
      fireEvent.click(btn);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getToasts().map((x) => x.message)).toEqual(['ui.shortcut.failed']);
  });

  it('之前已判斷可加入：重開抽屜第一個畫面就是「加到桌面」，不先閃「下載APP」', () => {
    api.known = true;
    api.canCreateShortcut.mockReturnValue(new Promise<boolean>(() => undefined));
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: '選單' }));
    expect(document.getElementById('pwa-install-btn')!.textContent).toBe('ui.shortcut.drawer');
  });

  it('抽屜沒打開前不判斷', () => {
    render(<Harness />);
    expect(api.canCreateShortcut).not.toHaveBeenCalled();
  });
});
