import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { useRef, useState } from 'preact/hooks';
import { LocationProvider } from 'preact-iso';
import { SideDrawer, type SideDrawerProps } from './SideDrawer';
import { TopBar } from './TopBar';
import { _resetForTest } from '@/core/feature-registry';
import { _resetOpenExternalForTest, _setLocationAssignForTest } from '@/core/open-external';
import type { RouteAccessContext } from '@/core/feature-types';
import { getTheme, setTheme } from '@/core/theme';
import { setLocale } from '@/i18n/i18n';
import * as i18nMod from '@/i18n/i18n';
import { getToasts, toast } from './Toast';
import * as authMod from '@/data/auth';
import { IOS_NOTICE_LABEL } from './ios-notice-label';

vi.mock('@/i18n/i18n', async (importOriginal) => ({
  ...(await importOriginal()),
  useT: () => (key: string) => key,
}));

function Harness({
  routeAccess = null,
  user = null,
  identity = null,
}: {
  routeAccess?: SideDrawerProps['routeAccess'];
  user?: SideDrawerProps['user'];
  identity?: SideDrawerProps['identity'];
} = {}): preact.JSX.Element {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <LocationProvider>
      <TopBar menuRef={trigger} drawerOpen={open} onMenuClick={() => setOpen(true)} />
      <SideDrawer
        open={open}
        onClose={() => setOpen(false)}
        returnFocusRef={trigger}
        routeAccess={routeAccess}
        user={user}
        identity={identity}
      />
    </LocationProvider>
  );
}

function openDrawer(): HTMLElement {
  const button = screen.getByRole('button', { name: '選單' });
  button.focus();
  fireEvent.click(button);
  return button;
}

function openMore(): HTMLElement {
  const more = screen.getByRole('button', { name: 'ui.sideDrawer.more' });
  fireEvent.click(more);
  return more;
}

beforeEach(() => {
  _resetForTest();
  toast.clear();
  history.replaceState(null, '', '/');
  setTheme('light');
  document.documentElement.style.fontSize = '';
  localStorage.removeItem('sporthub_font_size');
  localStorage.removeItem('admin_stealth');
});

afterEach(() => {
  cleanup();
  toast.clear();
  vi.restoreAllMocks();
  _resetOpenExternalForTest();
  Reflect.deleteProperty(window, 'matchMedia');
  _resetForTest();
  setTheme('light');
  document.documentElement.style.fontSize = '';
  localStorage.removeItem('sporthub_font_size');
  localStorage.removeItem('admin_stealth');
});

describe('SideDrawer 內測站功能進度圖示', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('內測站：每個入口文字右側有狀態圖示，鎖定入口為 closed、分享動作入口為 done', () => {
    vi.stubEnv('VITE_INTERNAL_TEST', '1');
    render(<Harness />);
    openDrawer();
    const items = Array.from(document.querySelectorAll('#drawer-menu .drawer-item'));
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) expect(item.querySelector('svg.drawer-status')).not.toBeNull();
    const manual = document.querySelector('#drawer-menu [data-action="share"] svg.drawer-status');
    const locked = document.querySelector('#drawer-menu [data-page="page-personal-dashboard"] svg.drawer-status');
    expect(manual?.getAttribute('data-status')).toBe('done');
    expect(locked?.getAttribute('data-status')).toBe('closed');
  });

  it('非內測站：完全不畫狀態圖示', () => {
    vi.stubEnv('VITE_INTERNAL_TEST', '0');
    render(<Harness />);
    openDrawer();
    expect(document.querySelector('#drawer-menu svg.drawer-status')).toBeNull();
  });
});

const CHROME_UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36';
const MINI_APP_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari Line/14.18.0 LIFF';

function spyAssign(): ReturnType<typeof vi.fn> {
  const assign = vi.fn();
  _setLocationAssignForTest(assign);
  return assign;
}

function installStaticEnv(kind: 'browser' | 'mini' | 'pwa'): void {
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(kind === 'mini' ? MINI_APP_UA : CHROME_UA);
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: kind === 'pwa' && query === '(display-mode: standalone)',
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
}

describe('SideDrawer 靜態頁（說明書、角色說明、隱私、條款）', () => {
  it.each([
    ['一般瀏覽器', 'browser'],
    ['Mini App', 'mini'],
    ['PWA 全螢幕', 'pwa'],
  ] as const)('LocationProvider 內 %s：不走 SPA，走整頁或另開', (_label, kind) => {
    history.replaceState(null, '', '/events/ce_1');
    installStaticEnv(kind);
    const assign = spyAssign();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    render(<Harness />);
    openDrawer();
    fireEvent.click(document.querySelector('[data-action="manual"]') as HTMLElement);
    // 說明書與角色說明成功後會關抽屜；法律連結只在打開時可點。
    openDrawer();
    fireEvent.click(document.querySelector('[data-action="apply-role"]') as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: '了解，前往聯繫' }));
    openDrawer();
    openMore();
    fireEvent.click(screen.getByRole('link', { name: 'ui.sideDrawer.privacyShort' }));
    fireEvent.click(screen.getByRole('link', { name: 'ui.sideDrawer.termsShort' }));
    expect(location.pathname).toBe('/events/ce_1');
    const paths = ['/manual.html', '/roles/', '/privacy', '/terms'];
    if (kind === 'browser') {
      expect(open).not.toHaveBeenCalled();
      expect(assign.mock.calls.map((call) => call[0])).toEqual(paths);
    } else {
      expect(assign).not.toHaveBeenCalled();
      expect(open.mock.calls).toEqual(paths.map((path) => [path, '_blank', 'noopener,noreferrer']));
    }
  });
});

