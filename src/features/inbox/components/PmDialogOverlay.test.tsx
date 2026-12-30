import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/preact';

import type { PmMessage } from '../data/pm-repo';
import { _resetPmOutboxForTest } from '../data/pm-outbox';
import { closePmDialog, openPmDialog } from './pm-dialog-store';
import PmDialogOverlay from './PmDialogOverlay';

const MY_UID = `U${'b'.repeat(32)}`;
const PEER_UID = `U${'a'.repeat(32)}`;
const EXPECTED_CID = `pm_${PEER_UID}_${MY_UID}`;

const pmRepoMock = vi.hoisted(() => ({
  subscribeConversation: vi.fn(),
  markConversationRead: vi.fn(),
  sendPrivateMessage: vi.fn(),
  editPrivateMessage: vi.fn(),
  recallPrivateMessage: vi.fn(),
  PM_MAX_BODY_LENGTH: 300,
}));

vi.mock('../data/pm-repo', () => pmRepoMock);

const inboxStoreMock = vi.hoisted(() => ({
  settles: [] as Array<ReturnType<typeof vi.fn>>,
  beginOptimisticPmRead: vi.fn(),
  threads: [] as Array<Record<string, unknown>>,
}));
vi.mock('../data/inbox-store', () => ({
  beginOptimisticPmRead: inboxStoreMock.beginOptimisticPmRead,
  getInboxStoreState: () => ({ threads: inboxStoreMock.threads }),
}));

const routeMock = vi.hoisted(() => vi.fn());
vi.mock('preact-iso', () => ({
  useLocation: () => ({ route: routeMock }),
}));

const viewerMock = vi.hoisted(() => ({ uid: `U${'b'.repeat(32)}` }));
vi.mock('@/features/profile/data/viewer', () => ({
  useViewer: () => viewerMock,
}));

const releaseMock = vi.hoisted(() => vi.fn());
vi.mock('@/core/overlay-back', () => ({
  pushOverlay: vi.fn(() => releaseMock),
}));

let conversationOnChange: ((messages: PmMessage[]) => void) | null = null;
let unsubscribeMock: ReturnType<typeof vi.fn>;

function setConversation(messages: PmMessage[]): void {
  if (!conversationOnChange) throw new Error('conversation listener not ready');
  act(() => {
    conversationOnChange?.(messages);
  });
}

beforeEach(() => {
  document.documentElement.lang = 'zh-TW';
  _resetPmOutboxForTest();
  inboxStoreMock.threads = [];
  conversationOnChange = null;
  unsubscribeMock = vi.fn();
  pmRepoMock.subscribeConversation.mockReset();
  pmRepoMock.markConversationRead.mockReset();
  pmRepoMock.sendPrivateMessage.mockReset();
  pmRepoMock.editPrivateMessage.mockReset();
  pmRepoMock.recallPrivateMessage.mockReset();
  routeMock.mockReset();
  releaseMock.mockReset();

  pmRepoMock.subscribeConversation.mockImplementation(
    (_uid: string, _conversationId: string, onChange: (messages: PmMessage[]) => void) => {
      conversationOnChange = onChange;
      return unsubscribeMock;
    },
  );
  pmRepoMock.markConversationRead.mockResolvedValue({ readCount: 1, hasMore: false });
  inboxStoreMock.settles = [];
  inboxStoreMock.beginOptimisticPmRead.mockReset();
  inboxStoreMock.beginOptimisticPmRead.mockImplementation(() => {
    const settle = vi.fn();
    inboxStoreMock.settles.push(settle);
    return settle;
  });
  pmRepoMock.sendPrivateMessage.mockResolvedValue({
    conversationId: EXPECTED_CID,
    messageId: 'server-message',
  });
  pmRepoMock.editPrivateMessage.mockResolvedValue(undefined);
  pmRepoMock.recallPrivateMessage.mockResolvedValue(undefined);

  openPmDialog({
    uid: PEER_UID,
    name: 'Peer',
    pictureUrl: 'https://example.com/avatar.png',
  });
});

afterEach(() => {
  cleanup();
  closePmDialog();
  vi.useRealTimers();
});

