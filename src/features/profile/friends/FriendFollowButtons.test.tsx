import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  callFn: vi.fn(),
  getDoc: vi.fn(),
  confirm: vi.fn(async () => true),
  toast: vi.fn(),
  emit: vi.fn(),
}));
vi.mock('@/data/callables', () => ({ callFn: mocks.callFn, registerMock: vi.fn() }));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ db: {} }) }));
vi.mock('firebase/firestore', () => ({ doc: (_db: unknown, ...p: string[]) => ({ path: p.join('/') }), getDoc: mocks.getDoc }));
vi.mock('@/ui/AppConfirm', () => ({ appConfirm: mocks.confirm }));
vi.mock('@/ui/Toast', () => ({ toast: { show: mocks.toast } }));
vi.mock('@/core/events', async (orig) => ({ ...(await orig<typeof import('@/core/events')>()), emit: mocks.emit }));

import { DeactivatedPeer, FriendFollowButtons } from './FriendFollowButtons';
import { _resetFriendsCacheForTest } from './friends-cache';

const ME = 'U' + 'a'.repeat(32);
const PEER = 'U' + 'b'.repeat(32);

function snap(data: unknown) {
  return { exists: () => data !== null, data: () => data };
}

function graphDoc(entry: Record<string, unknown> | null) {
  return snap(entry ? { entries: { [PEER]: entry } } : null);
}

function ok(entry: unknown) {
  return { ok: true, entry, pendingOut: false, pendingIn: false, counts: { following: 1, friends: 0 } };
}

function btn(action: 'friend' | 'follow'): HTMLButtonElement {
  return document.querySelector(`[data-action="${action}"]`) as HTMLButtonElement;
}

beforeEach(() => {
  _resetFriendsCacheForTest();
  mocks.callFn.mockReset();
  mocks.getDoc.mockReset();
  mocks.confirm.mockClear();
  mocks.toast.mockClear();
  mocks.emit.mockClear();
});

afterEach(() => cleanup());

describe('FriendFollowButtons', () => {
  it('未登入：按鈕可按，按下只要求登入、不呼叫伺服器', async () => {
    render(<FriendFollowButtons viewerUid={null} peerUid={PEER} peerName="小美" />);
    await waitFor(() => expect(btn('follow').className).not.toContain('ff-wait'));
    fireEvent.click(btn('follow'));
    await waitFor(() => expect(mocks.emit).toHaveBeenCalledWith('auth:login-request', {}));
    expect(mocks.callFn).not.toHaveBeenCalled();
  });

  it('關注：立即變「已關注」，成功以伺服器結果結算', async () => {
    mocks.getDoc.mockResolvedValue(graphDoc(null));
    let resolve!: (v: unknown) => void;
    mocks.callFn.mockReturnValue(new Promise((r) => { resolve = r; }));
    render(<FriendFollowButtons viewerUid={ME} peerUid={PEER} peerName="小美" />);
    await waitFor(() => expect(btn('follow').className).not.toContain('ff-wait'));
    fireEvent.click(btn('follow'));
    await waitFor(() => expect(btn('follow').getAttribute('aria-pressed')).toBe('true'));
    expect(btn('follow').className).toContain('ff-busy');
    expect(screen.getByText('已關注')).toBeTruthy();
    resolve(ok({ f: true, fr: false, n: '小美' }));
    await waitFor(() => expect(btn('follow').className).not.toContain('ff-busy'));
    expect(btn('follow').className).toContain('ff-star');
  });

  it('失敗：回滾並提示', async () => {
    mocks.getDoc.mockResolvedValue(graphDoc(null));
    mocks.callFn.mockRejectedValue({ code: 'functions/resource-exhausted', details: { code: 'RATE_MINUTE' } });
    render(<FriendFollowButtons viewerUid={ME} peerUid={PEER} peerName="小美" />);
    await waitFor(() => expect(btn('follow').className).not.toContain('ff-wait'));
    fireEvent.click(btn('follow'));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    expect(mocks.toast.mock.calls[0]?.[0]).toMatchObject({ tone: 'error', message: '操作太頻繁，請稍後再試' });
    expect(btn('follow').getAttribute('aria-pressed')).toBe('false');
  });

  it('已是好友：解除前要確認，取消確認就不送出', async () => {
    mocks.getDoc.mockResolvedValue(graphDoc({ f: true, fr: true, n: '小美' }));
    mocks.confirm.mockResolvedValueOnce(false);
    render(<FriendFollowButtons viewerUid={ME} peerUid={PEER} peerName="小美" />);
    await waitFor(() => expect(btn('friend').getAttribute('aria-pressed')).toBe('true'));
    await waitFor(() => expect(btn('friend').className).not.toContain('ff-wait'));
    expect(btn('friend').textContent).toContain('好友');
    fireEvent.click(btn('friend'));
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
    expect(String((mocks.confirm.mock.calls[0] as unknown[])[0])).toContain('小美');
    expect(mocks.callFn).not.toHaveBeenCalled();
  });

  it('已送出申請：取消前要確認（取消後今天不能再送），確認才送 cancel', async () => {
    mocks.getDoc.mockResolvedValue(snap({ entries: { [PEER]: { f: true, fr: false } }, pendingOut: { [PEER]: { at: Date.now(), exp: Date.now() + 60_000 } } }));
    mocks.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    mocks.callFn.mockResolvedValue(ok({ f: true, fr: false }));
    render(<FriendFollowButtons viewerUid={ME} peerUid={PEER} peerName="小美" />);
    await waitFor(() => expect(btn('friend').textContent).toContain('已送出'));
    await waitFor(() => expect(btn('friend').className).not.toContain('ff-wait'));
    fireEvent.click(btn('friend'));
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
    expect(String((mocks.confirm.mock.calls[0] as unknown[])[0])).toContain('今天就不能再對他送出');
    expect(mocks.callFn).not.toHaveBeenCalled();
    fireEvent.click(btn('friend'));
    await waitFor(() => expect(mocks.callFn).toHaveBeenCalledWith('socialAction', expect.objectContaining({ action: 'cancel', peerUid: PEER }), expect.anything()));
  });

  it('對方申請我：顯示「回覆申請」，按下直接接受', async () => {
    mocks.getDoc.mockResolvedValue(snap({ entries: {}, pendingIn: { [PEER]: { at: Date.now(), exp: Date.now() + 60_000 } } }));
    mocks.callFn.mockResolvedValue(ok({ f: true, fr: true, n: '小美' }));
    render(<FriendFollowButtons viewerUid={ME} peerUid={PEER} peerName="小美" />);
    await waitFor(() => expect(btn('friend').textContent).toContain('回覆申請'));
    await waitFor(() => expect(btn('friend').className).not.toContain('ff-wait'));
    expect(btn('friend').className).toContain('ff-dot');
    fireEvent.click(btn('friend'));
    await waitFor(() => expect(mocks.callFn).toHaveBeenCalledWith('socialAction', expect.objectContaining({ action: 'accept', peerUid: PEER }), expect.anything()));
  });
});

