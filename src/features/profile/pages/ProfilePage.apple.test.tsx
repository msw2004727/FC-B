// 個人頁：Apple 會員多一張暱稱卡、能開手機通知時才有推播頁籤；LINE 會員與一般瀏覽器照舊。
// mock 設定照 ProfilePage.parallel.test.tsx。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 只 mock Firestore 與 Firebase 入口，走真的 loadOwnUserProfile（私密子文件嚴格讀取：讀取失敗＝整頁「無法載入」＋重試）。
const related = vi.hoisted(() => ({ calls: [] as string[] }));
const firestore = vi.hoisted(() => ({
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  updateDoc: vi.fn(),
}));
const auth = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('firebase/auth', () => ({ getIdTokenResult: auth.read }));

vi.mock('firebase/firestore', () => ({
  doc: vi.fn(() => ({})),
  collection: vi.fn(() => ({})),
  query: vi.fn(() => ({})),
  where: vi.fn(() => ({})),
  limit: vi.fn(() => ({})),
  getDoc: firestore.getDoc,
  getDocs: firestore.getDocs,
  updateDoc: firestore.updateDoc,
  serverTimestamp: () => 'ts',
}));
vi.mock('@/data/firebase', () => ({
  getFirebase: vi.fn(async () => ({ db: {}, auth: { currentUser: { uid: viewerState.uid, getIdToken: avatar.token } } })),
}));
const avatar = vi.hoisted(() => ({ put: vi.fn(), call: vi.fn(), token: vi.fn() }));
vi.mock('firebase/storage', () => ({
  ref: (_service: unknown, fullPath: string) => ({ fullPath }),
  uploadString: avatar.put,
  getDownloadURL: async () => 'https://img.example/uploaded.webp',
}));
vi.mock('@/data/storage', () => ({
  getStorageUploadTargets: async () => [{ bucket: 'gs://a', service: {} }, { bucket: 'gs://b', service: {} }],
}));
vi.mock('@/data/callables', async (original) => ({ ...(await original<object>()), callFn: avatar.call }));
vi.mock('@/features/events/components/event-form/ImageCropper', () => ({
  ImageCropper: ({ onConfirm }: { onConfirm: (dataUrl: string) => void }) => (
    <button type="button" onClick={() => onConfirm('data:image/webp;base64,AAAA')}>裁好</button>
  ),
}));
vi.mock('preact-iso', () => ({
  useLocation: () => ({ route: vi.fn() }),
}));
const viewerState = vi.hoisted(() => ({ pending: false, uid: 'U-1', patch: vi.fn() }));
vi.mock('../data/viewer', () => ({
  patchViewer: viewerState.patch,
  useViewer: () => (viewerState.pending ? {
    uid: null,
    authPending: true,
    role: 'guest',
    roleLevel: 0,
    teamIds: new Set<string>(),
    capabilities: [],
    displayName: null,
    pictureUrl: null,
    hasPermission: () => false,
  } : {
    uid: viewerState.uid,
    role: 'user',
    roleLevel: 1,
    teamIds: new Set<string>(),
    capabilities: [],
    displayName: null,
    pictureUrl: null,
    hasPermission: () => false,
  }),
}));
const summary = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('../data/attendance-summary', () => ({
  loadUserAttendanceSummary: summary.load,
}));

