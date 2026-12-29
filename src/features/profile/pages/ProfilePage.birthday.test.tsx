// 賽事名單缺生日時帶 ?need=birthday 過來：個人頁打開只有生日必填的視窗；參數用完就清、返回只按一次。
// mock 設定照 ProfilePage.apple.test.tsx。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ getDoc: vi.fn(), save: vi.fn(), uid: 'U-1' }));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn(() => ({})), collection: vi.fn(() => ({})), query: vi.fn(() => ({})), where: vi.fn(() => ({})), limit: vi.fn(() => ({})),
  getDoc: h.getDoc, getDocs: vi.fn(async () => ({ docs: [], empty: true, size: 0, forEach: () => undefined })), serverTimestamp: () => 'ts',
}));
vi.mock('@/data/firebase', () => ({ getFirebase: vi.fn(async () => ({ db: {}, auth: { currentUser: { uid: h.uid } } })) }));
vi.mock('preact-iso', () => ({ useLocation: () => ({ route: vi.fn() }) }));
vi.mock('../data/profile-writes', async (original) => ({ ...(await original<object>()), saveFirstLoginProfile: h.save }));
vi.mock('../data/viewer', () => ({
  patchViewer: vi.fn(),
  useViewer: () => ({
    uid: h.uid, role: 'user', roleLevel: 1, teamIds: new Set<string>(), capabilities: [], displayName: null, pictureUrl: null, hasPermission: () => false,
  }),
}));
vi.mock('../data/attendance-summary', () => ({ loadUserAttendanceSummary: vi.fn(async () => null) }));
vi.mock('../components/legacy/LegacyProfileHeader', () => ({ LegacyProfileTopSection: () => null }));
vi.mock('../components/legacy/LegacyProfileSocialAndRelated', () => ({
  LegacyRelatedActivities: () => null, LegacySocialGrid: () => null,
  useRelatedActivitiesData: () => ({ state: { status: 'loading' }, retry: () => {}, reload: () => {} }),
}));
vi.mock('../components/legacy/LegacyIdentityCard', () => ({ LegacyIdentityCard: () => null }));
vi.mock('../components/legacy/LegacyLineNotifyCard', () => ({ LegacyLineNotifyCard: () => null }));
vi.mock('../components/legacy/LegacyProfileCards', () => ({ LegacyProfileInfoCard: () => null }));
vi.mock('../components/legacy/LegacyFavoritesCard', () => ({ LegacyFavoritesCard: () => null }));
vi.mock('../components/legacy/LegacyApplicationsCard', () => ({ LegacyApplicationsCard: () => null, useMyTeamApplications: () => null }));
vi.mock('../components/legacy/LegacyCompanionsCard', () => ({ LegacyCompanionsCard: () => null }));
vi.mock('../components/legacy/LegacyActivityRecordsCard', () => ({ LegacyActivityRecordsCard: () => null }));
vi.mock('@/features/pwa/shortcut', () => ({ canCreateShortcut: async () => false, createHomeShortcut: vi.fn(), knownCanCreateShortcut: () => false }));
const gate = vi.hoisted(() => ({ shown: vi.fn() }));
vi.mock('@/features/sport-prefs/SportPrefsGate', () => ({ SportPrefsGate: () => { gate.shown(); return null; } }));

import { setLocale } from '@/i18n/i18n';
import { clearOwnProfileMemory } from '../data/own-profile-memory';
import ProfilePage from './ProfilePage';

const CONSENT = { termsAcceptedAt: '2026-06-01', privacyAcceptedAt: '2026-06-01' };
const TOURNAMENT = '/competitions/cp_1/entries/en_1/join';
let user: Record<string, unknown>;
let serial = 0;
const modal = () => document.getElementById('first-login-modal');
const opened = () => waitFor(() => expect(modal()).toBeTruthy());
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
const here = () => location.pathname + location.search;
const label = (id: string) => document.getElementById(id)!.closest('.fl-field')!.querySelector('label')!.textContent;

