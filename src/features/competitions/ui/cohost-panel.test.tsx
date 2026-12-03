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
import { CoHostPanel } from './cohost-panel';

vi.mock('@/features/events/data/user-directory', () => ({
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
});
