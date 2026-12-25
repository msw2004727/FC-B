// 主頭像：上傳路徑與三欄、權限被拒時只換一次憑證、換完當下手上的本人資料就是新的。
import { act, cleanup, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  ref: vi.fn(), uploadString: vi.fn(), getDownloadURL: vi.fn(), targets: vi.fn(),
  call: vi.fn(), getIdToken: vi.fn(), picture: 'https://img.example/old.webp' as string | undefined, uid: 'U-1',
}));
vi.mock('firebase/storage', () => ({ ref: mocks.ref, uploadString: mocks.uploadString, getDownloadURL: mocks.getDownloadURL }));
vi.mock('@/data/storage', () => ({ getStorageUploadTargets: mocks.targets }));
vi.mock('@/data/callables', () => ({ callFn: mocks.call }));
vi.mock('@/data/auth', () => ({ getCurrentUser: vi.fn(async () => ({ uid: mocks.uid })) }));
vi.mock('@/data/firebase', () => ({
  getFirebase: vi.fn(async () => ({ db: {}, auth: { currentUser: { uid: mocks.uid, getIdToken: mocks.getIdToken } } })),
}));
vi.mock('firebase/firestore', () => ({
  collection: vi.fn((...parts: unknown[]) => parts),
  doc: vi.fn((...parts: unknown[]) => parts),
  query: vi.fn((...parts: unknown[]) => parts),
  where: vi.fn((...parts: unknown[]) => parts),
  getDoc: vi.fn(async (reference: unknown[]) => ({
    exists: () => reference[1] === 'users',
    data: () => ({ displayName: '小傑', role: 'user', teamIds: [], pictureUrl: mocks.picture }),
  })),
  getDocs: vi.fn(async () => ({ docs: [] })),
}));

import { emit } from '@/core/events';
import { getEventCommentAuthor } from '@/features/events/data/identity-snapshot';
import { AvatarReloginError, clearMainAvatar, uploadMainAvatarDataUrl } from './main-avatar';
import { useViewer, type ViewerView } from './viewer';

const DATA = 'data:image/webp;base64,AAAA';
const NEW_URL = 'https://img.example/new.webp';
const denied = () => Object.assign(new Error('denied'), { code: 'storage/unauthorized' });
const offline = () => Object.assign(new Error('offline'), { code: 'storage/retry-limit-exceeded' });
const primary = { tag: 'primary' };
const fallback = { tag: 'default' };

