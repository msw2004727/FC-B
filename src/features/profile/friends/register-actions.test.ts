import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('./friends-cache', async () => {
  class SocialBusyError extends Error {}
  return { runSocialAction: mocks.run, SocialBusyError };
});

import { getMessageAction } from '@/core/action-registry';
import { getUserFacingMessage } from '@/features/clubs/data/user-team-errors';

import { SocialBusyError } from './friends-cache';
import { friendRequestHandler as handler } from './register-actions';
import { SocialCallError } from './social-callable';

const ME = 'U' + 'a'.repeat(32);
const PEER = 'U' + 'b'.repeat(32);
const viewer = { uid: ME } as never;

function msg(over: Record<string, unknown> = {}, meta: Record<string, unknown> = {}) {
  return {
    actionType: 'friend_request',
    actionStatus: 'pending',
    meta: { fromUid: PEER, requestId: 'frq_x', expiresAt: Date.now() + 60_000, ...meta },
    ...over,
  } as never;
}

beforeEach(() => {
  mocks.run.mockReset();
});

describe('friend_request 收件匣操作', () => {
  it('登錄在 friend_request，提供同意／拒絕', () => {
    expect(getMessageAction('friend_request')).toBe(handler);
    expect(handler.actions.map((a) => a.key)).toEqual(['approve', 'reject']);
  });

  it('canAct：只有 pending、未過期、申請者合法且不是自己', () => {
    expect(handler.canAct(viewer, msg())).toBe(true);
    expect(handler.canAct({ uid: '' } as never, msg())).toBe(false);
    expect(handler.canAct(viewer, msg({ actionStatus: 'approved' }))).toBe(false);
    expect(handler.canAct(viewer, msg({}, { expiresAt: Date.now() - 1 }))).toBe(false);
    expect(handler.canAct(viewer, msg({}, { fromUid: 'bad' }))).toBe(false);
    expect(handler.canAct(viewer, msg({}, { fromUid: ME }))).toBe(false);
    expect(handler.canAct(viewer, msg({ meta: null }))).toBe(false);
  });

  it('同意→accept、拒絕→reject，peer 是申請者', async () => {
    mocks.run.mockResolvedValue({});
    await handler.actions[0]!.run(msg(), viewer, {} as never);
    await handler.actions[1]!.run(msg(), viewer, {} as never);
    expect(mocks.run.mock.calls).toEqual([
      [ME, PEER, 'accept'],
      [ME, PEER, 'reject'],
    ]);
  });

  it('已處理的申請不呼叫伺服器，回專屬文案', async () => {
    const err = await handler.actions[0]!.run(msg({ actionStatus: 'rejected' }), viewer, {} as never).catch((e) => e);
    expect(getUserFacingMessage(err)).toBe('這筆好友申請已處理');
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it('錯誤包成 UserFacingError：忙碌、伺服器錯誤碼、未知錯誤', async () => {
    mocks.run.mockRejectedValueOnce(new SocialBusyError());
    expect(getUserFacingMessage(await handler.actions[0]!.run(msg(), viewer, {} as never).catch((e) => e))).toBe('處理中，請稍候');

    mocks.run.mockRejectedValueOnce(new SocialCallError('EXPIRED'));
    expect(getUserFacingMessage(await handler.actions[0]!.run(msg(), viewer, {} as never).catch((e) => e))).toBe('這筆好友申請已過期');

    mocks.run.mockRejectedValueOnce(new Error('boom'));
    expect(getUserFacingMessage(await handler.actions[1]!.run(msg(), viewer, {} as never).catch((e) => e))).toBe('操作失敗，請重試。');
  });
});
