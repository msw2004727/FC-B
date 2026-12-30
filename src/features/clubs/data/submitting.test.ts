// 俱樂部與分隊寫入期間登記「送出中」：寫到一半不會被自動重載，成功或失敗都要放開。
import { afterEach, describe, expect, it, vi } from 'vitest';

let finish: { ok: (v: unknown) => void; fail: (e: Error) => void } | undefined;
const pend = (): Promise<unknown> => new Promise((ok, fail) => { finish = { ok, fail }; });
const hold = vi.fn(pend);
vi.mock('@/data/callables', async (load) => ({ ...(await load<object>()), callFn: hold }));
vi.mock('@/data/firebase', () => ({ getFirebase: vi.fn(async () => ({ db: {} })) }));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn(() => ({})), collection: vi.fn(() => ({})), deleteDoc: hold, updateDoc: hold, serverTimestamp: vi.fn(),
  getDoc: vi.fn(async () => ({ exists: () => true, data: () => ({ teamId: 't1', teamIds: ['t1'] }) })),
  writeBatch: vi.fn(() => ({ update: vi.fn(), commit: hold })),
}));

const { isSubmitting, _resetSubmitGuardForTest } = await import('@/core/submit-guard');
const { acceptInvite, revokeInvite } = await import('./subgroup-invites');
const { deleteTeamSubgroup } = await import('./subgroups');
const { leaveTeam, requestTeamJoin, reviewTeamJoinRequest } = await import('./membership');
const { commitTeamAssignments } = await import('@/features/events/data/team-split-writes');

afterEach(() => { _resetSubmitGuardForTest(); hold.mockReset(); hold.mockImplementation(pend); finish = undefined; });

let seq = 0; // 站內信 5 秒內同一份不重寄，每次用不同收件人

describe.each([
  ['接受分組邀請', () => acceptInvite('t1', 'x.y')],
  ['撤回分組邀請', () => revokeInvite('t1', 'iv1')],
  ['刪除分組', () => deleteTeamSubgroup('t1', 'sg01')],
  ['入隊審核', () => reviewTeamJoinRequest({ teamId: 't1', groupId: 'g1', applicantUid: 'u1' }, 'approve')],
  ['申請加入', () => requestTeamJoin({ team: { id: 't1', name: '隊', captainUid: `c${++seq}` }, applicant: { uid: 'u1', displayName: '甲' } } as never)],
  ['退出俱樂部', () => leaveTeam({ team: { id: 't1' }, self: { uid: 'u1' } } as never)],
  ['隨機分隊', () => commitTeamAssignments('e1', [{ reg: { id: 'r', _docId: 'r1' }, teamKey: 'A' }] as never)],
])('%s', (_name, run) => {
  it.each(['成功', '失敗'])('等待結果時標記送出中，%s後放開', async (end) => {
    expect(isSubmitting()).toBe(false);
    const done = run().then(() => 'ok', () => 'err');
    await vi.waitFor(() => expect(hold).toHaveBeenCalledTimes(1));
    expect(isSubmitting()).toBe(true);
    // 後面的步驟照同樣結果直接過
    hold.mockImplementation(async () => { if (end === '失敗') throw new Error('x'); return {}; });
    if (end === '成功') finish?.ok({ status: 'JOINED', actionStatus: 'approved', alreadyReviewed: true });
    else finish?.fail(new Error('x'));
    expect(await done).toBe(end === '成功' ? 'ok' : 'err');
    expect(isSubmitting()).toBe(false);
  });
});