// 資料讀到之後才會渲染的各張卡，各自有獨立測試，這裡換成空元件。
vi.mock('../components/legacy/LegacyProfileHeader', async (original) => ({
  ...(await original<object>()),
  LegacyProfileTopSection: () => <div id="stub-header" />,
}));
// 測試同步更新：11-06 個人頁改版，頁面改用 useRelatedActivitiesData／useMyTeamApplications 讀資料給圖示列。
vi.mock('../components/legacy/LegacyProfileSocialAndRelated', () => ({
  LegacyRelatedActivities: () => null,
  LegacySocialGrid: () => null,
  useRelatedActivitiesData: (uid: string) => {
    related.calls.push(uid);
    return { state: { status: 'loading' }, retry: () => {}, reload: () => {} };
  },
}));
vi.mock('../components/legacy/LegacyIdentityCard', () => ({ LegacyIdentityCard: () => null }));
vi.mock('../components/legacy/LegacyLineNotifyCard', () => ({ LegacyLineNotifyCard: ({ appOnly }: { appOnly?: boolean }) => <div id="stub-push" data-app-only={String(appOnly)} /> }));
// 手機通知能不能用；它自己的判斷在 features/ios-push/wiring.test.tsx 驗。
const phone = vi.hoisted(() => ({ view: 'hidden', asked: [] as Array<string | null>, redraw: () => {} }));
vi.mock('@/features/ios-push/IosPushSlot', async () => {
  const { useState } = await import('preact/hooks');
  return {
    useIosPushView: (uid: string | null) => {
      const [, set] = useState(0);
      phone.redraw = () => set((n) => n + 1);
      phone.asked.push(uid);
      return uid ? phone.view : 'hidden';
    },
  };
});
vi.mock('../components/legacy/LegacyProfileCards', () => ({ LegacyProfileInfoCard: () => null }));
vi.mock('../components/legacy/LegacyFavoritesCard', () => ({ LegacyFavoritesCard: () => null }));
vi.mock('../components/legacy/LegacyApplicationsCard', () => ({
  LegacyApplicationsCard: () => null,
  useMyTeamApplications: () => null,
}));
vi.mock('../components/legacy/LegacyCompanionsCard', () => ({ LegacyCompanionsCard: () => null }));
const shortcut = vi.hoisted(() => ({
  can: vi.fn(async () => false),
  create: vi.fn(async () => true),
}));
vi.mock('@/features/pwa/shortcut', () => ({
  canCreateShortcut: () => shortcut.can(),
  createHomeShortcut: () => shortcut.create(),
  knownCanCreateShortcut: () => false,
}));
vi.mock('../components/legacy/LegacyActivityRecordsCard', () => ({ LegacyActivityRecordsCard: () => null }));

import { setLocale } from '@/i18n/i18n';
import { getToasts, toast } from '@/ui/Toast';
import { stubReducedMotion, watchActionRing } from '@/ui/action-ring-test-utils';
import { clearOwnProfileMemory } from '../data/own-profile-memory';
import ProfilePage from './ProfilePage';

const APP = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 ToosterXiOS/1.0';
const OLD = 'https://img.example/old.webp';
const NEW = 'https://img.example/new.webp';
const FILLED = { gender: '男', birthday: '2000/01/02', region: '台北市' };
let user: Record<string, unknown>;
let serial = 0;
const card = () => document.querySelector('.nickname-card');
const input = () => document.querySelector<HTMLInputElement>('.nickname-input');
const lineTab = () => document.getElementById('profile-quick-btn-line');
const ready = () => waitFor(() => expect(document.getElementById('profile-content')).toBeTruthy());
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