describe('PmDialogOverlay', () => {
  it('開啟時訂閱對話並在需要時標記已讀，關閉時退訂', async () => {
    vi.useFakeTimers();
    render(<PmDialogOverlay />);

    expect(pmRepoMock.subscribeConversation).toHaveBeenCalledWith(
      MY_UID,
      EXPECTED_CID,
      expect.any(Function),
      expect.any(Function),
    );

    setConversation([
      {
        id: 'm1',
        messageId: 'm1',
        fromUid: PEER_UID,
        direction: 'in',
        read: false,
        body: 'hello',
        createdAt: '2024-01-02T03:04:05Z',
      },
    ]);

    await act(async () => {
      vi.advanceTimersByTime(500);
      await Promise.resolve();
    });

    expect(pmRepoMock.markConversationRead).toHaveBeenCalledWith(EXPECTED_CID);

    fireEvent.click(screen.getByLabelText('關閉'));
    expect(unsubscribeMock).toHaveBeenCalled();
  });

  describe('鈴鐺樂觀已讀', () => {
    const unreadIncoming: PmMessage = {
      id: 'm1',
      messageId: 'm1',
      fromUid: PEER_UID,
      direction: 'in',
      read: false,
      body: 'hello',
      createdAt: '2024-01-02T03:04:05Z',
    };

    it('看到未讀立即開始樂觀已讀（不等 500ms），寫入成功後結算成功', async () => {
      vi.useFakeTimers();
      render(<PmDialogOverlay />);
      setConversation([unreadIncoming]);
      expect(inboxStoreMock.beginOptimisticPmRead).toHaveBeenCalledWith(MY_UID, EXPECTED_CID);
      expect(pmRepoMock.markConversationRead).not.toHaveBeenCalled();

      await act(async () => {
        vi.advanceTimersByTime(500);
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(inboxStoreMock.settles[0]).toHaveBeenCalledWith(true);
      expect(inboxStoreMock.settles[0]).toHaveBeenCalledTimes(1);
    });

    it('已讀寫入失敗→結算失敗（還原紅點）', async () => {
      vi.useFakeTimers();
      pmRepoMock.markConversationRead.mockRejectedValueOnce(new Error('internal'));
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      render(<PmDialogOverlay />);
      setConversation([unreadIncoming]);
      await act(async () => {
        vi.advanceTimersByTime(500);
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(inboxStoreMock.settles[0]).toHaveBeenCalledWith(false);
      warn.mockRestore();
    });

    it('還沒送出已讀就關閉→撤掉標記；不呼叫已讀寫入', () => {
      vi.useFakeTimers();
      render(<PmDialogOverlay />);
      setConversation([unreadIncoming]);
      fireEvent.click(screen.getByLabelText('關閉'));
      expect(inboxStoreMock.settles[0]).toHaveBeenCalledWith(false);
      vi.advanceTimersByTime(1000);
      expect(pmRepoMock.markConversationRead).not.toHaveBeenCalled();
    });

    it('寫入途中關閉：仍依伺服器結果結算，不被關閉改成失敗', async () => {
      vi.useFakeTimers();
      let resolveRead!: (value: { readCount: number; hasMore: boolean }) => void;
      pmRepoMock.markConversationRead.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveRead = resolve;
          }),
      );
      render(<PmDialogOverlay />);
      setConversation([unreadIncoming]);
      await act(async () => {
        vi.advanceTimersByTime(500);
        await Promise.resolve();
      });
      expect(pmRepoMock.markConversationRead).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByLabelText('關閉'));
      expect(inboxStoreMock.settles[0]).not.toHaveBeenCalled();
      await act(async () => {
        resolveRead({ readCount: 1, hasMore: false });
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(inboxStoreMock.settles[0]).toHaveBeenCalledWith(true);
      expect(inboxStoreMock.settles[0]).toHaveBeenCalledTimes(1);
    });

    it('沒有未讀進來的訊息時不開始樂觀已讀', () => {
      render(<PmDialogOverlay />);
      setConversation([{ ...unreadIncoming, read: true }]);
      expect(inboxStoreMock.beginOptimisticPmRead).not.toHaveBeenCalled();
    });
  });

  it('撤回訊息顯示「訊息已撤回」', () => {
    render(<PmDialogOverlay />);
    setConversation([
      {
        id: 'r1',
        messageId: 'r1',
        fromUid: MY_UID,
        direction: 'out',
        status: 'recalled',
        body: '',
        createdAt: '2024-01-02T03:04:05Z',
      },
    ]);

    expect(screen.getByText('訊息已撤回')).toBeTruthy();
  });

  it('送出時呼叫 sendPrivateMessage 的參數', async () => {
    render(<PmDialogOverlay />);
    setConversation([]);

    const input = screen.getByPlaceholderText('輸入訊息') as HTMLTextAreaElement;
    fireEvent.input(input, { target: { value: 'hello' } });

    const form = screen.getByRole('button', { name: '送出' }).closest('form');
    if (!form) throw new Error('form not found');
    fireEvent.submit(form);

    await waitFor(() => {
      expect(pmRepoMock.sendPrivateMessage).toHaveBeenCalledWith(PEER_UID, 'hello', expect.any(String));
    });
    expect(input.value).toBe('');
  });

  it('頭像 onError 退回名字首字', async () => {
    render(<PmDialogOverlay />);

    const avatarButton = screen.getByLabelText('Open user profile');
    const image = avatarButton.querySelector('img');
    if (!image) throw new Error('avatar image not found');

    fireEvent.error(image);

    await waitFor(() => {
      expect(avatarButton.textContent).toBe('P');
    });
  });

  // 2026-12-03 鎖背景：開著時 body 有 pm-dialog-open（全域規則 body.pm-dialog-open 鎖捲），關閉與卸載都要拿掉。
  it('開啟時 body 加 pm-dialog-open，關閉與卸載時都移除', async () => {
    const first = render(<PmDialogOverlay />);
    expect(document.body.classList.contains('pm-dialog-open')).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(document.body.classList.contains('pm-dialog-open')).toBe(false);
    first.unmount();

    act(() => {
      openPmDialog({ uid: PEER_UID, name: '小明' });
    });
    const second = render(<PmDialogOverlay />);
    expect(document.body.classList.contains('pm-dialog-open')).toBe(true);
    second.unmount();
    expect(document.body.classList.contains('pm-dialog-open')).toBe(false);
  });

  it('Esc 關閉浮層', async () => {
    render(<PmDialogOverlay />);
    expect(screen.getByRole('dialog')).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });
});

const HOLDS = [
  ['CONTENT_BLOCKED', '這則內容無法送出。'],
  ['CONTENT_REVISE', '內容含有不適當的字詞，請修改後再送出。'],
] as const;
const held = (code: string): Error =>
  Object.assign(new Error('server text'), { code: 'failed-precondition', details: { code } });

describe('PmDialogOverlay 樂觀送出（2026-12-11）', () => {
  const sendButton = (): HTMLButtonElement =>
    screen.getByRole('button', { name: '送出' }) as HTMLButtonElement;
  const input = (): HTMLTextAreaElement =>
    screen.getByPlaceholderText('輸入訊息') as HTMLTextAreaElement;
  function typeAndSend(text: string): void {
    fireEvent.input(input(), { target: { value: text } });
    const form = sendButton().closest('form');
    if (!form) throw new Error('form not found');
    fireEvent.submit(form);
  }
  function deferSend() {
    let resolve!: (value: { conversationId: string; messageId: string }) => void;
    let reject!: (error: unknown) => void;
    pmRepoMock.sendPrivateMessage.mockImplementationOnce(
      () => new Promise((done, fail) => { resolve = done; reject = fail; }),
    );
    return {
      resolve: (value: { conversationId: string; messageId: string }) => resolve(value),
      reject: (error: unknown) => reject(error),
    };
  }
  const bubbles = (): string[] =>
    Array.from(document.querySelectorAll('.pm-message-bubble')).map((el) => el.textContent ?? '');

  it('按下送出：氣泡立刻出現、顯示傳送中，輸入框清空且送出鈕不鎖', async () => {
    deferSend();
    render(<PmDialogOverlay />);
    setConversation([]);
    typeAndSend('hello');
    expect(bubbles()).toEqual(['hello']);
    expect(screen.getByText('傳送中')).toBeTruthy();
    expect(input().value).toBe('');
    // 可以接著送下一則（輸入後按鈕可按）。
    fireEvent.input(input(), { target: { value: 'again' } });
    expect(sendButton().disabled).toBe(false);
  });

  it('成功：伺服器訊息回來後無縫替換，不重複、傳送中消失、同一個節點', async () => {
    const send = deferSend();
    render(<PmDialogOverlay />);
    setConversation([]);
    typeAndSend('hello');
    const node = document.querySelector('.pm-message');
    await act(async () => {
      send.resolve({ conversationId: EXPECTED_CID, messageId: 'srv-1' });
      await Promise.resolve();
      await Promise.resolve();
    });
    setConversation([
      { id: 'srv-1', messageId: 'srv-1', fromUid: MY_UID, direction: 'out', body: 'hello', createdAt: Date.now() },
    ]);
    expect(bubbles()).toEqual(['hello']);
    expect(screen.queryByText('傳送中')).toBeNull();
    expect(document.querySelector('.pm-message')).toBe(node);
  });

  it('訂閱比 Callable 先回來：不會出現兩則', async () => {
    deferSend();
    render(<PmDialogOverlay />);
    setConversation([]);
    typeAndSend('hello');
    setConversation([
      { id: 'srv-2', messageId: 'srv-2', fromUid: MY_UID, direction: 'out', body: 'hello', createdAt: Date.now() },
    ]);
    expect(bubbles()).toEqual(['hello']);
    expect(screen.queryByText('傳送中')).toBeNull();
  });

  it('失敗：氣泡標示失敗（沿用錯誤文案），可重試或刪除', async () => {
    const first = deferSend();
    render(<PmDialogOverlay />);
    setConversation([]);
    typeAndSend('hello');
    await act(async () => {
      first.reject(Object.assign(new Error('x'), { code: 'functions/resource-exhausted' }));
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.getByText('私訊太頻繁，請稍後再試')).toBeTruthy());
    expect(document.querySelector('.pm-message.is-failed')).not.toBeNull();

    const second = deferSend();
    fireEvent.click(screen.getByRole('button', { name: '重試' }));
    expect(screen.getByText('傳送中')).toBeTruthy();
    expect(pmRepoMock.sendPrivateMessage).toHaveBeenCalledTimes(2);
    await act(async () => {
      second.reject(new Error('boom'));
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.getByText('私訊送出失敗')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '刪除' }));
    expect(bubbles()).toEqual([]);
  });

  it.each(HOLDS)('被伺服器擋下 %s：顯示對應句，只能刪除、不給重試', async (code, text) => {
    pmRepoMock.sendPrivateMessage.mockRejectedValueOnce(held(code));
    render(<PmDialogOverlay />);
    setConversation([]);
    typeAndSend('甲乙丙');
    await screen.findByText(text);
    expect(document.querySelector('.pm-message.is-failed')).not.toBeNull();
    expect(screen.queryByRole('button', { name: '重試' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '刪除' }));
    expect(bubbles()).toEqual([]);
  });

  it('多則連送：依序顯示、依序送出', async () => {
    const a = deferSend();
    deferSend();
    render(<PmDialogOverlay />);
    setConversation([]);
    typeAndSend('one');
    typeAndSend('two');
    expect(bubbles()).toEqual(['one', 'two']);
    expect(pmRepoMock.sendPrivateMessage).toHaveBeenCalledTimes(1);
    await act(async () => {
      a.resolve({ conversationId: EXPECTED_CID, messageId: 'm1' });
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(pmRepoMock.sendPrivateMessage).toHaveBeenCalledTimes(2));
    expect(pmRepoMock.sendPrivateMessage.mock.calls.map((c) => c[1])).toEqual(['one', 'two']);
  });

  it('空白訊息：送出鈕不能按、不送出也不跳提示', () => {
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    try {
      render(<PmDialogOverlay />);
      setConversation([]);
      expect(sendButton().disabled).toBe(true);
      typeAndSend('   ');
      expect(pmRepoMock.sendPrivateMessage).not.toHaveBeenCalled();
      expect(alert).not.toHaveBeenCalled();
    } finally { alert.mockRestore(); }
  });
});

describe('PmDialogOverlay 不顯示 UID（2026-12-11）', () => {
  it('標題只顯示名字，畫面文字沒有對方 UID', () => {
    render(<PmDialogOverlay />);
    setConversation([]);
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Peer');
    expect(dialog.textContent).not.toContain(PEER_UID);
  });

  it('沒有名字：先用收件匣對話列表的名字，再沒有就顯示「未知用戶」', () => {
    act(() => {
      openPmDialog({ uid: PEER_UID });
    });
    const first = render(<PmDialogOverlay />);
    expect(screen.getByRole('dialog').textContent).toContain('未知用戶');
    expect(screen.getByRole('dialog').textContent).not.toContain(PEER_UID);
    first.unmount();

    inboxStoreMock.threads = [{ id: EXPECTED_CID, peerUid: PEER_UID, peerName: '小明' }];
    act(() => {
      openPmDialog({ uid: PEER_UID });
    });
    render(<PmDialogOverlay />);
    expect(screen.getByRole('dialog').textContent).toContain('小明');
  });
});

describe('PmDialogOverlay 自己的訊息點一下才出現編輯／撤回', () => {
  it('點氣泡切換動作列', () => {
    render(<PmDialogOverlay />);
    setConversation([
      { id: 'o1', messageId: 'o1', fromUid: MY_UID, direction: 'out', body: 'mine', createdAt: Date.now() },
    ]);
    expect(document.querySelector('[data-pm-action="edit"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'mine' }));
    expect(document.querySelector('[data-pm-action="edit"]')).not.toBeNull();
    expect(document.querySelector('[data-pm-action="recall"]')).not.toBeNull();
  });

  async function editTo(next: string | null): Promise<ReturnType<typeof vi.fn>> {
    const prompt = vi.fn(() => next);
    vi.stubGlobal('prompt', prompt);
    fireEvent.click(screen.getByRole('button', { name: 'mine' }));
    await act(async () => { fireEvent.click(document.querySelector('[data-pm-action="edit"]')!); });
    return prompt;
  }

  it.each(HOLDS)('編輯被擋下 %s：顯示對應句，下次編輯帶回剛打的字', async (code, text) => {
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    pmRepoMock.editPrivateMessage.mockRejectedValueOnce(held(code));
    render(<PmDialogOverlay />);
    setConversation([
      { id: 'o3', messageId: 'o3', fromUid: MY_UID, direction: 'out', body: 'mine', createdAt: Date.now() },
    ]);
    await editTo('改成甲乙丙');
    await waitFor(() => expect(alert).toHaveBeenCalledWith(text));
    expect(alert).toHaveBeenCalledTimes(1);
    expect(await editTo(null)).toHaveBeenCalledWith('編輯訊息', '改成甲乙丙');
    expect(await editTo(null)).toHaveBeenCalledWith('編輯訊息', 'mine');
    vi.unstubAllGlobals();
  });

  it.each([
    ['message already read', '對方已讀，無法編輯或撤回'],
    ['message recalled', '訊息狀態已變更，無法編輯或撤回'],
  ])('編輯其他 failed-precondition（%s）照舊', async (message, text) => {
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    pmRepoMock.editPrivateMessage.mockRejectedValueOnce(Object.assign(new Error(message), { code: 'failed-precondition' }));
    render(<PmDialogOverlay />);
    setConversation([
      { id: 'o4', messageId: 'o4', fromUid: MY_UID, direction: 'out', body: 'mine', createdAt: Date.now() },
    ]);
    await editTo('new');
    await waitFor(() => expect(alert).toHaveBeenCalledWith(text));
    expect(await editTo(null)).toHaveBeenCalledWith('編輯訊息', 'mine');
    vi.unstubAllGlobals();
  });

  it('對方已讀：不能點出動作列', () => {
    render(<PmDialogOverlay />);
    setConversation([
      { id: 'o2', messageId: 'o2', fromUid: MY_UID, direction: 'out', body: 'read', peerRead: true, createdAt: Date.now() },
    ]);
    expect(screen.queryByRole('button', { name: 'read' })).toBeNull();
    expect(screen.getByText(/已讀/)).toBeTruthy();
  });
});
