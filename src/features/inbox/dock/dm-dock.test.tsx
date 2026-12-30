// 左緣私訊書籤與抽屜：名單組成、首次紅點、打開才讀、點列開對話框、群組頁籤（後端未開放時不出現）。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { toast } from '@/ui/Toast';
import type { PmThread } from '../data/pm-repo';
import { setPmChatApi } from '../data/pm-chat-api';
import { createMemoryPmChatApi } from '../data/pm-chat-memory';
import {
  DM_SORT_KEY,
  buildDmRows,
  buildGroupRows,
  buildOtherRows,
  indexThreads,
  readDmSort,
  sortDmRows,
  sumUnread,
  writeDmSort,
} from './dm-dock-model';

const ME = `U${'0'.repeat(32)}`;
const A = `U${'1'.repeat(32)}`;
const B = `U${'2'.repeat(32)}`;
const C = `U${'3'.repeat(32)}`;
const D = `U${'4'.repeat(32)}`;

const friendsMod = vi.hoisted(() => ({
  graph: null as null | { entries: Record<string, unknown>; loadedAt: number },
  loadGraph: vi.fn(),
  loadAvatars: vi.fn(),
  peekGraph: vi.fn(),
  subscribeFriends: vi.fn(() => () => undefined),
}));
vi.mock('@/features/profile/friends/use-friends', () => ({
  loadFriendsModule: async () => friendsMod,
}));
const inbox = vi.hoisted(() => ({ threads: [] as PmThread[], ensure: vi.fn() }));
vi.mock('../data/inbox-store', () => ({
  useInboxStore: () => ({ uid: 'x', threads: inbox.threads, threadsStatus: 'ready', messages: [], messagesStatus: 'ready' }),
  ensureInboxStore: inbox.ensure,
}));
const dialog = vi.hoisted(() => ({ open: vi.fn(), openGroup: vi.fn() }));
vi.mock('../components/pm-dialog-store', () => ({ openPmDialog: dialog.open, usePmDialogTarget: () => null }));
vi.mock('../components/pm-group-store', () => ({ openPmGroupDialog: dialog.openGroup, usePmGroupTarget: () => null }));
const badge = vi.hoisted(() => ({ pmUnread: 0 }));
vi.mock('../data/inbox-badge', () => ({ useInboxBadgeCounts: () => ({ inboxUnread: 0, pmUnread: badge.pmUnread }) }));
vi.mock('preact-iso', () => ({ useLocation: () => ({ path: '/', url: '/', route: () => undefined }) }));
vi.mock('@/core/overlay-back', () => ({ pushOverlay: () => () => undefined }));

import { DmDrawer } from './DmDrawer';
import { DM_DOCK_SEEN_KEY, DmDock } from './DmDock';

const NOW = Date.now();
const ENTRIES = {
  [A]: { f: true, fr: true, n: '阿明' },
  [B]: { f: false, fr: true, n: 'Betty' },
  [C]: { f: true, fr: false, n: '小美' },
  [D]: { f: true, fr: true },
};
const THREADS: PmThread[] = [
  { id: 't1', peerUid: B, lastMessageBody: '明天見', lastMessageAt: NOW - 1000, unreadCount: 2 },
  { id: 't2', peerUid: D, lastMessageBody: '', lastMessageStatus: 'recalled', lastMessageAt: NOW - 5000, peerName: '舊名' },
];

