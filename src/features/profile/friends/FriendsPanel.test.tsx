import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ME = 'U' + 'a'.repeat(32);
const F1 = 'U' + 'b'.repeat(32);
const F2 = 'U' + 'c'.repeat(32);
const W1 = 'U' + 'd'.repeat(32);

const mocks = vi.hoisted(() => ({
  graph: null as unknown,
  loadGraph: vi.fn(),
  run: vi.fn(),
  prime: vi.fn(async () => undefined),
  confirm: vi.fn(async () => true),
  toast: vi.fn(),
  pm: vi.fn(),
  route: vi.fn(),
  summaries: {} as Record<string, unknown>,
}));
vi.mock('./friends-cache', () => {
  class SocialBusyError extends Error {}
  return {
    FRIENDS_MAX_ENTRIES: 500,
    loadGraph: mocks.loadGraph,
    loadAvatars: async () => ({}),
    peekGraph: () => mocks.graph,
    runSocialAction: mocks.run,
    SocialBusyError,
    subscribeFriends: () => () => undefined,
  };
});
vi.mock('../data/public-profile-cache', () => ({
  peekPublicSummary: (uid: string) => mocks.summaries[uid] ?? null,
  primePublicSummaries: mocks.prime,
}));
vi.mock('@/data/user-roles', async (orig) => ({ ...(await orig<typeof import('@/data/user-roles')>()), useUserRoles: () => ({}) }));
vi.mock('@/features/inbox/components/pm-dialog-store', () => ({ openPmDialog: mocks.pm }));
vi.mock('@/ui/AppConfirm', () => ({ appConfirm: mocks.confirm }));
vi.mock('@/ui/Toast', () => ({ toast: { show: mocks.toast } }));
vi.mock('preact-iso', () => ({ useLocation: () => ({ route: mocks.route }) }));

import { normalizeUserAttendanceSummary } from '../data/attendance-summary';
import { FriendsPanel } from './FriendsPanel';

function setGraph(entries: Record<string, { f: boolean; fr: boolean; n?: string }>) {
  mocks.graph = { owner: ME, entries, pendingOut: {}, pendingIn: {}, counts: { following: 0, friends: 0 }, prefs: {}, loadedAt: 0 };
}

function tab(name: string): HTMLElement {
  return screen.getAllByRole('tab').find((el) => el.textContent?.startsWith(name)) as HTMLElement;
}

function names(): string[] {
  return Array.from(document.querySelectorAll('tbody .ff-row')).map((tr) => tr.querySelector('.ff-pm')?.getAttribute('aria-label') ?? '');
}

beforeEach(() => {
  mocks.loadGraph.mockReset().mockResolvedValue({});
  mocks.run.mockReset();
  mocks.prime.mockClear();
  mocks.confirm.mockClear();
  mocks.toast.mockClear();
  mocks.pm.mockClear();
  mocks.summaries = {};
  setGraph({
    [F1]: { f: true, fr: true, n: '阿明' },
    [F2]: { f: false, fr: true, n: 'Betty' },
    [W1]: { f: true, fr: false, n: '小美' },
    ['U' + 'e'.repeat(32)]: { f: false, fr: false, n: '不在名單' },
  });
});

afterEach(() => cleanup());

