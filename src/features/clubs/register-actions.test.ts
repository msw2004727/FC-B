// club-unify plan §10.11（站長 r2「拿掉，只在成員頁審」）：站內信的入隊申請只當提醒，收件匣不再同意／拒絕／忽略。
// 修正前應失敗的理由：修正前 team_join_request 登錄 approve／reject／ignore 三個動作，
// canAct 會讀俱樂部文件判斷幹部身分，並直接呼叫 approveTeamJoin／rejectTeamJoin／ignoreTeamJoin。
import { describe, it, expect, vi } from 'vitest';

const { loadTeamMock, callFnMock } = vi.hoisted(() => ({ loadTeamMock: vi.fn(), callFnMock: vi.fn() }));

vi.mock('@/features/clubs/data/teams-repo', () => ({ loadTeam: loadTeamMock }));
vi.mock('@/data/callables', () => ({ callFn: callFnMock }));

// 匯入就會觸發 registerMessageAction('team_join_request', …)
import '@/features/clubs/register-actions';
import { getMessageAction } from '@/core/action-registry';
import type { InboxMessageLike, MessageActionViewer } from '@/core/action-registry';

const message: InboxMessageLike = {
  id: 'msg1',
  actionType: 'team_join_request',
  actionStatus: 'pending',
  meta: { teamId: 'team1', applicantUid: 'Uapplicant', applicantName: '候選人', groupId: 'g1' },
};

describe('register-actions: team_join_request（只當提醒）', () => {
  it('仍登錄 team_join_request，但沒有任何收件匣動作', () => {
    const handler = getMessageAction('team_join_request');
    expect(handler).not.toBeNull();
    expect(handler!.actions).toEqual([]);
  });

  it.each([
    ['主席', { uid: 'Ucap', role: 'user' }],
    ['管理員', { uid: 'Uadmin', role: 'admin' }],
    ['總管理員', { uid: 'Usuper', role: 'super_admin' }],
  ] as const)('%s也不能在收件匣審核；不讀俱樂部文件、不呼叫任何 Callable', async (_label, viewer) => {
    const handler = getMessageAction('team_join_request')!;
    expect(await handler.canAct(viewer as MessageActionViewer, message)).toBe(false);
    expect(loadTeamMock).not.toHaveBeenCalled();
    expect(callFnMock).not.toHaveBeenCalled();
  });
});