describe('DmDock 書籤', () => {
  afterEach(() => {
    cleanup();
    window.localStorage.removeItem(DM_DOCK_SEEN_KEY);
    badge.pmUnread = 0;
  });
  // 必須是本 describe 第一個案例：抽屜模組還沒載入過（模組層快取）。
  it('抽屜模組載好之前不顯示書籤；出現時抽屜已以收合狀態掛著（站長 12-11：刷新後書籤比抽屜快）', async () => {
    window.localStorage.setItem(DM_DOCK_SEEN_KEY, '1');
    const { container } = render(<DmDock uid={ME} />);
    expect(screen.queryByRole('button', { name: '好友與私訊' })).toBeNull();
    const tab = await screen.findByRole('button', { name: '好友與私訊' });
    const drawer = container.querySelector('.dm-drawer');
    expect(drawer).not.toBeNull();
    expect(drawer?.className).not.toContain('is-open');
    fireEvent.click(tab);
    expect(container.querySelector('.dm-drawer')?.className).toContain('is-open');
  });
  it('第一次亮紅點，點過一次就記住不再亮；之後只有未讀私訊才亮', async () => {
    window.localStorage.removeItem(DM_DOCK_SEEN_KEY);
    const view = render(<DmDock uid={ME} />);
    const tab = await screen.findByRole('button', { name: '好友與私訊' });
    expect(tab.querySelector('.dm-dock-dot')).not.toBeNull();
    fireEvent.click(tab);
    expect(window.localStorage.getItem(DM_DOCK_SEEN_KEY)).toBe('1');
    expect(tab.querySelector('.dm-dock-dot')).toBeNull();
    view.unmount();
    render(<DmDock uid={ME} />);
    expect(screen.getByRole('button', { name: '好友與私訊' }).querySelector('.dm-dock-dot')).toBeNull();
    cleanup();
    badge.pmUnread = 3;
    render(<DmDock uid={ME} />);
    expect(screen.getByRole('button', { name: '好友與私訊' }).querySelector('.dm-dock-dot')).not.toBeNull();
  });
  it('位置凍結：頁面欄位輸入時也不收起（第三版拿掉所有自動收起）', async () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    render(<DmDock uid={ME} />);
    act(() => input.focus());
    const tab = await screen.findByRole('button', { name: '好友與私訊' });
    expect(tab.className).toBe('dm-dock-tab');
    input.remove();
  });
  it('打開時書籤跟著抽屜滑到右緣（is-open）；再點書籤＝收合', async () => {
    window.localStorage.setItem(DM_DOCK_SEEN_KEY, '1');
    render(<DmDock uid={ME} />);
    const tab = await screen.findByRole('button', { name: '好友與私訊' });
    expect(tab.className).toBe('dm-dock-tab');
    fireEvent.click(tab);
    expect(tab.getAttribute('aria-expanded')).toBe('true');
    expect(tab.className).toContain('is-open');
    fireEvent.click(tab);
    expect(tab.getAttribute('aria-expanded')).toBe('false');
    expect(tab.className).toBe('dm-dock-tab');
  });
  it('未登入不顯示', () => {
    render(<DmDock uid={null} />);
    expect(screen.queryByRole('button', { name: '好友與私訊' })).toBeNull();
  });
});

describe('buildGroupRows', () => {
  it('最後一句帶發言者、撤回換字、依時間新→舊', () => {
    const rows = buildGroupRows([
      { groupId: 'g1', name: '舊群', memberCount: 3, lastMessageBody: 'hi', lastMessageAt: 10 },
      { groupId: 'g2', name: '新群', memberCount: 5, lastMessageBody: '明天見', lastSenderName: '阿明', lastMessageAt: 20, unreadCount: 2 },
      { groupId: 'g3', name: '撤回', memberCount: 2, lastMessageBody: '', lastMessageStatus: 'recalled', lastSenderName: '小美', lastMessageAt: 5 },
      { groupId: 'g4', name: '空群', memberCount: 2 },
    ], '訊息已撤回');
    expect(rows.map((r) => r.groupId)).toEqual(['g2', 'g1', 'g3', 'g4']);
    expect(rows[0]).toMatchObject({ lastLine: '阿明：明天見', unread: 2 });
    expect(rows[1]!.lastLine).toBe('hi');
    expect(rows[2]).toMatchObject({ lastLine: '小美：訊息已撤回', recalled: true });
    expect(rows[3]!.lastLine).toBeNull();
  });
});

