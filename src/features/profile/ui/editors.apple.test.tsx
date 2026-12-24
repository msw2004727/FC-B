import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Apple 會員的首次登入視窗：多一欄暱稱、不問電子郵件；LINE 會員照舊。姓名一律假名。
const h = vi.hoisted(() => ({ apple: vi.fn(), save: vi.fn() }));
vi.mock('@/data/apple-member', () => ({ useAppleMember: h.apple }));
vi.mock('../data/profile-writes', async (original) => ({
  ...(await original<typeof import('../data/profile-writes')>()),
  saveFirstLoginProfile: h.save,
}));

import { readAppleName, setAppleName } from '@/data/apple-name';
import { setLocale } from '@/i18n/i18n';
import { getToasts, toast } from '@/ui/Toast';
import type { UserProfile } from '../data/profile-model';
import { FirstLoginEditor, needsFirstLogin } from './editors';

const UID = 'U-apple';
const NAME = '王測試';
const FILLED = { gender: '男', birthday: '2000/01/02', region: '台北市' };
const AGREED = { termsAcceptedAt: 't', privacyAcceptedAt: 'p' };
const profile = (extra: object = {}) => ({ uid: UID, _docId: UID, name: '新會員', displayName: '新會員', lastActive: null, ...extra }) as UserProfile;
const field = () => document.getElementById('fl-nickname') as HTMLInputElement | null;
const submit = () => fireEvent.click(document.querySelector('.fl-submit-btn')!);
const agree = () => fireEvent.click(document.getElementById('fl-legal-consent')!);
const onSaved = vi.fn();
const onClose = vi.fn();
const open = (extra: object = {}) => render(<FirstLoginEditor uid={UID} profile={profile(extra)} onSaved={onSaved} onClose={onClose} />);

beforeEach(async () => {
  await setLocale('zh-TW');
  localStorage.clear();
  sessionStorage.clear();
  toast.clear();
  h.apple.mockReset().mockReturnValue(true);
  h.save.mockReset().mockResolvedValue({});
  onSaved.mockReset();
  onClose.mockReset();
  setAppleName(UID, NAME);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('needsFirstLogin', () => {
  it.each([
    [{ ...FILLED, displayName: '新會員' }, true, true],
    [{ ...FILLED, displayName: '' }, true, true],
    [{ ...FILLED, displayName: '小傑' }, true, false],
    [{ displayName: '小傑' }, true, true],
    [{ displayName: '小傑' }, false, true],
    [{ ...AGREED, displayName: '小傑' }, true, false],
    [{ ...AGREED, displayName: '新會員' }, true, true],
    [AGREED, false, false],
    [{ gender: '男', birthday: '2000/01/02', termsAcceptedAt: 't' }, false, true],
    [{ ...FILLED, displayName: '新會員' }, false, false],
  ])('%j、Apple %s → %s', (data, apple, expected) => {
    expect(needsFirstLogin(data as never, apple)).toBe(expected);
  });
});

describe('Apple 會員', () => {
  it('第一欄是暱稱，預填 Apple 給的姓名；沒有電子郵件欄', () => {
    open();
    const fields = [...document.querySelectorAll('.fl-form .fl-field')];
    expect(fields[0]!.contains(field())).toBe(true);
    expect(fields).toHaveLength(4);
    expect(field()!.value).toBe(NAME);
    expect(fields[0]!.textContent).toContain('會公開顯示，可以用綽號。');
    expect(document.getElementById('fl-email')).toBeNull();
  });

  it('沒有給姓名：空白', () => {
    setAppleName(UID, null);
    open();
    expect(field()!.value).toBe('');
  });

  it('別的帳號的姓名：不拿來用', () => {
    setAppleName('U-other', NAME);
    open();
    expect(field()!.value).toBe('');
  });

  it('改過暱稱的老會員：用現在的暱稱，不理會姓名', () => {
    open({ displayName: '小傑' });
    expect(field()!.value).toBe('小傑');
  });

  it('按稍後：不寫入，姓名不留在記憶體、本機儲存與紀錄', () => {
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => undefined));
    open();
    expect(readAppleName(UID)).toBe(NAME);
    fireEvent.click(screen.getByText('稍後填寫'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
    expect(h.save).not.toHaveBeenCalled();
    expect(readAppleName(UID)).toBeNull();
    const kept = [localStorage, sessionStorage].flatMap((s) => Object.keys(s).map((k) => k + s.getItem(k)));
    expect(JSON.stringify([kept, logs.map((l) => l.mock.calls), getToasts()])).not.toContain(NAME);
    cleanup();
    open();
    expect(field()!.value).toBe('');
  });

  it('送出：暱稱一起存、不帶電子郵件，存好後姓名丟掉', async () => {
    open({ ...FILLED, email: 'old@example.com' });
    fireEvent.input(field()!, { target: { value: ' 小傑 ' } });
    agree();
    submit();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(h.save).toHaveBeenCalledWith(UID, { displayName: '小傑', ...FILLED, legalConsent: true });
    expect(onSaved).toHaveBeenCalledWith({ displayName: '小傑', name: '小傑', ...FILLED });
    expect(readAppleName(UID)).toBeNull();
  });

  it.each([['  ', '請填寫暱稱'], ['新會員', '這個暱稱不能用，請換一個']])('暱稱 %j：標紅、提示、不寫入', async (value, message) => {
    open(FILLED);
    fireEvent.input(field()!, { target: { value } });
    agree();
    submit();
    await waitFor(() => expect(field()!.className).toBe('fl-field--error'));
    expect(getToasts().map((x) => x.message)).toEqual([message]);
    expect(h.save).not.toHaveBeenCalled();
    fireEvent.input(field()!, { target: { value: '小傑' } });
    await waitFor(() => expect(field()!.className).toBe(''));
  });
});

describe('Apple 會員從活動打開', () => {
  it('只缺性別：不問暱稱與電子郵件，暱稱不動，Apple 給的姓名留著', async () => {
    render(<FirstLoginEditor uid={UID} profile={profile(AGREED)} needs={['gender']} onSaved={onSaved} onClose={onClose} />);
    expect(field()).toBeNull();
    expect(document.getElementById('fl-email')).toBeNull();
    const gender = document.getElementById('fl-gender') as HTMLSelectElement;
    gender.value = '女';
    await act(async () => { gender.dispatchEvent(new Event('change', { bubbles: true })); });
    submit();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(h.save).toHaveBeenCalledWith(UID, { gender: '女', legalConsent: false });
    expect(onSaved).toHaveBeenCalledWith({ gender: '女' });
    expect(readAppleName(UID)).toBe(NAME);
  });
});

describe('LINE 會員與還不知道時', () => {
  it('LINE 會員：沒有暱稱欄、有電子郵件，寫入不含暱稱', async () => {
    h.apple.mockReturnValue(false);
    open(FILLED);
    expect(field()).toBeNull();
    expect(document.getElementById('fl-email')).not.toBeNull();
    agree();
    submit();
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(h.save).toHaveBeenCalledWith(UID, { ...FILLED, legalConsent: true });
    expect(onSaved).toHaveBeenCalledWith(FILLED);
  });

  it('還不知道：先不畫', async () => {
    h.apple.mockReturnValue(null);
    open();
    await act(async () => { await Promise.resolve(); });
    expect(document.getElementById('first-login-modal')).toBeNull();
  });
});