beforeEach(async () => {
  await setLocale('zh-TW');
  localStorage.clear();
  clearOwnProfileMemory();
  serial += 1;
  h.uid = `U-${serial}`;
  user = { ...CONSENT };
  h.getDoc.mockReset().mockImplementation(async () => ({ exists: () => true, id: h.uid, data: () => ({ uid: h.uid, ...user }) }));
  h.save.mockReset().mockResolvedValue({});
  gate.shown.mockReset();
  history.pushState({ from: 'cp' }, '', TOURNAMENT);
  history.pushState({ mark: 1 }, '', '/profile?need=birthday');
});
afterEach(async () => {
  cleanup();
  await settle();
  history.replaceState(null, '', '/');
});

describe('從賽事名單來補生日', () => {
  it('同意過、沒生日：只有生日必填；存好只寫生日，不接著問喜好運動', async () => {
    render(<ProfilePage />);
    await opened();
    expect(label('fl-birthday-y')).toBe('生日 *必填這場活動需要');
    expect(label('fl-gender')).toBe('性別 非必填');
    expect(document.getElementById('fl-legal-consent')).toBeNull();
    for (const [id, value] of [['fl-birthday-y', '2000'], ['fl-birthday-m', '01'], ['fl-birthday-d', '02']] as const) {
      fireEvent.input(document.getElementById(id)!, { target: { value } });
      await act(async () => { document.getElementById(id)!.dispatchEvent(new Event('change', { bubbles: true })); });
    }
    fireEvent.click(document.querySelector('.fl-submit-btn')!);
    await waitFor(() => expect(modal()).toBeNull(), { timeout: 5000 });
    expect(h.save).toHaveBeenCalledWith(h.uid, { birthday: '2000/01/02', legalConsent: false });
    await settle();
    expect(gate.shown).not.toHaveBeenCalled();
  });

  it('按稍後：視窗關掉、網址沒有參數、不再跳；返回一次就回到賽事', async () => {
    render(<ProfilePage />);
    await opened();
    expect(here()).toBe('/profile');
    fireEvent.click(screen.getByRole('button', { name: '稍後填寫' }));
    await settle();
    expect(modal()).toBeNull();
    expect(here()).toBe('/profile');
    expect((history.state as { mark?: number }).mark).toBe(1);
    // 視窗關閉時自己那次返回是分兩步完成的；等它做完再按返回，兩次才不會落在同一個目標。
    await waitFor(() => expect(history.state).not.toHaveProperty('__overlay'));
    history.back();
    await waitFor(() => expect(here()).toBe(TOURNAMENT));
  });

  it.each([
    ['新會員', {}],
    ['三欄都有字的舊會員、生日認不得', { gender: '男', birthday: 'abc', region: '台北市' }],
  ])('還沒同意過（%s）：同一個視窗一起問同意，生日必填', async (_name, data) => {
    user = data;
    render(<ProfilePage />);
    await opened();
    expect(document.getElementById('fl-legal-consent')).toBeTruthy();
    expect(label('fl-birthday-y')).toBe('生日 *必填這場活動需要');
  });

  it('舊生日認不得也要重填；已有生日就不跳，參數照樣清掉', async () => {
    user = { ...CONSENT, birthday: 'abc' };
    const view = render(<ProfilePage />);
    await opened();
    view.unmount();
    clearOwnProfileMemory();
    await settle();
    history.replaceState({ mark: 1 }, '', '/profile?need=birthday');
    user = { ...CONSENT, birthday: '2000-01-02' };
    render(<ProfilePage />);
    await waitFor(() => expect(document.getElementById('profile-content')).toBeTruthy());
    await settle();
    expect(modal()).toBeNull();
    expect(here()).toBe('/profile');
  });

  it('平常進個人頁：同意過、沒生日也不跳', async () => {
    history.replaceState(null, '', '/profile');
    render(<ProfilePage />);
    await waitFor(() => expect(document.getElementById('profile-content')).toBeTruthy());
    await settle();
    expect(modal()).toBeNull();
  });
});