describe('FriendsPanel', () => {
  it('「一起」：只算互為好友；沒有欄位顯示 --、排最後；關注的列空白；統計連自己一起讀', async () => {
    const co = (...ks: number[]) => ks.map((k) => 'h' + String(k).padStart(5, '0')).join('');
    const s = (uid: string, coEvents?: string) => normalizeUserAttendanceSummary(uid, coEvents === undefined ? { expectedCount: 1 } : { expectedCount: 1, coEvents });
    mocks.summaries = { [ME]: s(ME, co(1, 2, 3)), [F1]: s(F1, co(2, 9)), [F2]: s(F2), [W1]: s(W1, co(1, 2, 3)) };
    render(<FriendsPanel owner={ME} active />);
    const cell = (label: string) =>
      (screen.getByLabelText(label).closest('tr') as HTMLElement).querySelector('.ff-col-co')?.textContent;
    expect(cell('私訊 阿明')).toBe('1');
    expect(cell('私訊 Betty')).toBe('--');
    expect(cell('私訊 小美')).toBe('');
    fireEvent.click(screen.getByText('一起'));
    // 有數字的排前面；沒數字的（-- 與關注列）排最後、彼此依名字。
    expect(names()[0]).toBe('私訊 阿明');
    fireEvent.click(screen.getByText('一起'));
    expect(names()[0]).toBe('私訊 阿明');
    await waitFor(() => expect(mocks.prime).toHaveBeenCalledWith(expect.arrayContaining([ME])));
  });

  it('篩選：全部／好友／關注的人數與列', async () => {
    render(<FriendsPanel owner={ME} active />);
    expect(mocks.loadGraph).toHaveBeenCalledWith(ME, { force: true });
    expect(tab('全部').textContent).toContain('3');
    expect(tab('好友').textContent).toContain('2');
    expect(tab('關注').textContent).toContain('1');
    expect(names()).toHaveLength(3);
    fireEvent.click(tab('好友'));
    expect(names()).toHaveLength(2);
    expect(tab('好友').getAttribute('aria-selected')).toBe('true');
    fireEvent.click(tab('關注'));
    expect(names()).toEqual(['私訊 小美']);
    await waitFor(() => expect(mocks.prime).toHaveBeenCalled());
  });

  it('私訊鈕開對話框；名字欄可排序（aria-sort 切換）', () => {
    render(<FriendsPanel owner={ME} active />);
    const head = screen.getByText('名字').closest('th') as HTMLElement;
    expect(head.getAttribute('aria-sort')).toBe('ascending');
    const first = names();
    fireEvent.click(screen.getByText('名字'));
    expect(head.getAttribute('aria-sort')).toBe('descending');
    expect(names()).toEqual([...first].reverse());
    fireEvent.click(screen.getByLabelText('私訊 小美'));
    expect(mocks.pm).toHaveBeenCalledWith({ uid: W1, name: '小美' });
  });

  it('解除好友：確認後呼叫 unfriend；失敗提示並保留該列', async () => {
    mocks.run.mockRejectedValue({ code: 'INTERNAL' });
    render(<FriendsPanel owner={ME} active />);
    fireEvent.click(screen.getByLabelText('解除與 阿明 的好友'));
    await waitFor(() => expect(mocks.run).toHaveBeenCalledWith(ME, F1, 'unfriend'));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    expect(names()).toContain('私訊 阿明');
  });

  it('取消關注要確認，取消確認就不送出', async () => {
    mocks.confirm.mockResolvedValueOnce(false);
    render(<FriendsPanel owner={ME} active />);
    fireEvent.click(screen.getByLabelText('取消關注 小美'));
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalled());
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it('沒有人：空狀態；讀不到：錯誤文字', async () => {
    setGraph({});
    const { unmount } = render(<FriendsPanel owner={ME} active />);
    expect(screen.getByText('還沒有好友或關注的人')).toBeTruthy();
    unmount();
    mocks.graph = null;
    mocks.loadGraph.mockRejectedValue(new Error('x'));
    render(<FriendsPanel owner={ME} active />);
    await waitFor(() => expect(screen.getByText('名單讀取失敗，請稍後再試')).toBeTruthy());
  });

  it('滿 500 人顯示 N/500 與上限提示', () => {
    const entries: Record<string, { f: boolean; fr: boolean; n: string }> = {};
    for (let i = 0; i < 500; i += 1) entries['U' + i.toString(16).padStart(32, '0')] = { f: true, fr: false, n: `n${i}` };
    setGraph(entries);
    render(<FriendsPanel owner={ME} active />);
    expect(tab('全部').textContent).toContain('500/500');
    expect(screen.getByRole('status').textContent).toContain('500');
  });
});