// 測試同步更新（站長 2026-11-16 方案 C）：聲明在「⋯」小卡裡，顯示文字仍用 ui.sideDrawer.privacyShort／termsShort。
describe('SideDrawer 隱私權政策與服務條款連結', () => {
  it('用根目錄絕對路徑：在 /events/xxx 這種兩層路徑點開不會變成 /events/privacy.html（Opus 終審 P2）', () => {
    history.replaceState(null, '', '/events/ce_1');
    render(<Harness />);
    openDrawer();
    openMore();
    expect(screen.getByRole('link', { name: 'ui.sideDrawer.privacyShort' }).getAttribute('href')).toBe('/privacy');
    expect(screen.getByRole('link', { name: 'ui.sideDrawer.termsShort' }).getAttribute('href')).toBe('/terms');
  });
});

describe('SideDrawer 鎖定項目', () => {
  it.each([
    ['iPhone App', 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) Mobile/15E148 ToosterXiOS/1.0', false, false],
    ['網站', 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) Version/27.2 Mobile/15E148 Safari/604.1', false, true],
    ['LINE', 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) Mobile/15E148 Safari Line/15.0.0', false, true],
    ['Android App', 'Mozilla/5.0 (Linux; Android 16) Chrome/140.0 Mobile Safari/537.36', true, true],
  ])('%s', (_name, ua, androidApp, shown) => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
    if (androidApp) sessionStorage.setItem('fcb:android-app', '1');
    try {
      render(<Harness />);
      openDrawer();
      const items = Array.from(document.querySelectorAll('.drawer-item'), (el) => el.textContent ?? '');
      const open = ['使用手冊', '分享網頁', '申請（俱樂部/場主/教練）'];
      expect(items).toEqual(shown ? ['個人數據🔒', '排行榜🔒', ...open] : open);
    } finally {
      sessionStorage.removeItem('fcb:android-app');
    }
  });
});

