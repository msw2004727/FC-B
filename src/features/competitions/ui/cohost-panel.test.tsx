// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getUserDirectory,
  loadUserDirectory,
  searchUserDirectory,
  verifyUserDirectorySelection,
} from '@/features/events/data/user-directory';
import type { DirectoryUser } from '@/features/events/data/user-directory';
import { CpCallError } from '../data/cp-callables';
import type { CoHostItem } from '../data/cohost';
import { CoHostPanel, coHostPanelKey } from './cohost-panel';

vi.mock('@/features/events/data/user-directory', () => ({
  onUserDirectoryChange: () => () => {},
  getUserDirectoryOwner: () => 'me',
  getUserDirectoryScope: vi.fn(() => null),
  isUserDirectoryTruncated: vi.fn(() => false),
  getUserDirectory: vi.fn(),
  loadUserDirectory: vi.fn(),
  searchUserDirectory: vi.fn(),
  verifyUserDirectorySelection: vi.fn(),
}));

function user(uid: string, name = uid, displayName = name): DirectoryUser {
  return { uid, name, displayName, pictureUrl: '', role: 'user' };
}

// ct 假函式：有 params 時用 JSON 串進字串，方便斷言 key 與參數。
const ct = (k: string, p?: Record<string, unknown>): string =>
  p ? `${k}:${JSON.stringify(p)}` : k;

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getUserDirectory).mockReturnValue([]);
  vi.mocked(loadUserDirectory).mockResolvedValue(true);
  vi.mocked(searchUserDirectory).mockImplementation((users, query, excluded) =>
    users.filter(item =>
      !excluded.includes(item.uid)
      && [item.name, item.displayName, item.uid]
        .some(value => value.toLowerCase().includes(query.trim().toLowerCase())),
    ).slice(0, 5),
  );
  vi.mocked(verifyUserDirectorySelection).mockImplementation(async uids => ({
    ok: true,
    // 驗證回傳目錄裡的同一位（名字一致），目錄沒有才用預設
    users: uids.map(uid => vi.mocked(getUserDirectory)().find(item => item.uid === uid) ?? user(uid)),
    missingUids: [],
    reason: '',
  }));
});
afterEach(cleanup);