describe('buildDmRows', () => {
  const byPeer = indexThreads(THREADS, ME);
  it('好友頁籤：互為好友；有對話的依時間在前，沒對話的依名字；缺名字用對話名，再缺用代稱', () => {
    const rows = buildDmRows(ENTRIES, 'friends', byPeer, {}, '未知用戶');
    expect(rows.map((r) => r.uid)).toEqual([B, D, A]);
    expect(rows[0]).toEqual(expect.objectContaining({ lastBody: '明天見', unread: 2 }));
    expect(rows[1]).toEqual(expect.objectContaining({ name: '舊名', recalled: true, lastBody: '' }));
    expect(rows[2]).toEqual(expect.objectContaining({ name: '阿明', lastBody: null, lastAt: null }));
  });
  it('關注頁籤：我關注、還不是好友', () => {
    expect(buildDmRows(ENTRIES, 'following', byPeer, {}, '?').map((r) => r.uid)).toEqual([C]);
  });
  it('其他頁籤：有對話、但不是好友也沒關注（含只有對方關注我、已解除好友）；名字用對話副本，依時間新→舊', () => {
    const X = 'U' + 'x'.repeat(32);
    const Y = 'U' + 'y'.repeat(32);
    const entries = { ...ENTRIES, [Y]: { f: false, fr: false, n: '只關注我' } };
    const threads: PmThread[] = [
      ...THREADS,
      { id: 't3', peerUid: X, peerName: '路人', lastMessageBody: '你好', lastMessageAt: NOW - 2000, unreadCount: 1 },
      { id: 't4', peerUid: Y, lastMessageBody: '嗨', lastMessageAt: NOW - 100 },
      { id: 't5', peerUid: C, lastMessageBody: '我關注的人', lastMessageAt: NOW },
    ];
    const rows = buildOtherRows(entries, indexThreads(threads, ME), '未知用戶');
    expect(rows.map((r) => r.uid)).toEqual([Y, X]);
    expect(rows[0]).toEqual(expect.objectContaining({ name: '只關注我', unread: 0 }));
    expect(rows[1]).toEqual(expect.objectContaining({ name: '路人', lastBody: '你好', unread: 1 }));
  });
});

describe('sortDmRows／sumUnread（站長 12-14：未讀紅點＋排序）', () => {
  const P1 = 'U' + 'a'.repeat(32);
  const P2 = 'U' + 'b'.repeat(32);
  const P3 = 'U' + 'c'.repeat(32);
  const P4 = 'U' + 'd'.repeat(32);
  const P5 = 'U' + 'e'.repeat(32);
  const entries = {
    [P1]: { f: true, fr: true, n: 'P1' },
    [P2]: { f: true, fr: true, n: 'P2' },
    [P3]: { f: true, fr: true, n: 'Bob' },
    [P4]: { f: true, fr: true, n: 'Amy' },
    [P5]: { f: true, fr: true, n: 'P5' },
  };
  const threads: PmThread[] = [
    { id: 'x1', peerUid: P1, lastMessageBody: 'a', lastMessageAt: NOW - 100 },
    { id: 'x2', peerUid: P2, lastMessageBody: 'b', lastMessageAt: NOW - 200, unreadCount: 3 },
    { id: 'x5', peerUid: P5, lastMessageBody: 'e', lastMessageAt: NOW - 300, unreadCount: 1 },
  ];
  const rows = buildDmRows(entries, 'friends', indexThreads(threads, ME), {}, '?');

  it('最後收到時間：維持各頁籤原排序（有對話依時間、沒對話依名字）', () => {
    expect(sortDmRows(rows, 'recent').map((r) => r.name)).toEqual(['P1', 'P2', 'P5', 'Amy', 'Bob']);
  });
  it('未讀訊息：有未讀的在前、同組依最後收到時間；沒對話的仍依名字排在最後；不改動原陣列', () => {
    expect(sortDmRows(rows, 'unread').map((r) => r.name)).toEqual(['P2', 'P5', 'P1', 'Amy', 'Bob']);
    expect(rows.map((r) => r.name)).toEqual(['P1', 'P2', 'P5', 'Amy', 'Bob']);
  });
  it('群組列也適用：未讀在前、組內依時間', () => {
    const groups = buildGroupRows([
      { groupId: 'g1', name: '新', memberCount: 2, lastMessageBody: 'x', lastMessageAt: 30 },
      { groupId: 'g2', name: '中', memberCount: 2, lastMessageBody: 'x', lastMessageAt: 20, unreadCount: 1 },
      { groupId: 'g3', name: '舊', memberCount: 2, lastMessageBody: 'x', lastMessageAt: 10, unreadCount: 4 },
    ], '訊息已撤回');
    expect(sortDmRows(groups, 'unread').map((g) => g.groupId)).toEqual(['g2', 'g3', 'g1']);
    expect(sortDmRows(groups, 'recent').map((g) => g.groupId)).toEqual(['g1', 'g2', 'g3']);
  });
  it('頁籤未讀判斷：加總未讀、全 0 或空名單為 0', () => {
    expect(sumUnread(rows)).toBe(4);
    expect(sumUnread([{ unread: 0 }, { unread: 0 }])).toBe(0);
    expect(sumUnread([])).toBe(0);
  });
});