let viewer: ViewerView;
function Probe() {
  viewer = useViewer();
  return <output>{`${viewer.uid}:${viewer.pictureUrl}`}</output>;
}
const commentPhoto = () => getEventCommentAuthor(viewer as never).identitySnapshot.avatarUrl;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(Date, 'now').mockReturnValue(1766600000000);
  mocks.uid = 'U-1';
  mocks.picture = 'https://img.example/old.webp';
  mocks.targets.mockResolvedValue([{ bucket: 'gs://primary-bucket', service: primary }, { bucket: 'gs://default-bucket', service: fallback }]);
  mocks.ref.mockImplementation((_service: unknown, fullPath: string) => ({ fullPath }));
  mocks.uploadString.mockReset().mockImplementation(async (ref: unknown) => ({ ref }));
  mocks.getDownloadURL.mockResolvedValue('https://img.example/uploaded.webp');
  mocks.getIdToken.mockReset().mockResolvedValue('token');
  mocks.call.mockReset().mockImplementation(async (_name: string, request: object) => ({ success: true, avatarUrl: 'clear' in request ? '' : NEW_URL }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('上傳', () => {
  it('路徑、檔案設定與提交三欄逐字相符，回傳後端給的網址', async () => {
    await expect(uploadMainAvatarDataUrl('U-1', DATA)).resolves.toBe(NEW_URL);
    const path = 'images/users/U-1/identities/main/avatar_1766600000000';
    expect(mocks.ref.mock.calls).toEqual([[primary, path]]);
    expect(mocks.uploadString.mock.calls[0]!.slice(1)).toEqual([DATA, 'data_url', { cacheControl: 'public, max-age=86400', contentType: 'image/webp' }]);
    expect(mocks.call.mock.calls).toEqual([['commitMainIdentityAvatar', {
      avatarUrl: 'https://img.example/uploaded.webp', avatarStoragePath: path, avatarStorageBucket: 'primary-bucket',
    }]]);
    expect(mocks.getIdToken).not.toHaveBeenCalled();
  });

  it('第一個位置失敗改用第二個', async () => {
    mocks.uploadString.mockRejectedValueOnce(denied());
    await uploadMainAvatarDataUrl('U-1', DATA);
    expect(mocks.call.mock.calls[0]![1]).toMatchObject({ avatarStorageBucket: 'default-bucket' });
    expect(mocks.getIdToken).not.toHaveBeenCalled();
  });

  it('兩個位置都拒絕：換新憑證再試一次就成功', async () => {
    mocks.uploadString.mockRejectedValueOnce(denied()).mockRejectedValueOnce(denied());
    await expect(uploadMainAvatarDataUrl('U-1', DATA)).resolves.toBe(NEW_URL);
    expect(mocks.getIdToken.mock.calls).toEqual([[true]]);
    expect(mocks.uploadString).toHaveBeenCalledTimes(3);
  });

  it('換過憑證仍拒絕：只重試一次，請本人重新登入，不提交', async () => {
    mocks.uploadString.mockImplementation(async () => { throw denied(); });
    await expect(uploadMainAvatarDataUrl('U-1', DATA)).rejects.toBeInstanceOf(AvatarReloginError);
    expect(mocks.getIdToken).toHaveBeenCalledTimes(1);
    expect(mocks.uploadString).toHaveBeenCalledTimes(4);
    expect(mocks.call).not.toHaveBeenCalled();
  });

  it.each([
    ['都是網路失敗', [offline, offline]],
    ['一個拒絕、一個網路失敗', [denied, offline]],
  ])('%s：照原本的錯誤，不換憑證', async (_label, errors) => {
    for (const make of errors) mocks.uploadString.mockRejectedValueOnce(make());
    await expect(uploadMainAvatarDataUrl('U-1', DATA)).rejects.toMatchObject({ code: 'storage/retry-limit-exceeded' });
    expect(mocks.getIdToken).not.toHaveBeenCalled();
    expect(mocks.call).not.toHaveBeenCalled();
  });

  it('提交失敗：不重傳', async () => {
    mocks.call.mockRejectedValue(new Error('rejected'));
    await expect(uploadMainAvatarDataUrl('U-1', DATA)).rejects.toThrow('rejected');
    expect(mocks.uploadString).toHaveBeenCalledTimes(1);
  });
});

describe('換完當下的本人資料', () => {
  const open = async () => {
    render(<Probe />);
    await screen.findByText('U-1:https://img.example/old.webp');
  };

  it('上傳完成後立刻留言：帶的是新頭像', async () => {
    await open();
    await act(async () => { await uploadMainAvatarDataUrl('U-1', DATA); });
    expect(commentPhoto()).toBe(NEW_URL);
  });

  it('清除後立刻留言：頭像是空字串', async () => {
    await open();
    await act(async () => { await clearMainAvatar('U-1'); });
    expect(mocks.call.mock.calls).toEqual([['commitMainIdentityAvatar', { clear: true }]]);
    expect(viewer.pictureUrl).toBe('');
    expect(commentPhoto()).toBe('');
  });

  it('換帳號後才回來的結果：不動新帳號', async () => {
    await open();
    let finish!: () => void;
    mocks.call.mockReturnValue(new Promise((resolve) => { finish = () => resolve({ success: true, avatarUrl: NEW_URL }); }));
    const pending = uploadMainAvatarDataUrl('U-1', DATA);
    await vi.waitFor(() => expect(mocks.call).toHaveBeenCalled());
    mocks.picture = 'https://img.example/other.webp';
    mocks.uid = 'U-2';
    act(() => emit('auth:changed', { uid: 'U-2' }));
    await screen.findByText('U-2:https://img.example/other.webp');
    await act(async () => { finish(); await pending; });
    expect(viewer.uid).toBe('U-2');
    expect(viewer.pictureUrl).toBe('https://img.example/other.webp');
  });
});