beforeEach(async () => {
  await setLocale('zh-TW');
  localStorage.clear();
  toast.clear();
  clearOwnProfileMemory();
  // 讀過的標記依會員代號記在模組內：每個案例用新的代號。
  serial += 1;
  phone.view = 'hidden';
  phone.asked = [];
  viewerState.uid = `U-${serial}`;
  viewerState.patch.mockReset();
  user = { ...FILLED, displayName: '小傑' };
  auth.read.mockReset().mockResolvedValue({ claims: { authSource: 'apple' } });
  firestore.getDoc.mockReset().mockImplementation(async () => ({ exists: () => true, id: viewerState.uid, data: () => ({ uid: viewerState.uid, ...user }) }));
  firestore.getDocs.mockReset().mockResolvedValue({ docs: [], empty: true, size: 0, forEach: () => undefined });
  firestore.updateDoc.mockReset().mockResolvedValue(undefined);
  avatar.put.mockReset().mockImplementation(async (ref: unknown) => ({ ref }));
  avatar.token.mockReset().mockResolvedValue('t');
  avatar.call.mockReset().mockImplementation(async (_name: string, request: object) => ({ success: true, avatarUrl: 'clear' in request ? '' : NEW }));
  summary.load.mockReset().mockResolvedValue({ attended: 0, expected: 0, noShow: 0 });
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(APP);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('哪些人看得到', () => {
  it('Apple 會員、不能開手機通知：有暱稱卡、沒有推播頁籤', async () => {
    render(<ProfilePage />);
    await ready();
    expect(card()!.textContent).toBe('暱稱與頭像小小傑編輯');
    expect(lineTab()).toBeNull();
    expect(document.getElementById('first-login-modal')).toBeNull();
  });

  it.each([['off', false], ['blocked', false], ['on', true]] as const)('Apple 會員、手機通知 %s：有推播頁籤，名稱與內容都不提 LINE', async (view, dot) => {
    phone.view = view;
    render(<ProfilePage />);
    await ready();
    await waitFor(() => expect(document.getElementById('stub-push')).toBeTruthy());
    expect(document.getElementById('stub-push')!.dataset['appOnly']).toBe('true');
    expect(`${lineTab()!.getAttribute('aria-label')}${lineTab()!.textContent}`).not.toContain('LINE');
    expect(lineTab()!.outerHTML.includes('dot')).toBe(dot);
  });

  it('從「開啟通知」進來、狀態晚一步才知道：頁籤出現後自動打開', async () => {
    history.replaceState(null, '', '/profile?open=line&focus=push');
    render(<ProfilePage />);
    await ready();
    await settle();
    expect(lineTab()).toBeNull();
    phone.view = 'off';
    act(() => phone.redraw());
    await waitFor(() => expect(lineTab()?.getAttribute('aria-expanded')).toBe('true'));
    history.replaceState(null, '', '/profile');
  });

  it('App 內的 LINE 會員、標記讀不到：沒有暱稱卡，LINE 推播頁籤照舊', async () => {
    for (const answer of [async () => ({ claims: { authSource: 'line' } }), async () => { throw new Error('offline'); }]) {
      auth.read.mockImplementationOnce(answer);
      const view = render(<ProfilePage />);
      await ready();
      await settle();
      expect(card()).toBeNull();
      expect(screen.queryByText('上傳頭像')).toBeNull();
      expect(document.querySelector('input[type="file"]')).toBeNull();
      expect(lineTab()).toBeTruthy();
      expect(document.getElementById('stub-push')!.dataset['appOnly']).toBe('false');
      expect(phone.asked.every((uid) => uid === null)).toBe(true);
      view.unmount();
      clearOwnProfileMemory();
      viewerState.uid += '-b';
    }
  });

  it('一般瀏覽器：不讀標記，畫面照舊', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0) Chrome/140');
    user = { displayName: '新會員', ...FILLED };
    render(<ProfilePage />);
    await ready();
    await settle();
    expect(auth.read).not.toHaveBeenCalled();
    expect(card()).toBeNull();
    expect(lineTab()).toBeTruthy();
    expect(document.getElementById('first-login-modal')).toBeNull();
  });

  it('還不知道是哪一種會員：先不畫內容，也不跳首登視窗', async () => {
    let answer!: (value: unknown) => void;
    auth.read.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    user = { displayName: '新會員' };
    render(<ProfilePage />);
    await settle();
    expect(document.getElementById('profile-content')).toBeNull();
    expect(document.getElementById('first-login-modal')).toBeNull();
    await act(async () => { answer({ claims: { authSource: 'apple' } }); });
    await waitFor(() => expect(document.getElementById('fl-nickname')).toBeTruthy());
    expect(lineTab()).toBeNull();
  });

  it('其他都填了、暱稱還是新會員：跳首登視窗', async () => {
    user = { ...FILLED, displayName: '新會員' };
    render(<ProfilePage />);
    await waitFor(() => expect(document.getElementById('fl-nickname')).toBeTruthy());
  });
});