describe('排序選擇記在本機', () => {
  afterEach(() => {
    window.localStorage.removeItem(DM_SORT_KEY);
    vi.restoreAllMocks();
  });
  it('沒存過、值不合法都回到預設「最後收到時間」', () => {
    window.localStorage.removeItem(DM_SORT_KEY);
    expect(readDmSort()).toBe('recent');
    for (const bad of ['', 'UNREAD', 'name', '1', 'null']) {
      window.localStorage.setItem(DM_SORT_KEY, bad);
      expect(readDmSort()).toBe('recent');
    }
  });
  it('寫入後讀回；切回 recent 也記住', () => {
    writeDmSort('unread');
    expect(window.localStorage.getItem(DM_SORT_KEY)).toBe('unread');
    expect(readDmSort()).toBe('unread');
    writeDmSort('recent');
    expect(readDmSort()).toBe('recent');
  });
  it('儲存不能用（無痕／停用）：讀回預設、寫入不丟錯', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    expect(readDmSort()).toBe('recent');
    expect(() => writeDmSort('unread')).not.toThrow();
  });
});

describe('DmDrawer', () => {
  beforeEach(() => {
    window.localStorage.removeItem(DM_SORT_KEY);
    friendsMod.graph = null;
    friendsMod.loadGraph.mockReset();
    friendsMod.loadAvatars.mockReset();
    friendsMod.peekGraph.mockReset();
    friendsMod.peekGraph.mockImplementation(() => friendsMod.graph);
    friendsMod.loadAvatars.mockResolvedValue({});
    inbox.threads = THREADS;
    inbox.ensure.mockReset();
    dialog.open.mockReset();
    dialog.openGroup.mockReset();
    setPmChatApi(null);
  });
  afterEach(() => {
    cleanup();
    setPmChatApi(null);
  });

  it('關著時不讀；打開才讀名單，列出最後一句與未讀，點列開 1:1 對話框', async () => {
    friendsMod.loadGraph.mockImplementation(async () => {
      friendsMod.graph = { entries: ENTRIES, loadedAt: Date.now() };
      return friendsMod.graph;
    });
    const onClose = vi.fn();
    const view = render(<DmDrawer uid={ME} open={false} onClose={onClose} />);
    await act(async () => { await Promise.resolve(); });
    expect(friendsMod.loadGraph).not.toHaveBeenCalled();

    view.rerender(<DmDrawer uid={ME} open onClose={onClose} />);
    await waitFor(() => expect(screen.getByText('明天見')).toBeTruthy());
    expect(friendsMod.loadGraph).toHaveBeenCalledWith(ME, { force: true });
    expect(inbox.ensure).toHaveBeenCalledWith(ME);
    // 未讀只亮紅點、不顯示數字（站長 12-14）；則數只給讀屏。
    const bettyRow = document.querySelector(`[data-peer-uid="${B}"]`)!;
    expect(bettyRow.querySelector('.dm-row-dot')?.getAttribute('aria-label')).toBe('2 則未讀');
    expect(document.querySelector('.dm-row-badge')).toBeNull();
    expect(document.body.textContent).not.toContain(B);

    fireEvent.click(screen.getByText('Betty'));
    expect(onClose).toHaveBeenCalled();
    expect(dialog.open).toHaveBeenCalledWith({ uid: B, name: 'Betty' });

    fireEvent.click(screen.getByRole('tab', { name: /關注/ }));
    expect(screen.getByText('小美')).toBeTruthy();
    // 後端未開放：沒有群組頁籤
    expect(screen.queryByRole('tab', { name: /群組/ })).toBeNull();
  });

  it('抽屜關閉：右上角「<」（關閉）、點遮罩空白處、Esc 都會收合', async () => {
    friendsMod.loadGraph.mockImplementation(async () => {
      friendsMod.graph = { entries: ENTRIES, loadedAt: Date.now() };
      return friendsMod.graph;
    });
    const onClose = vi.fn();
    const { container } = render(<DmDrawer uid={ME} open onClose={onClose} />);
    await waitFor(() => expect(screen.getByText('明天見')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '關閉' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(container.querySelector('.dm-drawer')!);
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.click(container.querySelector('.dm-panel')!);
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('群組頁籤：列出群組與最後一句、點列開群組聊天室；可建立群組', async () => {
    friendsMod.loadGraph.mockImplementation(async () => {
      friendsMod.graph = { entries: ENTRIES, loadedAt: Date.now() };
      return friendsMod.graph;
    });
    const api = createMemoryPmChatApi({
      me: ME,
      directory: { [ME]: { name: '我' }, [A]: { name: '阿明' }, [B]: { name: 'Betty' } },
      groups: [{
        info: { groupId: 'g1', name: '週六羽球', ownerUid: ME, members: [{ uid: ME, name: '我' }, { uid: A, name: '阿明' }] },
        messages: [{ id: 'm1', fromUid: A, senderName: '阿明', body: '幾點集合', createdAt: NOW - 100 }],
        unread: 1,
      }],
    });
    setPmChatApi(api);
    const onClose = vi.fn();
    render(<DmDrawer uid={ME} open onClose={onClose} />);
    fireEvent.click(await screen.findByRole('tab', { name: /群組/ }));
    await waitFor(() => expect(screen.getByText('阿明：幾點集合')).toBeTruthy());
    fireEvent.click(screen.getByText('週六羽球'));
    expect(dialog.openGroup).toHaveBeenCalledWith({ groupId: 'g1', name: '週六羽球' });

    fireEvent.click(screen.getByRole('button', { name: '建立群組' }));
    fireEvent.input(screen.getByLabelText('群組名稱'), { target: { value: '跑步團' } });
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /Betty/ })).toBeTruthy());
    // 只列好友（小美只是關注，不在名單）
    expect(screen.queryByRole('checkbox', { name: /小美/ })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: /Betty/ }));
    fireEvent.click(screen.getByRole('button', { name: /建立群組（2 人）/ }));
    await waitFor(() => expect(dialog.openGroup).toHaveBeenLastCalledWith(expect.objectContaining({ name: '跑步團' })));
  });

  it.each([
    ['CONTENT_BLOCKED', '這則內容無法送出。'],
    ['CONTENT_REVISE', '內容含有不適當的字詞，請修改後再送出。'],
    ['GROUP_LIMIT', '建立失敗，請稍後再試'],
  ])('建立群組被伺服器拒絕 %s：顯示對應句，名稱與成員都還在', async (code, text) => {
    friendsMod.loadGraph.mockImplementation(async () => {
      friendsMod.graph = { entries: ENTRIES, loadedAt: Date.now() };
      return friendsMod.graph;
    });
    const api = createMemoryPmChatApi({ me: ME, directory: { [ME]: { name: '我' }, [B]: { name: 'Betty' } }, groups: [] });
    vi.spyOn(api, 'createPmGroup').mockRejectedValue(
      Object.assign(new Error('server text'), { code: 'failed-precondition', details: { code } }),
    );
    setPmChatApi(api);
    const show = vi.spyOn(toast, 'show').mockImplementation(() => undefined as never);
    render(<DmDrawer uid={ME} open onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('tab', { name: /群組/ }));
    fireEvent.click(screen.getByRole('button', { name: '建立群組' }));
    fireEvent.input(screen.getByLabelText('群組名稱'), { target: { value: '戊己跑步團' } });
    fireEvent.click(await screen.findByRole('checkbox', { name: /Betty/ }));
    fireEvent.click(screen.getByRole('button', { name: /建立群組（2 人）/ }));
    await waitFor(() => expect(show).toHaveBeenCalledWith({ message: text, tone: 'error' }));
    expect((screen.getByLabelText('群組名稱') as HTMLInputElement).value).toBe('戊己跑步團');
    await waitFor(() => expect((screen.getByRole('button', { name: /建立群組（2 人）/ }) as HTMLButtonElement).disabled).toBe(false));
    expect(dialog.openGroup).not.toHaveBeenCalled();
    show.mockRestore();
  });

  it('四個頁籤規則一致：有未讀就亮紅點、不顯示數字；沒未讀不亮', async () => {
    friendsMod.loadGraph.mockImplementation(async () => {
      friendsMod.graph = { entries: ENTRIES, loadedAt: Date.now() };
      return friendsMod.graph;
    });
    const X = 'U' + 'x'.repeat(32);
    inbox.threads = [...THREADS, { id: 't3', peerUid: X, peerName: '路人', lastMessageBody: '你好', lastMessageAt: NOW - 2000, unreadCount: 7 }];
    setPmChatApi(createMemoryPmChatApi({
      me: ME,
      directory: { [ME]: { name: '我' }, [A]: { name: '阿明' } },
      groups: [{
        info: { groupId: 'g1', name: '週六羽球', ownerUid: ME, members: [{ uid: ME, name: '我' }, { uid: A, name: '阿明' }] },
        messages: [{ id: 'm1', fromUid: A, senderName: '阿明', body: '幾點集合', createdAt: NOW - 100 }],
        unread: 1,
      }],
    }));
    const { container } = render(<DmDrawer uid={ME} open onClose={() => undefined} />);
    await waitFor(() => expect(screen.getByText('明天見')).toBeTruthy());
    await waitFor(() => expect(container.querySelector('.dm-tab[data-tab="groups"] .dm-tab-dot')).not.toBeNull());
    const dot = (key: string) => container.querySelector(`.dm-tab[data-tab="${key}"] .dm-tab-dot`);
    expect(dot('friends')?.getAttribute('aria-label')).toBe('2 則未讀');
    expect(dot('following')).toBeNull();
    expect(dot('groups')?.getAttribute('aria-label')).toBe('1 則未讀');
    expect(dot('other')?.getAttribute('aria-label')).toBe('7 則未讀');
    // 「其他」原本的紅色數字改成紅點。
    expect(container.querySelector('.dm-tab-unread')).toBeNull();
    expect(container.querySelector('.dm-tab[data-tab="other"]')?.textContent).not.toContain('7');
  });

  it('排序下拉：預設最後收到時間；選未讀訊息後未讀在前、記在本機、所有頁籤共用', async () => {
    friendsMod.loadGraph.mockImplementation(async () => {
      friendsMod.graph = { entries: ENTRIES, loadedAt: Date.now() };
      return friendsMod.graph;
    });
    // D 最近但已讀、B 較舊但有未讀。
    inbox.threads = [
      { id: 't2', peerUid: D, lastMessageBody: '收到', lastMessageAt: NOW - 500, peerName: '阿德' },
      { id: 't1', peerUid: B, lastMessageBody: '明天見', lastMessageAt: NOW - 1000, unreadCount: 2 },
    ];
    const order = (): string[] => Array.from(document.querySelectorAll('[data-peer-uid]')).map((el) => el.getAttribute('data-peer-uid')!);
    const view = render(<DmDrawer uid={ME} open onClose={() => undefined} />);
    await waitFor(() => expect(screen.getByText('明天見')).toBeTruthy());
    const btn = screen.getByRole('button', { name: '排序 最後收到時間' });
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(order()).toEqual([D, B, A]);

    fireEvent.click(btn);
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('listbox', { name: '排序' })).toBeTruthy();
    expect(screen.getByRole('option', { name: '最後收到時間' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('option', { name: '未讀訊息' }));
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(btn.getAttribute('aria-label')).toBe('排序 未讀訊息');
    expect(order()).toEqual([B, D, A]);
    expect(window.localStorage.getItem(DM_SORT_KEY)).toBe('unread');

    // 換頁籤仍是同一個排序選擇。
    fireEvent.click(screen.getByRole('tab', { name: /關注/ }));
    expect(screen.getByRole('button', { name: '排序 未讀訊息' })).toBeTruthy();

    // 重新打開抽屜：讀回本機記憶。
    view.unmount();
    render(<DmDrawer uid={ME} open onClose={() => undefined} />);
    await waitFor(() => expect(screen.getByText('明天見')).toBeTruthy());
    expect(screen.getByRole('button', { name: '排序 未讀訊息' })).toBeTruthy();
    expect(order()).toEqual([B, D, A]);
  });

  it('排序下拉鍵盤與收合：↓ 打開並聚焦選中項、↓／Enter 選取；Esc 只收下拉不關抽屜；點外面收合', async () => {
    friendsMod.loadGraph.mockImplementation(async () => {
      friendsMod.graph = { entries: ENTRIES, loadedAt: Date.now() };
      return friendsMod.graph;
    });
    const onClose = vi.fn();
    render(<DmDrawer uid={ME} open onClose={onClose} />);
    await waitFor(() => expect(screen.getByText('明天見')).toBeTruthy());
    const btn = screen.getByRole('button', { name: '排序 最後收到時間' });

    btn.focus();
    fireEvent.keyDown(btn, { key: 'ArrowDown' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('option', { name: '最後收到時間' })));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('option', { name: '未讀訊息' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(btn.getAttribute('aria-label')).toBe('排序 未讀訊息');
    expect(document.activeElement).toBe(btn);

    fireEvent.click(btn);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('option', { name: '未讀訊息' })));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(btn);
    expect(onClose).not.toHaveBeenCalled();
    // 下拉收著時 Esc 照舊關抽屜。
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(btn);
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    fireEvent.pointerDown(screen.getByText('明天見'));
    expect(btn.getAttribute('aria-expanded')).toBe('false');
  });

  it('排序下拉：Home／End 移到第一／最後一項；Tab 移出就收合', async () => {
    friendsMod.loadGraph.mockImplementation(async () => {
      friendsMod.graph = { entries: ENTRIES, loadedAt: Date.now() };
      return friendsMod.graph;
    });
    render(<DmDrawer uid={ME} open onClose={() => undefined} />);
    await waitFor(() => expect(screen.getByText('明天見')).toBeTruthy());
    const btn = screen.getByRole('button', { name: '排序 最後收到時間' });
    fireEvent.click(btn);
    const first = screen.getByRole('option', { name: '最後收到時間' });
    const last = screen.getByRole('option', { name: '未讀訊息' });
    await waitFor(() => expect(document.activeElement).toBe(first));
    fireEvent.keyDown(first, { key: 'End' });
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(last, { key: 'Home' });
    expect(document.activeElement).toBe(first);
    // 選單內移動不收合；焦點移到選單外（Tab）才收。fireEvent.focusOut 不會送出 focusout（同 menu-select.test），直接派發原生事件。
    const focusOut = (from: Element, relatedTarget: Element): void => {
      act(() => { from.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget })); });
    };
    focusOut(first, last);
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    focusOut(first, screen.getByRole('button', { name: '關閉' }));
    expect(btn.getAttribute('aria-expanded')).toBe('false');
  });

  it('抽屜收合時下拉一起收，window 的 Esc 監聽也移除（之後的 Esc 不被吃掉）', async () => {
    friendsMod.loadGraph.mockImplementation(async () => {
      friendsMod.graph = { entries: ENTRIES, loadedAt: Date.now() };
      return friendsMod.graph;
    });
    const onClose = vi.fn();
    const view = render(<DmDrawer uid={ME} open onClose={onClose} />);
    await waitFor(() => expect(screen.getByText('明天見')).toBeTruthy());
    const btn = view.container.querySelector<HTMLButtonElement>('.dm-sort-btn')!;
    fireEvent.click(btn);
    expect(btn.getAttribute('aria-expanded')).toBe('true');

    view.rerender(<DmDrawer uid={ME} open={false} onClose={onClose} />);
    await waitFor(() => expect(btn.getAttribute('aria-expanded')).toBe('false'));

    const seen = vi.fn();
    document.addEventListener('keydown', seen);
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    document.removeEventListener('keydown', seen);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('有未讀但最後一句是空字串：卡片紅點照樣畫', async () => {
    friendsMod.loadGraph.mockImplementation(async () => {
      friendsMod.graph = { entries: ENTRIES, loadedAt: Date.now() };
      return friendsMod.graph;
    });
    inbox.threads = [...THREADS, { id: 't9', peerUid: A, lastMessageBody: '', lastMessageAt: NOW - 3000, unreadCount: 3 }];
    render(<DmDrawer uid={ME} open onClose={() => undefined} />);
    await waitFor(() => expect(screen.getByText('明天見')).toBeTruthy());
    const row = document.querySelector(`[data-peer-uid="${A}"]`)!;
    expect(row.querySelector('.dm-row-dot')?.getAttribute('aria-label')).toBe('3 則未讀');
  });

  it('讀取失敗：顯示失敗與重試；名單空：顯示空狀態', async () => {
    friendsMod.loadGraph.mockRejectedValueOnce(new Error('x'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<DmDrawer uid={ME} open onClose={() => undefined} />);
    await waitFor(() => expect(screen.getByText('名單讀取失敗')).toBeTruthy());

    friendsMod.loadGraph.mockImplementationOnce(async () => {
      friendsMod.graph = { entries: {}, loadedAt: Date.now() };
      return friendsMod.graph;
    });
    fireEvent.click(screen.getByRole('button', { name: '重試' }));
    await waitFor(() => expect(screen.getByText('還沒有好友')).toBeTruthy());
    expect(screen.getByText('到活動名單點對方頭像，進個人頁加好友保持聯繫')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /關注/ }));
    expect(screen.getByText('關注後，對方開的活動會出現在上方鈴鐺')).toBeTruthy();
  });
});
