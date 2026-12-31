// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import type { JSX } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DirectoryUser } from '@/features/events/data/user-directory';
import { CoHostPanel } from './cohost-panel';
import { CoHostPickField } from './cohost-pick-field';

const mocks = vi.hoisted(() => ({
  users: [] as DirectoryUser[],
  load: vi.fn<(...args: unknown[]) => Promise<boolean>>(),
  scope: null as 'all' | 'connections' | null,
  capped: false,
}));
vi.mock('@/features/profile/data/viewer', () => ({
  useViewer: () => ({ uid: 'me', role: 'user' }),
  getSettledViewerRole: () => 'user',
}));
vi.mock('@/features/events/data/user-directory', () => ({
  onUserDirectoryChange: () => () => {},
  getUserDirectoryOwner: () => 'me',
  getUserDirectory: () => mocks.users,
  getUserDirectoryScope: () => mocks.scope,
  isUserDirectoryTruncated: () => mocks.capped,
  loadUserDirectory: mocks.load,
  searchUserDirectory: (users: DirectoryUser[], q: string) => users.filter(u => u.name.includes(q.trim())),
  verifyUserDirectorySelection: vi.fn(),
}));

const ct = (k: string): string => k;
const HINT = '僅能搜尋已關注與好友的用戶...';
const VIEWS: [string, () => JSX.Element][] = [
  ['建立表單欄位', () => <CoHostPickField ct={ct} value={[]} onChange={() => undefined} excludeUids={[]} />],
  ['人員頁面板', () => (
    <CoHostPanel mode="staff" ct={ct} coHosts={[]} canManage canLeave={false} excludeUids={[]}
      onAdd={async () => ({ added: 0, already: 0, coHostCount: 0 })} />
  )],
];

async function flush(): Promise<void> {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

beforeEach(() => {
  document.documentElement.lang = 'zh-TW';
  mocks.users = [{ uid: 'a', name: '甲', displayName: '甲', pictureUrl: '', role: 'user' }];
  mocks.load.mockReset().mockResolvedValue(true);
  mocks.scope = null;
  mocks.capped = false;
});
afterEach(cleanup);

describe.each(VIEWS)('協辦人找人範圍：%s', (_name, view) => {
  const input = (root: Element) => root.querySelector<HTMLInputElement>('.cpco-find input')!;
  const type = async (root: Element, value: string) => {
    await act(async () => { fireEvent.input(input(root), { target: { value } }); });
    await flush();
  };

  it('受限：灰字、沒有人、超過上限用共用文字；開放時照舊', async () => {
    mocks.scope = 'connections';
    mocks.capped = true;
    const limited = render(view());
    expect(input(limited.container).placeholder).toBe(HINT);
    await type(limited.container, '沒有');
    expect(limited.container.textContent).toContain('找不到符合的好友或關注');
    expect(limited.container.textContent).toContain('只列出前 500 位');
    cleanup();
    mocks.scope = 'all';
    const open = render(view());
    expect(input(open.container).placeholder).toBe('cohostSearch');
    await type(open.container, '沒有');
    expect(open.container.textContent).toContain('cohostNoMatch');
    expect(open.container.textContent).not.toContain('只列出前 500 位');
  });

  it('第一次輸入才載入，之後 focus 才確認', async () => {
    const { container } = render(view());
    act(() => { input(container).focus(); });
    await flush();
    expect(mocks.load).not.toHaveBeenCalled();
    await type(container, '甲');
    expect(mocks.load).toHaveBeenCalledTimes(1);
    act(() => { input(container).blur(); input(container).focus(); });
    await flush();
    expect(mocks.load).toHaveBeenCalledTimes(2);
    expect(mocks.load).toHaveBeenLastCalledWith({ recheck: true });
  });

  it('載入失敗顯示共用文字；再輸入與再 focus 都重試', async () => {
    mocks.users = [];
    mocks.load.mockResolvedValue(false);
    const { container } = render(view());
    await type(container, '甲');
    expect(container.textContent).toContain('資料載入失敗，請重試');
    await type(container, '甲甲');
    expect(mocks.load).toHaveBeenCalledTimes(2);
    mocks.load.mockResolvedValue(true);
    mocks.users = [{ uid: 'a', name: '甲', displayName: '甲', pictureUrl: '', role: 'user' }];
    await type(container, '甲');
    act(() => { input(container).blur(); input(container).focus(); });
    await flush();
    expect(container.textContent).not.toContain('資料載入失敗，請重試');
    expect(container.querySelector('.cpco-opt')?.textContent).toContain('甲');
  });
});
