import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';

import { _resetOverlayBackForTest } from '@/core/overlay-back';
import { setLocale } from '@/i18n/i18n';

// F2 版 App（從登入框啟動、走原本的 createCustomToken、不看 consentVersion）配上有同意列的網站：
// 登得進去；後端沒有這次的同意紀錄，所以登入後同意框會再問一次。
const h = vi.hoisted(() => ({ call: vi.fn(), signIn: vi.fn(), current: null as { uid: string } | null }));
vi.mock('@/data/callables', () => ({ callFn: h.call }));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ auth: { currentUser: h.current } }), releaseFirebaseAuthHold: vi.fn() }));
vi.mock('@/data/auth', () => ({
  prepareAppSignIn: async () => ({ ok: true, generation: 1 }), signInWithAppToken: h.signIn, getCurrentUser: async () => null, signOutAndReload: vi.fn(),
}));

import { installIosLogin } from './bridge';
import { openIosLogin, startIosLogin } from './controller';
import { IosConsentGate } from './IosConsentGate';

const UID = `U${'a'.repeat(32)}`;
const PROFILE = { displayName: '假名', pictureUrl: null };
/** createCustomToken 的憑證：沒有登入方式標記。 */
const TOKEN = `x.${btoa(JSON.stringify({ uid: UID, claims: { role: 'user' } }))}.fake`;
const w = window as unknown as { webkit?: unknown; fcbIosLogin?: { begin(): Promise<{ ok: boolean; ticket: string }>; finish(...a: unknown[]): Promise<{ ok: boolean }> } };
const gate = (uid: string | null) => <LocationProvider><IosConsentGate uid={uid} /></LocationProvider>;

beforeEach(async () => {
  _resetOverlayBackForTest();
  await setLocale('zh-TW');
  localStorage.clear();
  h.signIn.mockReset().mockImplementation(async () => { h.current = { uid: UID }; });
  h.call.mockReset().mockResolvedValue({ accepted: false, currentVersion: 'ios-1' });
});
afterEach(() => {
  cleanup();
  delete w.webkit;
  delete w.fcbIosLogin;
  vi.unstubAllGlobals();
});

it('F2 版 App × 有同意列的網站：登入成功，之後再問一次同意', async () => {
  vi.stubGlobal('location', { ...window.location, origin: 'https://toosterx.com', pathname: '/', href: 'https://toosterx.com/' });
  const fetched = vi.fn();
  vi.stubGlobal('fetch', fetched);
  installIosLogin();
  // App 端照 F2 的 SiteLogin：只看 begin 的 ok 與 ticket，finish 帶 LINE 暱稱頭像
  w.webkit = { messageHandlers: { toosterxLogin: { postMessage: async () => {
    const { ok, ticket } = await w.fcbIosLogin!.begin();
    if (!ok) return { ok: false, code: 'L13' };
    return (await w.fcbIosLogin!.finish(ticket, TOKEN, PROFILE)).ok ? { ok: true } : { ok: false, code: 'L15' };
  } } } };
  const closed = vi.fn();
  const stop = openIosLogin(closed);
  await startIosLogin(true);
  expect(h.signIn.mock.calls).toEqual([[TOKEN, 1, PROFILE]]);
  expect(closed).toHaveBeenCalled();
  expect(fetched).not.toHaveBeenCalled();
  stop();

  const ui = render(gate(null));
  await act(() => { ui.rerender(gate(UID)); });
  await waitFor(() => expect(screen.getByRole('dialog', { name: 'iPhone App 補充說明' })).toBeTruthy());
  expect(h.call.mock.calls.map(([name, data]) => [name, (data as { action: string }).action])).toEqual([['iosAppConsent', 'status']]);
});
