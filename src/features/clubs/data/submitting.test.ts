// 俱樂部寫入期間登記「送出中」：寫到一半不會被自動重載，成功或失敗都要放開。
import { afterEach, describe, expect, it, vi } from 'vitest';

let finish: { ok: (v: unknown) => void; fail: (e: Error) => void } | undefined;
const hold = vi.fn(() => new Promise((ok, fail) => { finish = { ok, fail }; }));
vi.mock('@/data/callables', async (load) => ({ ...(await load<object>()), callFn: hold }));
vi.mock('@/data/firebase', () => ({ getFirebase: vi.fn(async () => ({ db: {} })) }));
vi.mock('firebase/firestore', () => ({ doc: vi.fn(() => ({})), collection: vi.fn(() => ({})), deleteDoc: hold }));

const { isSubmitting, _resetSubmitGuardForTest } = await import('@/core/submit-guard');
const { acceptInvite, revokeInvite } = await import('./subgroup-invites');
const { deleteTeamSubgroup } = await import('./subgroups');
const { reviewTeamJoinRequest } = await import('./membership');

afterEach(() => { _resetSubmitGuardForTest(); hold.mockClear(); finish = undefined; });

describe.each([
  ['接受分組邀請', () => acceptInvite('t1', 'x.y')],
  ['撤回分組邀請', () => revokeInvite('t1', 'iv1')],
  ['刪除分組', () => deleteTeamSubgroup('t1', 'sg01')],
  ['入隊審核', () => reviewTeamJoinRequest({ teamId: 't1', groupId: 'g1', applicantUid: 'u1' }, 'approve')],
])('%s', (_name, run) => {
  it.each(['成功', '失敗'])('等待結果時標記送出中，%s後放開', async (end) => {
    expect(isSubmitting()).toBe(false);
    const done = run().then(() => 'ok', () => 'err');
    await vi.waitFor(() => expect(hold).toHaveBeenCalledTimes(1));
    expect(isSubmitting()).toBe(true);
    if (end === '成功') finish?.ok({ status: 'JOINED', actionStatus: 'approved', alreadyReviewed: true });
    else finish?.fail(new Error('x'));
    expect(await done).toBe(end === '成功' ? 'ok' : 'err');
    expect(isSubmitting()).toBe(false);
  });
});