describe('改暱稱', () => {
  const edit = async (value: string): Promise<void> => {
    render(<ProfilePage />);
    await ready();
    fireEvent.click(screen.getByText('編輯'));
    expect(input()!.value).toBe('小傑');
    fireEvent.input(input()!, { target: { value } });
    fireEvent.click(screen.getByText('儲存'));
    await settle();
  };

  it('存好：只寫暱稱，畫面與手上的本人資料換成新名字', async () => {
    await edit(' 阿傑 ');
    expect(firestore.updateDoc).toHaveBeenCalledTimes(1);
    expect(firestore.updateDoc.mock.calls[0]![1]).toEqual({ displayName: '阿傑', updatedAt: 'ts' });
    expect(viewerState.patch).toHaveBeenCalledWith(viewerState.uid, { displayName: '阿傑' });
    await waitFor(() => expect(input()).toBeNull());
    expect(card()!.textContent).toBe('暱稱與頭像阿阿傑編輯');
    expect(getToasts().map((x) => x.message)).toEqual(['暱稱已儲存']);
  });

  it('沒有改：不寫入，收起輸入框', async () => {
    await edit('小傑');
    expect(firestore.updateDoc).not.toHaveBeenCalled();
    expect(input()).toBeNull();
  });

  it.each([['', '請填寫暱稱'], ['新會員', '這個暱稱不能用，請換一個']])('%j：提示、不寫入、留在編輯', async (value, message) => {
    await edit(value);
    expect(firestore.updateDoc).not.toHaveBeenCalled();
    expect(input()).toBeTruthy();
    expect(getToasts().map((x) => x.message)).toEqual([message]);
  });

  it('存不進去：名字不變、留著打好的字可以再按', async () => {
    firestore.updateDoc.mockRejectedValue(new Error('permission-denied'));
    await edit('阿傑');
    expect(viewerState.patch).not.toHaveBeenCalled();
    expect(input()!.value).toBe('阿傑');
    expect(input()!.disabled).toBe(false);
    expect(getToasts().map((x) => x.message)).toEqual(['儲存失敗，請稍後再試']);
  });
});