describe('CoHostPanel', () => {
  it('主辦模式：每列有垃圾桶；自己列沒有', async () => {
    const coHosts: CoHostItem[] = [
      { uid: 'u2', name: '小明', self: false },
      { uid: 'self', name: '我', self: true },
    ];
    render(
      <CoHostPanel
        mode="staff"
        ct={ct}
        coHosts={coHosts}
        canManage
        canLeave={false}
        excludeUids={['u2', 'self']}
        onAdd={vi.fn()}
        onRemove={vi.fn()}
      />,
    );
    await flush();
    const section = screen.getByLabelText('cohostTitle');
    const trashes = within(section).getAllByLabelText(/cohostRemoveAria/);
    expect(trashes.length).toBe(1);
    expect(trashes[0]!.getAttribute('aria-label')).toContain('小明');
  });

  it('搜尋→選建議→委託確認呼叫 onAdd 與 onAdded 並出現 cohostDone', async () => {
    vi.mocked(getUserDirectory).mockReturnValue([user('u1', 'AAA')]);
    const onAdd = vi.fn().mockResolvedValue({ added: 1, already: 0, coHostCount: 1 });
    const onAdded = vi.fn();

    render(
      <CoHostPanel
        mode="staff"
        ct={ct}
        coHosts={[]}
        canManage
        canLeave={false}
        excludeUids={[]}
        onAdd={onAdd}
        onAdded={onAdded}
      />,
    );
    await flush();

    const input = screen.getByPlaceholderText('cohostSearch') as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'AAA' } });
    await flush();

    const options = screen.getAllByRole('option');
    expect(options.length).toBeGreaterThan(0);
    fireEvent.click(within(options[0]!).getByRole('button'));
    await flush();

    const section = screen.getByLabelText('cohostTitle');
    // 已選 Chip 出現
    expect(within(section).getByText('AAA')).toBeTruthy();

    // 委託鈕
    const submitBtn = within(section).getByRole('button', { name: /cohostSubmit/ });
    fireEvent.click(submitBtn);
    await flush();

    // 確認窗的確認鈕
    const confirmBtn = screen.getByRole('button', { name: 'cohostConfirm' });
    fireEvent.click(confirmBtn);
    await flush();

    expect(onAdd).toHaveBeenCalledWith(['u1']);
    expect(onAdded).toHaveBeenCalledTimes(1);
    expect(within(section).getByText(/cohostDone/)).toBeTruthy();
  });

  it('onAdd 拋 CpCallError 時錯誤留在視窗', async () => {
    vi.mocked(getUserDirectory).mockReturnValue([user('u1', 'AAA')]);
    const onAdd = vi.fn().mockRejectedValue(new CpCallError('COHOST_LIMIT', { max: 5 }));

    render(
      <CoHostPanel
        mode="staff"
        ct={ct}
        coHosts={[]}
        canManage
        canLeave={false}
        excludeUids={[]}
        onAdd={onAdd}
      />,
    );
    await flush();

    fireEvent.input(
      screen.getByPlaceholderText('cohostSearch') as HTMLInputElement,
      { target: { value: 'AAA' } },
    );
    await flush();
    fireEvent.click(within(screen.getByRole('option')).getByRole('button'));
    await flush();
    const section = screen.getByLabelText('cohostTitle');
    fireEvent.click(within(section).getByRole('button', { name: /cohostSubmit/ }));
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'cohostConfirm' }));
    await flush();

    // onAdd 有被呼叫，但確認鈕仍在（視窗尚未關閉表示錯誤留在視窗）；Chip 仍在
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'cohostConfirm' })).toBeTruthy();
    expect(within(section).getByText('AAA')).toBeTruthy();
  });

  it('移除確認呼叫 onRemove(uid)', async () => {
    const coHosts: CoHostItem[] = [
      { uid: 'u2', name: '小明', self: false },
      { uid: 'self', name: '我', self: true },
    ];
    const onRemove = vi.fn().mockResolvedValue(undefined);
    render(
      <CoHostPanel
        mode="staff"
        ct={ct}
        coHosts={coHosts}
        canManage
        canLeave={false}
        excludeUids={['u2', 'self']}
        onAdd={vi.fn()}
        onRemove={onRemove}
      />,
    );
    await flush();
    const section = screen.getByLabelText('cohostTitle');
    fireEvent.click(within(section).getByLabelText(/cohostRemoveAria/));
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'remove' }));
    await flush();
    expect(onRemove).toHaveBeenCalledWith('u2');
  });

  it('共同主辦模式：無搜尋框、自己列有退出鈕、確認後呼叫 onLeave', async () => {
    const coHosts: CoHostItem[] = [
      { uid: 'host', name: '主辦', self: false },
      { uid: 'self', name: '我', self: true },
    ];
    const onLeave = vi.fn().mockResolvedValue(undefined);
    render(
      <CoHostPanel
        mode="staff"
        ct={ct}
        coHosts={coHosts}
        canManage={false}
        canLeave
        excludeUids={[]}
        onAdd={vi.fn()}
        onLeave={onLeave}
      />,
    );
    await flush();
    expect(screen.queryByPlaceholderText('cohostSearch')).toBeNull();
    const section = screen.getByLabelText('cohostTitle');
    const leaveBtn = within(section).getByRole('button', { name: 'cohostLeave' });
    fireEvent.click(leaveBtn);
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'cohostLeaveConfirm' }));
    await flush();
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('已有 5 位時顯示 cohostFull、沒有搜尋框', async () => {
    const coHosts: CoHostItem[] = Array.from({ length: 5 }, (_, i) => ({
      uid: `u${i}`, name: `n${i}`, self: false,
    }));
    render(
      <CoHostPanel
        mode="staff"
        ct={ct}
        coHosts={coHosts}
        canManage
        canLeave={false}
        excludeUids={[]}
        onAdd={vi.fn()}
      />,
    );
    await flush();
    expect(screen.queryByPlaceholderText('cohostSearch')).toBeNull();
    const section = screen.getByLabelText('cohostTitle');
    expect(within(section).getByText(/cohostFull/)).toBeTruthy();
  });

  it('create 模式清單空時不顯示 cohostEmpty', async () => {
    render(
      <CoHostPanel
        mode="create"
        ct={ct}
        coHosts={[]}
        canManage
        canLeave={false}
        excludeUids={[]}
        onAdd={vi.fn()}
      />,
    );
    await flush();
    const section = screen.getByLabelText('cohostTitle');
    expect(within(section).queryByText(/cohostEmpty/)).toBeNull();
  });

  it('換賽事（key 用 coHostPanelKey）：已選清單清空，舊的驗證回應回來也被丟棄（Opus 審 P2-2）', async () => {
    vi.mocked(getUserDirectory).mockReturnValue([user('u1', 'AAA'), user('u2', 'BBB')]);
    let release: ((v: Awaited<ReturnType<typeof verifyUserDirectorySelection>>) => void) | null = null;
    vi.mocked(verifyUserDirectorySelection)
      // 第一位立刻驗證通過
      .mockResolvedValueOnce({ ok: true, users: [user('u1', 'AAA')], missingUids: [], reason: '' })
      // 第二位卡住，等換賽事後才回來
      .mockImplementationOnce(() => new Promise((done) => { release = done; }));

    const panel = (cid: string) => (
      <CoHostPanel
        key={coHostPanelKey(cid, 'host')}
        mode="staff"
        ct={ct}
        coHosts={[]}
        canManage
        canLeave={false}
        excludeUids={[]}
        onAdd={vi.fn()}
      />
    );
    const view = render(panel('cp_A'));
    await flush();
    const search = (): HTMLInputElement => screen.getByPlaceholderText('cohostSearch') as HTMLInputElement;

    fireEvent.input(search(), { target: { value: 'AAA' } });
    await flush();
    fireEvent.click(within(screen.getAllByRole('option')[0]!).getByRole('button'));
    await flush();
    expect(screen.getByText('AAA')).toBeTruthy();

    fireEvent.input(search(), { target: { value: 'BBB' } });
    await flush();
    fireEvent.click(within(screen.getAllByRole('option')[0]!).getByRole('button'));
    await flush();
    expect(release).not.toBeNull();

    // 換到 B 賽事：整個面板重掛
    view.rerender(panel('cp_B'));
    await flush();
    expect(screen.queryByText('AAA')).toBeNull();
    expect(search().value).toBe('');

    // A 賽事那一筆驗證現在才回來：不得出現在 B
    await act(async () => { release!({ ok: true, users: [user('u2', 'BBB')], missingUids: [], reason: '' }); });
    await flush();
    expect(screen.queryByText('BBB')).toBeNull();
    expect(screen.getByRole('button', { name: /cohostSubmit/ }).hasAttribute('disabled')).toBe(true);
    expect(coHostPanelKey('cp_A', 'u')).not.toBe(coHostPanelKey('cp_B', 'u'));
    expect(coHostPanelKey('cp_A', 'u1')).not.toBe(coHostPanelKey('cp_A', 'u2'));
  });

  it('第 3 輪：沒選人時按鈕寫 cohostSubmitNone 且停用；沒給 onRemove 不畫垃圾桶；create 模式給了 onRemove 可移除；確認視窗內文可換行', async () => {
    const onRemove = vi.fn(async () => undefined);
    const base = {
      mode: 'create' as const,
      ct,
      coHosts: [{ uid: 'u2', name: '小明', self: false }],
      canManage: true,
      canLeave: false,
      excludeUids: [],
      onAdd: vi.fn(),
    };
    const view = render(<CoHostPanel {...base} />);
    await flush();
    // 建立成功頁沒選人時不畫委託鈕（避免與「發布」並列三顆全寬鈕）
    expect(screen.queryByRole('button', { name: 'cohostSubmitNone' })).toBeNull();
    expect(screen.queryByLabelText(/cohostRemoveAria/)).toBeNull();
    // create 模式不是卡片底（建立成功頁本身已在卡片裡）
    expect(view.container.querySelector('section.cpco')?.classList.contains('cps-card')).toBe(false);

    view.rerender(<CoHostPanel {...base} onRemove={onRemove} />);
    await flush();
    fireEvent.click(screen.getByLabelText(/cohostRemoveAria/));
    await flush();
    expect(document.querySelector('[role="dialog"] .cp3-modal-p.cpco-p')).not.toBeNull();
    const dialogButtons = [...document.querySelectorAll('[role="dialog"] button')];
    fireEvent.click(dialogButtons[dialogButtons.length - 1] as HTMLButtonElement);
    await flush();
    expect(onRemove).toHaveBeenCalledWith('u2');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('第 3 輪：staff 模式用卡片底（cps-card）', async () => {
    const view = render(
      <CoHostPanel mode="staff" ct={ct} coHosts={[]} canManage={false} canLeave={false} excludeUids={[]} onAdd={vi.fn()} />,
    );
    await flush();
    expect(view.container.querySelector('section.cpco')?.classList.contains('cps-card')).toBe(true);
  });

  it('第 4 輪：出錯時收起說明只留錯誤框；退出鈕在 s4b-mini（內容寬度）；委託鈕在 cps-actions（整列寬、上距一致）', async () => {
    const onLeave = vi.fn().mockRejectedValue(new CpCallError('COMPETITION_DELETING', {}));
    const view = render(
      <CoHostPanel
        mode="staff"
        ct={ct}
        coHosts={[{ uid: 'me', name: '我', self: true }]}
        canManage={false}
        canLeave
        excludeUids={[]}
        onAdd={vi.fn()}
        onLeave={onLeave}
      />,
    );
    await flush();
    const leave = screen.getByRole('button', { name: 'cohostLeave' });
    expect(leave.closest('.s4b-mini')).not.toBeNull();
    fireEvent.click(leave);
    await flush();
    expect(document.querySelector('[role="dialog"] .cpco-p')?.textContent).toBe('cohostLeaveBody');
    const buttons = [...document.querySelectorAll('[role="dialog"] button')];
    fireEvent.click(buttons[buttons.length - 1] as HTMLButtonElement);
    await flush();
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"] [role="alert"]')).not.toBeNull();
    expect(document.querySelector('[role="dialog"] .cpco-p')).toBeNull();
    view.unmount();

    render(
      <CoHostPanel mode="staff" ct={ct} coHosts={[]} canManage canLeave={false} excludeUids={[]} onAdd={vi.fn()} />,
    );
    await flush();
    // 人員頁沒選人時仍顯示停用的「委託協辦人」，並在 cps-actions 內
    const none = screen.getByRole('button', { name: 'cohostSubmitNone' });
    expect(none.hasAttribute('disabled')).toBe(true);
    expect(none.closest('.cps-actions')).not.toBeNull();
  });
});