describe('graph 讀不到與已停用帳號', () => {
  it('graph 讀取失敗：兩顆鈕維持淡化、按了不呼叫伺服器（P2-2）', async () => {
    mocks.getDoc.mockRejectedValue(new Error('permission-denied'));
    render(<FriendFollowButtons viewerUid={ME} peerUid={PEER} peerName="小美" />);
    await waitFor(() => expect(mocks.getDoc).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(btn('follow').className).toContain('ff-wait');
    fireEvent.click(btn('follow'));
    await new Promise((r) => setTimeout(r, 20));
    expect(mocks.callFn).not.toHaveBeenCalled();
  });

  it('對方已移除、我還在關注：顯示「此帳號已停用」，移除走 unfollow，不顯示暱稱快照（P2-4）', async () => {
    mocks.getDoc.mockResolvedValue(graphDoc({ f: true, fr: false, n: '舊暱稱' }));
    mocks.callFn.mockResolvedValue(ok(null));
    render(<DeactivatedPeer viewerUid={ME} peerUid={PEER} />);
    await waitFor(() => expect(screen.getByText('此帳號已停用')).toBeTruthy());
    expect(document.body.textContent).not.toContain('舊暱稱');
    fireEvent.click(screen.getByText('從名單移除'));
    await waitFor(() => expect(mocks.callFn).toHaveBeenCalledWith('socialAction', expect.objectContaining({ action: 'unfollow', peerUid: PEER }), expect.anything()));
    await waitFor(() => expect(screen.queryByText('此帳號已停用')).toBeNull());
  });

  it('對方已移除、還是好友：移除走 unfriend；沒有任何關係就不顯示', async () => {
    mocks.getDoc.mockResolvedValue(graphDoc({ f: true, fr: true }));
    mocks.callFn.mockResolvedValue(ok(null));
    const { unmount } = render(<DeactivatedPeer viewerUid={ME} peerUid={PEER} />);
    await waitFor(() => expect(screen.getByText('從名單移除')).toBeTruthy());
    fireEvent.click(screen.getByText('從名單移除'));
    await waitFor(() => expect(mocks.callFn).toHaveBeenCalledWith('socialAction', expect.objectContaining({ action: 'unfriend' }), expect.anything()));
    unmount();
    _resetFriendsCacheForTest();
    mocks.getDoc.mockResolvedValue(graphDoc(null));
    render(<DeactivatedPeer viewerUid={ME} peerUid={PEER} />);
    await waitFor(() => expect(mocks.getDoc).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('此帳號已停用')).toBeNull();
  });
});
