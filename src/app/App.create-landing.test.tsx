import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/preact';
import type { AuthUser } from '@/data/auth';
import { _resetFirebaseForTest } from '@/data/firebase';
import { _resetAutoLoginSuppressForTest, markAutoLoginSuppressed, suppressAutoLoginThisPage } from '@/data/login-redirect';
import { createLanding, detectCreateLanding } from '@/core/create-landing';
import { emit } from '@/core/events';
import { _resetForTest, registerFeatures } from '@/core/feature-registry';
import { _resetCreateResumeForTest } from '@/features/events/components/event-form/create-resume';
import { useCreateEventEntry, type CreateEventEntry } from '@/features/events/components/event-form/use-create-event-entry';
import { createGuestViewer, createMinimalViewer, type ViewerView } from '@/features/profile/data/viewer';
import { _setDictLoaderForTest, setLocale } from '@/i18n/i18n';
import { App } from './App';

// 真的 App 登入事件處理＋真的開團入口與接續程式；只換掉 LINE／Firebase 登入本身。
const auth = vi.hoisted(() => ({
  signIn: vi.fn<(options?: unknown) => Promise<AuthUser>>(),
  onAuthChanged: vi.fn<() => () => void>(),
}));
vi.mock('@/data/auth', () => ({
  signIn: auth.signIn,
  getCurrentUser: async () => null,
  onAuthChanged: auth.onAuthChanged,
  acknowledgeMobileLoginHint: vi.fn(),
  isLoginRedirectingError: (err: unknown) => (err as { isRedirecting?: unknown } | null)?.isRedirecting === true,
}));
vi.mock('@/features/home/data/event-form-loader', () => ({ loadEventFormModal: async () => () => null }));

let viewer: ViewerView;
let entry: CreateEventEntry;
function Home() {
  entry = useCreateEventEntry(viewer, { resume: true });
  return null;
}
const member = (): ViewerView => ({
  ...createMinimalViewer('u1'),
  capabilities: ['user.activity.basic_create'],
  permissionSources: { rolePermissions: null, userGrants: [], customRoles: [] },
});
async function pause(ms = 500): Promise<void> {
  await act(async () => { await new Promise((ok) => setTimeout(ok, ms)); });
}
/** 開頁：先換網址，再掛 App（和 main.tsx 同順序）。 */
async function open(): Promise<ReturnType<typeof render>> {
  history.replaceState(null, '', '/create-event?utm_source=facebook');
  detectCreateLanding();
  const view = render(<App />);
  await waitFor(() => expect(entry).toBeDefined());
  return view;
}
const marked = (): boolean => /fcb(Create|Ad)=/.test(location.search);

beforeEach(async () => {
  vi.resetAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  _resetAutoLoginSuppressForTest();
  _resetCreateResumeForTest();
  _resetFirebaseForTest();
  _resetForTest();
  viewer = createGuestViewer();
  entry = undefined as unknown as CreateEventEntry;
  auth.signIn.mockRejectedValue({ isRedirecting: true });
  auth.onAuthChanged.mockImplementation(() => {
    queueMicrotask(() => emit('auth:changed', { uid: null }));
    return () => undefined;
  });
  registerFeatures([{
    id: 'landing-test',
    status: 'enabled',
    routes: [{ path: '/', titleKey: 'nav.home', load: async () => ({ default: Home }) }],
    nav: [{ path: '/', labelKey: 'nav.home', icon: 'home', order: 2 }],
  }]);
  _setDictLoaderForTest(null);
  await setLocale('zh-TW');
});
afterEach(() => {
  cleanup();
  createLanding.here = createLanding.waiting = false;
  _resetCreateResumeForTest();
  _resetForTest();
  _resetFirebaseForTest();
  _setDictLoaderForTest(null);
  history.replaceState(null, '', '/');
});

describe('開團專用網址與 App 的自動登入', () => {
  it('一般訪客：App 接手登入一次，記號留著等登入', async () => {
    await open();
    await waitFor(() => expect(auth.signIn).toHaveBeenCalledWith({ auto: true }), { timeout: 3000 });
    await pause();
    expect(auth.signIn).toHaveBeenCalledTimes(1);
    expect(marked()).toBe(true);
  });

  it.each(['logout', 'cancel'] as const)('同分頁剛登出或剛取消（%s）後開專用網址：不送去登入，記號立刻拿掉', async (reason) => {
    markAutoLoginSuppressed(reason);
    _resetAutoLoginSuppressForTest(); // 整頁重開：只剩 sessionStorage 的旗標
    const view = await open();
    await pause(1200);
    expect(auth.signIn).not.toHaveBeenCalled();
    expect(marked()).toBe(false);
    expect(document.documentElement.hasAttribute('data-fcb-creating')).toBe(false);
    // 之後自己登入，不會突然跳出開團。
    viewer = member();
    view.rerender(<App />);
    act(() => { emit('auth:changed', { uid: 'u1' }); });
    await pause();
    expect(entry.formOpen).toBe(false);
  });

  it('要求先記下、等登入狀態確認時才發現要略過：同樣拿掉記號', async () => {
    auth.onAuthChanged.mockReturnValue(() => undefined);
    await open();
    await waitFor(() => expect(marked()).toBe(true));
    await pause();
    expect(marked()).toBe(true);
    suppressAutoLoginThisPage();
    act(() => { emit('auth:changed', { uid: null }); });
    await pause(50);
    expect(marked()).toBe(false);
    expect(auth.signIn).not.toHaveBeenCalled();
  });
});