describe('換頭像', () => {
  const picture = () => card()!.querySelector('img')?.getAttribute('src') ?? null;
  const button = (name: string) => screen.getByText(name).closest('button')!;
  const ringing = (name: string) => button(name).classList.contains('is-collapsed');
  const messages = () => getToasts().map((x) => x.message);
  const pick = async (file: File) => {
    const files = card()!.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(files, 'files', { configurable: true, value: [file] });
    await act(async () => { files.dispatchEvent(new Event('change', { bubbles: true })); });
  };
  const photo = (type = 'image/jpeg', name = 'a.jpg') => new File(['x'], name, { type });
  const open = async () => {
    render(<ProfilePage />);
    await ready();
    fireEvent.click(screen.getByText('編輯'));
    fireEvent.input(input()!, { target: { value: '打到一半' } });
  };
  const upload = async () => {
    await pick(photo());
    fireEvent.click(await screen.findByText('裁好'));
  };
  const denied = () => Object.assign(new Error('denied'), { code: 'storage/unauthorized' });
  beforeEach(() => { user['pictureUrl'] = OLD; });

  it('編輯前只有頭像；按編輯才有兩顆按鈕', async () => {
    render(<ProfilePage />);
    await ready();
    expect(picture()).toBe(OLD);
    expect(screen.queryByText('上傳頭像')).toBeNull();
    fireEvent.click(screen.getByText('編輯'));
    expect(button('上傳頭像').disabled).toBe(false);
    expect(button('清除頭像').disabled).toBe(false);
  });

  it('上傳中三顆都停用；完成先換手上的本人資料再提示，打到一半的暱稱還在', async () => {
    let commit!: () => void;
    avatar.call.mockReturnValue(new Promise((resolve) => { commit = () => resolve({ success: true, avatarUrl: NEW }); }));
    let shownAtPatch: string[] | null = null;
    viewerState.patch.mockImplementation(() => { shownAtPatch = messages(); });
    await open();
    await upload();
    await waitFor(() => expect(avatar.call).toHaveBeenCalled());
    expect([button('上傳中...'), button('清除頭像'), button('儲存')].map((x) => x.disabled)).toEqual([true, true, true]);
    fireEvent.submit(card()!);
    expect(picture()).toBe(OLD);
    await act(async () => { commit(); });
    await waitFor(() => expect(messages()).toEqual(['頭像已更新']));
    expect(viewerState.patch.mock.calls).toEqual([[viewerState.uid, { pictureUrl: NEW }]]);
    expect(shownAtPatch).toEqual([]);
    await waitFor(() => expect(button('上傳頭像').disabled).toBe(false));
    expect(picture()).toBe(NEW);
    expect(input()!.value).toBe('打到一半');
    expect(firestore.updateDoc).not.toHaveBeenCalled();
  });

  it('清除：顯示首字、清除鈕停用', async () => {
    await open();
    fireEvent.click(button('清除頭像'));
    await waitFor(() => expect(messages()).toEqual(['頭像已清除']));
    expect(viewerState.patch).toHaveBeenCalledWith(viewerState.uid, { pictureUrl: '' });
    expect(picture()).toBeNull();
    expect(card()!.querySelector('.profile-identity-avatar')!.textContent).toBe('打');
    expect(button('清除頭像').disabled).toBe(true);
  });

  it.each([
    ['上傳頭像', '上傳中...', '清除頭像', '頭像已更新'],
    ['清除頭像', '清除頭像', '上傳頭像', '頭像已清除'],
  ])('%s：只有按的那顆轉圈，成功打勾後展開、才提示', async (name, busyName, other, message) => {
    let commit!: () => void;
    avatar.call.mockImplementation((_name: string, request: object) => new Promise((resolve) => {
      commit = () => resolve({ success: true, avatarUrl: 'clear' in request ? '' : NEW });
    }));
    await open();
    const watch = watchActionRing();
    if (name === '上傳頭像') await upload();
    else fireEvent.click(button(name));
    await waitFor(() => expect(ringing(busyName)).toBe(true));
    expect(button(busyName).getAttribute('aria-label')).toBe(busyName);
    expect(button(busyName).getAttribute('aria-busy')).toBe('true');
    expect([ringing(other), ringing('儲存')]).toEqual([false, false]);
    await waitFor(() => expect(avatar.call).toHaveBeenCalled());
    await act(async () => { commit(); });
    await waitFor(() => expect(button(busyName).querySelector('.signup-ring-check')).not.toBeNull());
    expect(messages()).toEqual([]);
    await waitFor(() => expect(messages()).toEqual([message]));
    await waitFor(() => expect(document.querySelector('.action-ring-btn')).toBeNull());
    expect(watch.seen.has('check')).toBe(true);
    expect(button('儲存').disabled).toBe(false);
    watch.stop();
  });

  it.each([['上傳頭像', '上傳中...'], ['清除頭像', '清除頭像']])('%s失敗：不打勾、轉圈停下、可以再按', async (name, busyName) => {
    let refuse!: () => void;
    avatar.call.mockReturnValue(new Promise((_resolve, reject) => { refuse = () => reject(new Error('x')); }));
    await open();
    const watch = watchActionRing();
    if (name === '上傳頭像') await upload();
    else fireEvent.click(button(name));
    await waitFor(() => expect(ringing(busyName)).toBe(true));
    await waitFor(() => expect(avatar.call).toHaveBeenCalled());
    await act(async () => { refuse(); });
    await waitFor(() => expect(messages()).toEqual(['頭像更新失敗，請稍後再試']));
    await waitFor(() => expect(document.querySelector('.action-ring-btn')).toBeNull());
    expect(watch.seen.has('check')).toBe(false);
    expect(button(name).disabled).toBe(false);
    watch.stop();
  });

  it('減少動態：不轉圈，上傳中照樣有字', async () => {
    stubReducedMotion();
    try {
      let commit!: () => void;
      avatar.call.mockReturnValue(new Promise((resolve) => { commit = () => resolve({ success: true, avatarUrl: NEW }); }));
      await open();
      const watch = watchActionRing();
      await upload();
      await waitFor(() => expect(avatar.call).toHaveBeenCalled());
      expect(button('上傳中...').disabled).toBe(true);
      await act(async () => { commit(); });
      await waitFor(() => expect(messages()).toEqual(['頭像已更新']));
      expect(button('上傳頭像').disabled).toBe(false);
      expect(watch.seen.size).toBe(0);
      watch.stop();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('頭像載不到：顯示首字', async () => {
    render(<ProfilePage />);
    await ready();
    await settle();
    fireEvent.error(card()!.querySelector('img')!);
    expect(card()!.querySelector('.profile-identity-avatar')!.textContent).toBe('小');
  });

  it.each([
    ['提交失敗', () => { avatar.call.mockRejectedValue(new Error('x')); }, '頭像更新失敗，請稍後再試'],
    ['網路失敗', () => { avatar.put.mockImplementation(async () => { throw Object.assign(new Error('x'), { code: 'storage/retry-limit-exceeded' }); }); }, '頭像更新失敗，請稍後再試'],
    ['權限被拒', () => { avatar.put.mockImplementation(async () => { throw denied(); }); }, '請重新登入後再上傳頭像'],
  ])('%s：提示、維持舊頭像、可以再按', async (_label, fail, message) => {
    fail();
    await open();
    await upload();
    await waitFor(() => expect(messages()).toEqual([message]));
    expect(picture()).toBe(OLD);
    expect(viewerState.patch).not.toHaveBeenCalled();
    await waitFor(() => expect(button('上傳頭像').disabled).toBe(false));
  });

  it('權限被拒後換新憑證成功：正常完成', async () => {
    avatar.put.mockRejectedValueOnce(denied()).mockRejectedValueOnce(denied());
    await open();
    await upload();
    await waitFor(() => expect(messages()).toEqual(['頭像已更新']));
    expect(avatar.token.mock.calls).toEqual([[true]]);
    expect(picture()).toBe(NEW);
  });

  it('不收的檔案：不開裁切', async () => {
    await open();
    await pick(photo('application/pdf', 'a.pdf'));
    expect(messages()).toEqual(['請上傳 JPG / PNG / WebP 圖片']);
    toast.clear();
    const big = photo();
    Object.defineProperty(big, 'size', { value: 20 * 1024 * 1024 + 1 });
    await pick(big);
    expect(messages()).toEqual(['圖片太大，不能超過 20MB']);
    expect(screen.queryByText('裁好')).toBeNull();
  });

  it('離開頁面後才完成：手上的本人資料照換，不再提示', async () => {
    let commit!: () => void;
    avatar.call.mockReturnValue(new Promise((resolve) => { commit = () => resolve({ success: true, avatarUrl: NEW }); }));
    await open();
    await upload();
    await waitFor(() => expect(avatar.call).toHaveBeenCalled());
    cleanup();
    commit();
    await settle();
    expect(viewerState.patch).toHaveBeenCalledWith(viewerState.uid, { pictureUrl: NEW });
    expect(messages()).toEqual([]);
    // 再進來時伺服器還沒回：先畫的也是新頭像。
    firestore.getDoc.mockReturnValue(new Promise(() => undefined));
    render(<ProfilePage />);
    await waitFor(() => expect(card()).toBeTruthy());
    expect(picture()).toBe(NEW);
  });
});