describe('SideDrawer iPhone App 補充說明連結', () => {
  const hrefs = (): Array<string | null> => Array.from(document.querySelectorAll('.dg-more-pop a'), (a) => a.getAttribute('href'));
  const stubUa = (ua: string): void => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
  };
  const IOS_APP_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 ToosterXiOS/1.0';

  afterEach(() => sessionStorage.removeItem('fcb:android-app'));

  it('iPhone App：緊接在隱私權後面，點了整頁開現行版', () => {
    stubUa(IOS_APP_UA);
    const assign = vi.fn();
    _setLocationAssignForTest(assign);
    render(<Harness />);
    openDrawer();
    openMore();
    expect(hrefs()).toEqual(['/privacy', '/ios-app-notice', '/terms']);
    const link = screen.getByRole('link', { name: 'iPhone App 補充說明' });
    fireEvent.click(link);
    expect(assign).toHaveBeenCalledWith('/ios-app-notice');
  });

  it.each([
    ['網站', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile/15E148 Safari/604.1', false],
    ['LINE', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari Line/14.0.0', false],
    ['Android App', 'Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile Safari/537.36', true],
  ])('%s：不顯示，選單內容與順序不變', (_name, ua, androidApp) => {
    stubUa(ua);
    if (androidApp) sessionStorage.setItem('fcb:android-app', '1');
    render(<Harness />);
    openDrawer();
    openMore();
    expect(hrefs()).toEqual(['/privacy', '/terms']);
    expect(document.querySelector('a[href^="/ios-app-notice"]')).toBeNull();
  });

  it('七種語言都有名稱且不重複用中文佔位', () => {
    expect(Object.keys(IOS_NOTICE_LABEL).sort()).toEqual(['en', 'ja', 'ko', 'th', 'vi', 'zh-CN', 'zh-TW']);
    for (const label of Object.values(IOS_NOTICE_LABEL)) expect(label).toContain('iPhone');
    expect(new Set(Object.values(IOS_NOTICE_LABEL)).size).toBe(7);
  });
});

describe('SideDrawer (legacy A DOM & CSS)', () => {
  it('M-001：#drawer-overlay 與 #side-drawer 常駐 DOM，開關靠 .open class 切換', () => {
    render(<Harness />);
    const overlay = document.getElementById('drawer-overlay');
    const drawer = document.getElementById('side-drawer');
    expect(overlay).not.toBeNull();
    expect(drawer).not.toBeNull();
    expect(overlay?.classList.contains('open')).toBe(false);
    expect(drawer?.classList.contains('open')).toBe(false);
    expect(drawer?.closest('.legacy-ui.legacy-chrome')).not.toBeNull();

    openDrawer();
    expect(overlay?.classList.contains('open')).toBe(true);
    expect(drawer?.classList.contains('open')).toBe(true);
  });

  it('U-002：點遮罩或按 Escape 關閉抽屜（移除 .open）並將焦點還回選單按鈕', () => {
    render(<Harness />);
    const btn = openDrawer();
    const overlay = document.getElementById('drawer-overlay')!;
    const drawer = document.getElementById('side-drawer')!;
    fireEvent.click(overlay);
    expect(drawer.classList.contains('open')).toBe(false);
    expect(document.activeElement).toBe(btn);

    openDrawer();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(drawer.classList.contains('open')).toBe(false);
  });

  it('U-001：支援左滑超過寬度 1/3 關閉手勢，位移不足則彈回不關閉', () => {
    render(<Harness />);
    openDrawer();
    const drawer = document.getElementById('side-drawer')!;
    Object.defineProperty(drawer, 'offsetWidth', { value: 270, configurable: true });

    // 位移不足（-40px < 90px）不關閉
    fireEvent.touchStart(drawer, { touches: [{ clientX: 200, clientY: 100 }] });
    fireEvent.touchMove(drawer, { touches: [{ clientX: 160, clientY: 102 }] });
    fireEvent.touchEnd(drawer);
    expect(drawer.classList.contains('open')).toBe(true);

    // 左滑超過 1/3（-120px > 90px）關閉
    fireEvent.touchStart(drawer, { touches: [{ clientX: 200, clientY: 100 }] });
    fireEvent.touchMove(drawer, { touches: [{ clientX: 80, clientY: 102 }] });
    fireEvent.touchEnd(drawer);
    expect(drawer.classList.contains('open')).toBe(false);
  });

  it('M-008：有權限條件的入口（日誌中心）依登入者權限顯示或隱藏', () => {
    const base: RouteAccessContext = {
      uid: 'U_x',
      role: 'admin',
      roleLevel: 4,
      capabilities: [],
      hasPermission: () => false,
    };
    const view = render(<Harness routeAccess={base} />);
    openDrawer();
    expect(document.querySelector('[data-page="page-admin-logs"]')).toBeNull();
    view.unmount();

    render(
      <Harness
        routeAccess={{
          ...base,
          hasPermission: (c) => c === 'admin.logs.entry',
        }}
      />,
    );
    openDrawer();
    expect(document.querySelector('[data-page="page-admin-logs"]')).not.toBeNull();
  });

  it('M-004 & M-005：上鎖入口點擊提示「功能尚未開放」並關閉抽屜；申請入口打開說明彈窗', () => {
    render(<Harness />);
    openDrawer();
    const drawer = document.getElementById('side-drawer')!;
    const personalItem = drawer.querySelector('[data-page="page-personal-dashboard"]') as HTMLElement;
    expect(personalItem).not.toBeNull();
    expect(personalItem.textContent).toContain('🔒');

    fireEvent.click(personalItem);
    expect(getToasts().some((t) => t.message === '功能尚未開放')).toBe(true);
    expect(drawer.classList.contains('open')).toBe(false);

    openDrawer();
    const applyItem = drawer.querySelector('[data-action="apply-role"]') as HTMLElement;
    fireEvent.click(applyItem);
    expect(document.getElementById('role-application-notice-overlay')).not.toBeNull();
  });

  it('M-009 & M-010 & M-014 & M-015 & M-016：訪客顯示「? / 未登入 / 未登入」且無 LINE 登入鈕；管理員可點角色標籤切換隱身', () => {
    const guestView = render(<Harness />);
    openDrawer();
    // 測試同步更新：照 A（M-168）訪客頭像改為 guest-avatar-icon，不再顯示「?」。
    const guestAvatar = document.getElementById('drawer-avatar');
    expect(guestAvatar?.querySelector('svg.guest-avatar-icon')).not.toBeNull();
    expect(guestAvatar?.textContent).not.toBe('?');
    // 測試同步更新（B4-01）：「未登入」名字與角色標籤改走七語系（本檔 useT 回傳 key）
    expect(document.getElementById('drawer-name')?.textContent).toBe('ui.sideDrawer.guestName');
    expect(document.getElementById('drawer-role-tag')?.textContent).toBe('ui.sideDrawer.role.guest');
    expect(document.querySelector('#side-drawer .line-login-btn')).toBeNull();
    guestView.unmount();

    const adminAccess: SideDrawerProps['routeAccess'] = {
      uid: 'u1',
      role: 'admin',
      roleLevel: 4,
      displayName: 'Firestore Admin',
      pictureUrl: null,
      capabilities: [],
      hasPermission: () => true,
    };
    render(
      <Harness
        user={{ uid: 'u1', displayName: 'Auth Fallback', pictureUrl: null }}
        routeAccess={adminAccess}
        identity={{ identityId: 'secondary', displayName: '第二暱稱', avatarCandidates: [] }}
      />,
    );
    openDrawer();
    expect(document.getElementById('drawer-name')?.textContent).toBe('第二暱稱');
    // 測試同步更新：抽屜皇冠改用 A 的 has-identity-crown＋SVG（原本只加 class、畫面上沒有皇冠）
    expect(document.getElementById('drawer-avatar')?.classList.contains('has-identity-crown')).toBe(true);
    expect(document.querySelector('#drawer-avatar svg.identity-crown')).toBeTruthy();

    const roleTag = document.getElementById('drawer-role-tag')!;
    expect(roleTag.textContent).toBe('ui.sideDrawer.role.admin');
    fireEvent.click(roleTag);
    expect(getToasts().some((t) => t.message === '已開啟隱身模式')).toBe(true);
    expect(roleTag.style.opacity).toBe('0.45');
  });

  it('M-012：語言選單顯示 6 種語言（含國旗，不含简体中文）', () => {
    render(<Harness />);
    openDrawer();
    const select = document.getElementById('lang-select') as HTMLSelectElement;
    const options = Array.from(select.querySelectorAll('option')).map((o) => ({
      value: o.value,
      text: o.textContent,
    }));
    expect(options).toEqual([
      { value: 'zh-TW', text: '🇹🇼 繁中' },
      { value: 'en', text: '🇺🇸 EN' },
      { value: 'ja', text: '🇯🇵 日本語' },
      { value: 'ko', text: '🇰🇷 한국어' },
      { value: 'th', text: '🇹🇭 ไทย' },
      { value: 'vi', text: '🇻🇳 Tiếng Việt' },
    ]);
  });

  // 測試同步更新（站長 2026-11-13 方案一）：清除快取改名「遇到問題？重設並重新登入」小字鈕，確認框說清楚會登出、會重新載入。
  it('M-011：點「重設並重新登入」先跳確認框（標題、說明、取消／重設），取消不執行', () => {
    const gateSpy = vi.spyOn(authMod, 'signOutForCacheClear').mockResolvedValue(true);
    try {
      render(<Harness />);
      openDrawer();
      openMore();
      const resetBtn = document.querySelector('.drawer-reset-btn') as HTMLButtonElement;
      expect(resetBtn.textContent).toBe('ui.sideDrawer.reset');
      expect(document.querySelector('.drawer-clear-btn')).toBeNull();
      fireEvent.click(resetBtn);
      const modal = document.getElementById('app-confirm-modal')!;
      expect(modal).not.toBeNull();
      const box = modal.querySelector('[role="alertdialog"]')!;
      expect(box.getAttribute('aria-labelledby')).toBe('drawer-reset-title');
      expect(document.getElementById('drawer-reset-title')?.textContent).toBe('ui.sideDrawer.resetTitle');
      expect(document.getElementById('app-confirm-msg')?.textContent).toBe('ui.sideDrawer.resetBody');
      expect(document.getElementById('app-confirm-ok')?.textContent).toBe('ui.sideDrawer.resetConfirm');
      expect(document.getElementById('app-confirm-ok')?.classList.contains('drawer-reset-confirm-ok')).toBe(true);
      fireEvent.click(document.getElementById('app-confirm-cancel')!);
      expect(document.getElementById('app-confirm-modal')).toBeNull();
      expect(gateSpy).not.toHaveBeenCalled();
    } finally {
      gateSpy.mockRestore();
    }
  });

  // Grok 初審 P2／P3：確認框焦點進框、Esc 與實體返回鍵只關框不執行、抽屜不跟著關，關框焦點回重設鈕。
  it('重設確認框：開框焦點在取消鈕；Esc 只關框（不執行、抽屜仍開），焦點回重設鈕', () => {
    const gateSpy = vi.spyOn(authMod, 'signOutForCacheClear').mockResolvedValue(true);
    try {
      render(<Harness />);
      openDrawer();
      const moreBtn = openMore();
      const resetBtn = document.querySelector('.drawer-reset-btn') as HTMLButtonElement;
      act(() => { fireEvent.click(resetBtn); });
      expect(document.activeElement?.id).toBe('app-confirm-cancel');
      act(() => { fireEvent.keyDown(document.activeElement!, { key: 'Escape' }); });
      expect(document.getElementById('app-confirm-modal')).toBeNull();
      expect(gateSpy).not.toHaveBeenCalled();
      expect(document.getElementById('side-drawer')?.classList.contains('open')).toBe(true);
      expect(document.getElementById('drawer-more-pop')).not.toBeNull();
      expect(document.activeElement).toBe(resetBtn);
      // 框關了之後再按 Esc 先關「⋯」小卡（焦點回「⋯」），再按一次才關抽屜
      act(() => { fireEvent.keyDown(document, { key: 'Escape' }); });
      expect(document.getElementById('side-drawer')?.classList.contains('open')).toBe(true);
      expect(document.getElementById('drawer-more-pop')).toBeNull();
      expect(document.activeElement).toBe(moreBtn);
      act(() => { fireEvent.keyDown(document, { key: 'Escape' }); });
      expect(document.getElementById('side-drawer')?.classList.contains('open')).toBe(false);
    } finally {
      gateSpy.mockRestore();
    }
  });

  it('重設確認框：Tab／Shift+Tab 只在框內兩顆按鈕間循環，不跑到後面的抽屜', () => {
    render(<Harness />);
    openDrawer();
    openMore();
    act(() => { fireEvent.click(document.querySelector('.drawer-reset-btn') as HTMLButtonElement); });
    const cancel = document.getElementById('app-confirm-cancel')!;
    const ok = document.getElementById('app-confirm-ok')!;
    expect(document.activeElement).toBe(cancel);
    // 最後一顆按 Tab 回到第一顆；第一顆按 Shift+Tab 跳到最後一顆
    ok.focus();
    const tab = fireEvent.keyDown(ok, { key: 'Tab' });
    expect(tab).toBe(false);
    expect(document.activeElement).toBe(cancel);
    const shiftTab = fireEvent.keyDown(cancel, { key: 'Tab', shiftKey: true });
    expect(shiftTab).toBe(false);
    expect(document.activeElement).toBe(ok);
    // 框內中間的 Tab 交給瀏覽器（不攔）
    cancel.focus();
    expect(fireEvent.keyDown(cancel, { key: 'Tab' })).toBe(true);
    // 焦點已在框外（例如點到後面）時，Tab 拉回框內
    (document.querySelector('.drawer-reset-btn') as HTMLButtonElement).focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(document.activeElement).toBe(cancel);
    expect(document.getElementById('app-confirm-modal')).not.toBeNull();
  });

  it('重設確認框：實體返回鍵（popstate）只關框、不執行、抽屜仍開', () => {
    const gateSpy = vi.spyOn(authMod, 'signOutForCacheClear').mockResolvedValue(true);
    try {
      render(<Harness />);
      openDrawer();
      openMore();
      act(() => { fireEvent.click(document.querySelector('.drawer-reset-btn') as HTMLButtonElement); });
      expect(document.getElementById('app-confirm-modal')).not.toBeNull();
      act(() => { window.dispatchEvent(new PopStateEvent('popstate')); });
      expect(document.getElementById('app-confirm-modal')).toBeNull();
      expect(gateSpy).not.toHaveBeenCalled();
      expect(document.getElementById('side-drawer')?.classList.contains('open')).toBe(true);
    } finally {
      gateSpy.mockRestore();
    }
  });

  it('主題三段：選中項才在 Tab 順序；方向鍵移動選取、切換主題、焦點跟著走（循環）', () => {
    setTheme('light');
    render(<Harness />);
    openDrawer();
    const radios = Array.from(document.querySelectorAll('#side-drawer [role="radio"]')) as HTMLButtonElement[];
    const tabs = (): number[] => radios.map((r) => r.tabIndex);
    expect(tabs()).toEqual([0, -1, -1]);
    radios[0]!.focus();
    act(() => { fireEvent.keyDown(radios[0]!, { key: 'ArrowRight' }); });
    expect(getTheme()).toBe('dark');
    expect(document.activeElement).toBe(radios[1]);
    expect(tabs()).toEqual([-1, 0, -1]);
    act(() => { fireEvent.keyDown(radios[1]!, { key: 'ArrowDown' }); });
    expect(getTheme()).toBe('system');
    expect(document.activeElement).toBe(radios[2]);
    act(() => { fireEvent.keyDown(radios[2]!, { key: 'ArrowRight' }); });
    expect(getTheme()).toBe('light');
    expect(document.activeElement).toBe(radios[0]);
    act(() => { fireEvent.keyDown(radios[0]!, { key: 'ArrowLeft' }); });
    expect(getTheme()).toBe('system');
    act(() => { fireEvent.keyDown(radios[2]!, { key: 'ArrowUp' }); });
    expect(getTheme()).toBe('dark');
    expect(tabs()).toEqual([-1, 0, -1]);
  });

  // 測試同步更新（Grok 第三輪 P2）：登出段改走 signOutForCacheClear（同一道閘、失敗就停），
  // 其內部順序（Firebase → LINE 登出 → 旗標、閘門）由 auth.login-resume.test.ts 驗。
  it('清除快取：先走 signOutForCacheClear（當時 LIFF* 還在），之後才刪 LIFF*', async () => {
    const order: string[] = [];
    localStorage.setItem('LIFF_STORE:test:accessToken', 'token');
    const gateSpy = vi.spyOn(authMod, 'signOutForCacheClear').mockImplementation(async () => {
      order.push(localStorage.getItem('LIFF_STORE:test:accessToken') ? 'signOut(LIFF 還在)' : 'signOut(LIFF 已刪)');
      return true;
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      render(<Harness />);
      openDrawer();
      openMore();
      fireEvent.click(document.querySelector('.drawer-reset-btn') as HTMLButtonElement);
      await act(async () => {
        fireEvent.click(document.getElementById('app-confirm-ok')!);
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      expect(order).toEqual(['signOut(LIFF 還在)']);
      expect(localStorage.getItem('LIFF_STORE:test:accessToken')).toBeNull();
    } finally {
      gateSpy.mockRestore();
      error.mockRestore();
      localStorage.removeItem('LIFF_STORE:test:accessToken');
    }
  });

  it('清除快取與登出清同一份帳號資料清單（B1-05）：含活動快照、本人 QR、隱身開關與重試計數，主題不動', async () => {
    const seeded = ['fcb:events-snapshot:u1', 'shub_qr_uid', 'shub_qr_data', 'admin_stealth', 'shub_c_users'];
    for (const key of seeded) localStorage.setItem(key, 'x');
    localStorage.setItem('fcb-test-keep', 'keep');
    sessionStorage.setItem('_lineLoginRetryCount', '1');
    const gateSpy = vi.spyOn(authMod, 'signOutForCacheClear').mockResolvedValue(true);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      render(<Harness />);
      openDrawer();
      openMore();
      fireEvent.click(document.querySelector('.drawer-reset-btn') as HTMLButtonElement);
      await act(async () => {
        fireEvent.click(document.getElementById('app-confirm-ok')!);
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      for (const key of seeded) expect(localStorage.getItem(key)).toBeNull();
      expect(localStorage.getItem('fcb-test-keep')).toBe('keep');
      expect(sessionStorage.getItem('_lineLoginRetryCount')).toBeNull();
    } finally {
      gateSpy.mockRestore();
      error.mockRestore();
      for (const key of seeded) localStorage.removeItem(key);
      localStorage.removeItem('fcb-test-keep');
      sessionStorage.removeItem('_lineLoginRetryCount');
    }
  });

  it('清除快取時 Firebase 登出失敗：不刪 LIFF*、不清快取（Grok 第三輪 P2）', async () => {
    localStorage.setItem('LIFF_STORE:test:accessToken', 'token');
    localStorage.setItem('shub_c_users', '[]');
    const gateSpy = vi.spyOn(authMod, 'signOutForCacheClear').mockResolvedValue(false);
    try {
      render(<Harness />);
      openDrawer();
      openMore();
      fireEvent.click(document.querySelector('.drawer-reset-btn') as HTMLButtonElement);
      await act(async () => {
        fireEvent.click(document.getElementById('app-confirm-ok')!);
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      expect(gateSpy).toHaveBeenCalledOnce();
      expect(localStorage.getItem('LIFF_STORE:test:accessToken')).toBe('token');
      expect(localStorage.getItem('shub_c_users')).toBe('[]');
    } finally {
      gateSpy.mockRestore();
      localStorage.removeItem('LIFF_STORE:test:accessToken');
      localStorage.removeItem('shub_c_users');
    }
  });

  // 測試同步更新：照 A（M-055）sporthub_font_size 只存數字 16.5／18，最小級 15 時移除，開站腳本才能補上 px。
  it('cycles font size 15px -> 16.5px -> 18px on html style and localStorage sporthub_font_size', () => {
    render(<Harness />);
    openDrawer();
    const btn = document.getElementById('drawer-font-btn') as HTMLButtonElement;
    expect(btn).not.toBeNull();

    act(() => {
      fireEvent.click(btn);
    });
    expect(document.documentElement.style.fontSize).toBe('16.5px');
    expect(localStorage.getItem('sporthub_font_size')).toBe('16.5');
    expect(btn.classList.contains('font-m')).toBe(true);

    act(() => {
      fireEvent.click(btn);
    });
    expect(document.documentElement.style.fontSize).toBe('18px');
    expect(localStorage.getItem('sporthub_font_size')).toBe('18');
    expect(btn.classList.contains('font-l')).toBe(true);

    act(() => {
      fireEvent.click(btn);
    });
    expect(document.documentElement.style.fontSize).toBe('15px');
    expect(localStorage.getItem('sporthub_font_size')).toBeNull();
  });

  // 測試同步更新（站長 2026-11-13 方案一）：深色模式開關改成三段（淺色／深色／跟隨系統），只用圖示、以 aria-label／title 說明。
  it('主題三段：淺色／深色／跟隨系統，圖示鈕帶 aria-label 與 title，選中以 aria-checked 表示', () => {
    setTheme('light');
    render(<Harness />);
    openDrawer();
    const group = screen.getByRole('radiogroup', { name: 'ui.sideDrawer.theme' });
    const radios = Array.from(group.querySelectorAll('[role="radio"]')) as HTMLButtonElement[];
    expect(radios.map((r) => r.getAttribute('data-theme-choice'))).toEqual(['light', 'dark', 'system']);
    for (const r of radios) {
      const mode = r.getAttribute('data-theme-choice');
      expect(r.getAttribute('aria-label')).toBe(`ui.sideDrawer.theme_${mode}`);
      expect(r.getAttribute('title')).toBe(`ui.sideDrawer.theme_${mode}`);
      expect(r.querySelector('svg')).not.toBeNull();
    }
    const checked = (): string[] => radios.filter((r) => r.getAttribute('aria-checked') === 'true').map((r) => r.getAttribute('data-theme-choice')!);
    expect(checked()).toEqual(['light']);

    act(() => { fireEvent.click(screen.getByRole('radio', { name: 'ui.sideDrawer.theme_dark' })); });
    expect(getTheme()).toBe('dark');
    expect(localStorage.getItem('sporthub_theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(checked()).toEqual(['dark']);

    act(() => { fireEvent.click(screen.getByRole('radio', { name: 'ui.sideDrawer.theme_system' })); });
    expect(getTheme()).toBe('system');
    expect(localStorage.getItem('sporthub_theme')).toBeNull();
    expect(checked()).toEqual(['system']);

    act(() => { fireEvent.click(screen.getByRole('radio', { name: 'ui.sideDrawer.theme_light' })); });
    expect(getTheme()).toBe('light');
    expect(checked()).toEqual(['light']);
    expect(document.getElementById('theme-toggle')).toBeNull();
  });

  it('語言鈕：地球＋目前語言縮寫，原生下拉蓋在同一顆上；切成英文後縮寫變 EN', async () => {
    render(<Harness />);
    openDrawer();
    const select = document.getElementById('lang-select') as HTMLSelectElement;
    const pick = select.closest('label.drawer-lang')!;
    expect(pick.closest('.drawer-foot-slab')).not.toBeNull();
    expect(pick.querySelector('.drawer-lang-globe')).not.toBeNull();
    expect(pick.querySelector('.drawer-lang-code')?.textContent).toBe('繁中');
    expect(select.getAttribute('aria-label')).toBe('ui.sideDrawer.language');
    try {
      await act(async () => {
        select.value = 'en';
        // @testing-library/preact 的 fireEvent.change 實際送 input 事件；下拉的 onChange 要真的 change 事件
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await waitFor(() => expect(pick.querySelector('.drawer-lang-code')?.textContent).toBe('EN'), { timeout: 3000 });
    } finally {
      await act(async () => { await setLocale('zh-TW'); });
    }
  });

  it('切換語言時「正在載入語言」只給讀屏：保留 role=status，畫面上視覺隱藏', async () => {
    render(<Harness />);
    openDrawer();
    const select = document.getElementById('lang-select') as HTMLSelectElement;
    try {
      act(() => {
        select.value = 'en';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      const status = screen.getByRole('status');
      expect(status.textContent).toBe('ui.sideDrawer.loading');
      expect(status.classList.contains('drawer-sr-only')).toBe(true);
      // 載入中：縮寫先換成按下的語言、按鈕變淡、下拉 disabled 擋重複點擊
      const pick = select.closest('label.drawer-lang')!;
      expect(pick.querySelector('.drawer-lang-code')?.textContent).toBe('EN');
      expect(pick.classList.contains('is-loading')).toBe(true);
      expect(select.disabled).toBe(true);
      await waitFor(() => expect(screen.queryByText('ui.sideDrawer.loading')).toBeNull(), { timeout: 3000 });
      expect(pick.classList.contains('is-loading')).toBe(false);
      expect(pick.querySelector('.drawer-lang-code')?.textContent).toBe('EN');
    } finally {
      await act(async () => { await setLocale('zh-TW'); });
    }
  });

  it('切換語言失敗：縮寫跳回原語言、按鈕不再變淡，顯示原本的錯誤提示', async () => {
    const spy = vi.spyOn(i18nMod, 'setLocale').mockRejectedValueOnce(new Error('load failed'));
    try {
      render(<Harness />);
      openDrawer();
      const select = document.getElementById('lang-select') as HTMLSelectElement;
      const pick = select.closest('label.drawer-lang')!;
      await act(async () => {
        select.value = 'en';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('ui.sideDrawer.localeError'));
      expect(pick.querySelector('.drawer-lang-code')?.textContent).toBe('繁中');
      expect(pick.classList.contains('is-loading')).toBe(false);
      expect(select.disabled).toBe(false);
      expect(select.value).toBe('zh-TW');
    } finally {
      spy.mockRestore();
    }
  });

  it('聲明與重設收在「⋯」小卡；舊的深色開關、粉紅膠囊、清除快取鈕、底部小字列都拿掉', () => {
    render(<Harness />);
    openDrawer();
    const footer = document.querySelector('#side-drawer .drawer-foot')!;
    expect(footer.querySelector('.dg-more-btn')).not.toBeNull();
    expect(footer.querySelector('.dg-more-pop')).toBeNull();
    expect(screen.queryByRole('link', { name: 'ui.sideDrawer.privacyShort' })).toBeNull();
    const more = openMore();
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(more.getAttribute('aria-controls')).toBe('drawer-more-pop');
    const privacy = screen.getByRole('link', { name: 'ui.sideDrawer.privacyShort' });
    expect(privacy.closest('.dg-more-pop')).not.toBeNull();
    expect(privacy.getAttribute('href')).toBe('/privacy');
    expect(privacy.getAttribute('title')).toBe('隱私權政策');
    const terms = screen.getByRole('link', { name: 'ui.sideDrawer.termsShort' });
    expect(terms.getAttribute('href')).toBe('/terms');
    expect(terms.getAttribute('title')).toBe('服務條款');
    expect(footer.querySelector('.dg-more-pop .drawer-reset-btn.dg-danger')).not.toBeNull();
    expect(privacy.querySelector(':scope > .dg-label')?.textContent).toBe('ui.sideDrawer.privacyShort');
    expect(terms.querySelector(':scope > .dg-label')?.textContent).toBe('ui.sideDrawer.termsShort');
    expect(footer.querySelector('.drawer-reset-btn > .dg-label')?.textContent).toBe('ui.sideDrawer.reset');
    expect(document.querySelector('.drawer-legal-btn, .drawer-clear-btn, #theme-toggle, .toggle-switch, .drawer-foot-fine')).toBeNull();
    expect(document.querySelector('.drawer-foot-link, .drawer-foot-fine')).toBeNull();
  });

  it('選單依權限收成卡，每一列前面有專屬圖示（不是狀態圖示）', () => {
    render(<Harness />);
    openDrawer();
    const menu = document.getElementById('drawer-menu')!;
    const groups = menu.querySelectorAll(':scope > .dg-group');
    expect(groups).toHaveLength(1);
    expect(groups[0]!.classList.contains('dg-admin')).toBe(false);
    expect(groups[0]!.classList.contains('dg-super')).toBe(false);
    const items = groups[0]!.querySelectorAll(':scope > .drawer-item');
    expect(items).toHaveLength(5);
    for (const item of items) {
      const ico = item.querySelector(':scope > .dg-ico svg');
      expect(ico?.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(ico?.classList.contains('drawer-status')).toBe(false);
      const label = item.querySelector(':scope > .dg-label');
      expect(label?.textContent?.trim().length).toBeGreaterThan(0);
    }
    expect(menu.querySelector('.drawer-section-label')).toBeNull();
    expect(menu.querySelector('.drawer-divider')).toBeNull();
  });

  it('「⋯」：Enter／Space 各只切換一次、點外面關、焦點在小卡內時 Esc 還回「⋯」；確認框開著時點外面不關小卡', () => {
    render(<Harness />);
    const menuBtn = openDrawer();
    const more = screen.getByRole('button', { name: 'ui.sideDrawer.more' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(more.hasAttribute('aria-controls')).toBe(false);
    expect(document.getElementById('drawer-more-pop')).toBeNull();

    // 原生按鈕：Enter 在 keydown 後合成 click；Space 在 keyup 後合成 click。兩段都送，只切換一次。
    more.focus();
    act(() => {
      fireEvent.keyDown(more, { key: 'Enter' });
      fireEvent.click(more);
    });
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(more.getAttribute('aria-controls')).toBe('drawer-more-pop');
    expect(document.getElementById('drawer-more-pop')).not.toBeNull();

    act(() => {
      fireEvent.keyDown(more, { key: ' ' });
      fireEvent.keyUp(more, { key: ' ' });
      fireEvent.click(more);
    });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(more.hasAttribute('aria-controls')).toBe(false);
    expect(document.getElementById('drawer-more-pop')).toBeNull();
    expect(document.activeElement).toBe(more);

    act(() => { fireEvent.click(more); });
    act(() => { fireEvent.pointerDown(screen.getByRole('link', { name: 'ui.sideDrawer.privacyShort' })); });
    expect(document.getElementById('drawer-more-pop')).not.toBeNull();

    const panel = document.getElementById('side-drawer')!;
    panel.focus();
    const menuFocus = vi.spyOn(more, 'focus');
    act(() => { fireEvent.pointerDown(document.getElementById('drawer-menu')!); });
    expect(document.getElementById('drawer-more-pop')).toBeNull();
    expect(menuFocus).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(panel);
    expect(panel.classList.contains('open')).toBe(true);
    menuFocus.mockRestore();

    act(() => { fireEvent.click(more); });
    screen.getByRole('link', { name: 'ui.sideDrawer.privacyShort' }).focus();
    act(() => { fireEvent.keyDown(document, { key: 'Escape' }); });
    expect(document.getElementById('drawer-more-pop')).toBeNull();
    expect(document.activeElement).toBe(more);
    expect(panel.classList.contains('open')).toBe(true);

    act(() => { fireEvent.click(more); });
    act(() => { fireEvent.click(document.querySelector('.drawer-reset-btn')!); });
    expect(document.getElementById('app-confirm-modal')).not.toBeNull();
    expect(document.getElementById('drawer-more-pop')).not.toBeNull();
    act(() => { fireEvent.pointerDown(document.getElementById('drawer-menu')!); });
    expect(document.getElementById('drawer-more-pop')).not.toBeNull();
    expect(document.getElementById('app-confirm-modal')).not.toBeNull();

    act(() => { fireEvent.click(document.getElementById('app-confirm-cancel')!); });
    act(() => {
      fireEvent.pointerDown(document.getElementById('drawer-overlay')!);
      fireEvent.click(document.getElementById('drawer-overlay')!);
    });
    expect(document.getElementById('side-drawer')?.classList.contains('open')).toBe(false);
    expect(document.getElementById('drawer-more-pop')).toBeNull();
    expect(document.activeElement).toBe(menuBtn);
  });

  it('點語言選單關掉小卡時不把焦點搶回「⋯」', () => {
    render(<Harness />);
    openDrawer();
    const more = screen.getByRole('button', { name: 'ui.sideDrawer.more' });
    more.focus();
    act(() => { fireEvent.click(more); });
    expect(document.activeElement).toBe(more);
    expect(document.getElementById('drawer-more-pop')).not.toBeNull();
    const lang = document.getElementById('lang-select') as HTMLSelectElement;
    const focusSpy = vi.spyOn(more, 'focus');
    act(() => { fireEvent.pointerDown(lang); });
    expect(document.getElementById('drawer-more-pop')).toBeNull();
    expect(focusSpy).not.toHaveBeenCalled();
    lang.focus();
    expect(document.activeElement).toBe(lang);
    expect(document.getElementById('side-drawer')?.classList.contains('open')).toBe(true);
  });
});
