// 群組：送出、編輯、改名被伺服器擋下時顯示對應那句；一般錯誤照舊。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ME = `U${'a'.repeat(32)}`;
const PEER = `U${'b'.repeat(32)}`;
const BLOCKED = '這則內容無法送出。';
const REVISE = '內容含有不適當的字詞，請修改後再送出。';
const HOLDS = [['CONTENT_BLOCKED', BLOCKED], ['CONTENT_REVISE', REVISE]] as const;
const held = (code: string): Error =>
  Object.assign(new Error('server text'), { code: 'failed-precondition', details: { code } });

vi.mock('@/features/profile/data/viewer', () => ({ useViewer: () => ({ uid: `U${'a'.repeat(32)}` }) }));
vi.mock('@/core/overlay-back', () => ({ pushOverlay: () => () => undefined }));
vi.mock('./PmFriendPicker', () => ({ PmFriendPicker: () => null, usePickerFriends: () => [] }));

import { toast } from '@/ui/Toast';
import { setPmChatApi, type PmChatApi } from '../data/pm-chat-api';
import { createMemoryPmChatApi } from '../data/pm-chat-memory';
import { _resetPmGroupOutboxForTest } from '../data/pm-group-outbox';
import { closePmGroupDialog, openPmGroupDialog } from './pm-group-store';
import PmGroupDialog from './PmGroupDialog';

let api: PmChatApi;
let show: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  _resetPmGroupOutboxForTest();
  api = createMemoryPmChatApi({
    me: ME,
    directory: { [ME]: { name: '我' }, [PEER]: { name: '阿明' } },
    groups: [{
      info: { groupId: 'g1', name: '週六羽球', ownerUid: ME, members: [{ uid: ME, name: '我' }, { uid: PEER, name: '阿明' }] },
      messages: [{ id: 'm1', fromUid: ME, senderName: '我', body: '原本的字', createdAt: Date.now() }],
      unread: 0,
    }],
  });
  setPmChatApi(api);
  show = vi.spyOn(toast, 'show').mockImplementation(() => undefined as never);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  openPmGroupDialog({ groupId: 'g1', name: '週六羽球' });
  render(<PmGroupDialog />);
  await screen.findByText('原本的字');
});
afterEach(() => {
  cleanup();
  closePmGroupDialog();
  setPmChatApi(null);
  vi.restoreAllMocks();
});

function send(text: string): void {
  const input = screen.getByPlaceholderText('輸入訊息');
  fireEvent.input(input, { target: { value: text } });
  fireEvent.submit(input.closest('form')!);
}
async function edit(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: '原本的字' }));
  await waitFor(() => expect(document.querySelector('[data-pm-action="edit"]')).not.toBeNull());
  fireEvent.click(document.querySelector('[data-pm-action="edit"]')!);
}

describe('群組被伺服器擋下', () => {
  it.each(HOLDS)('送出 %s：泡泡顯示對應句，只能刪除', async (code, text) => {
    vi.spyOn(api, 'sendGroupMessage').mockRejectedValue(held(code));
    send('甲乙丙');
    await screen.findByText(text);
    expect(screen.queryByRole('button', { name: '重試' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '刪除' }));
    await waitFor(() => expect(screen.queryByText('甲乙丙')).toBeNull());
  });

  it('送出一般錯誤：照舊可以重試', async () => {
    const call = vi.spyOn(api, 'sendGroupMessage').mockRejectedValue(new Error('boom'));
    send('明天見');
    await screen.findByText('私訊送出失敗');
    fireEvent.click(screen.getByRole('button', { name: '重試' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
  });

  it.each(HOLDS)('編輯 %s：顯示對應句，下次編輯帶回剛打的字，按取消就回原文', async (code, text) => {
    vi.spyOn(api, 'editGroupMessage').mockRejectedValue(held(code));
    const prompt = vi.spyOn(window, 'prompt').mockReturnValueOnce('改成甲乙丙').mockReturnValue(null);
    await edit();
    await waitFor(() => expect(show).toHaveBeenCalledWith({ message: text, tone: 'error' }));
    expect(show).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(document.querySelector('.is-pending')).toBeNull());
    await edit();
    expect(prompt).toHaveBeenLastCalledWith('編輯訊息', '改成甲乙丙');
    await edit();
    expect(prompt).toHaveBeenLastCalledWith('編輯訊息', '原本的字');
  });

  it('編輯一般錯誤：照舊', async () => {
    vi.spyOn(api, 'editGroupMessage').mockRejectedValue(Object.assign(new Error('x'), { code: 'failed-precondition' }));
    const prompt = vi.spyOn(window, 'prompt').mockReturnValueOnce('新的字').mockReturnValue(null);
    await edit();
    await waitFor(() => expect(show).toHaveBeenCalledWith({ message: '編輯失敗，請稍後再試', tone: 'error' }));
    await waitFor(() => expect(document.querySelector('.is-pending')).toBeNull());
    await edit();
    expect(prompt).toHaveBeenLastCalledWith('編輯訊息', '原本的字');
  });

  it.each([...HOLDS, ['OTHER', '改名失敗，請稍後再試']] as const)('改名 %s：顯示對應句，留在改名畫面且字還在', async (code, text) => {
    vi.spyOn(api, 'renamePmGroup').mockRejectedValue(held(code));
    fireEvent.click(document.querySelector('.pmg-head, [aria-label*="成員"]')!);
    fireEvent.click(await screen.findByRole('button', { name: '改名' }));
    const input = document.querySelector<HTMLInputElement>('.pmg-input')!;
    fireEvent.input(input, { target: { value: '戊己羽球' } });
    fireEvent.click(document.querySelector('.pmg-form .pmg-primary')!);
    await waitFor(() => expect(show).toHaveBeenCalledWith({ message: text, tone: 'error' }));
    expect(document.querySelector<HTMLInputElement>('.pmg-input')!.value).toBe('戊己羽球');
  });
});
