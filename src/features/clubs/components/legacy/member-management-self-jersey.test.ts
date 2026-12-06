// 一般成員自改背號（站長 12-06）：saveMyTeamMatchData 走 Callable updateMyTeamMatchData，不寫操作日誌。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TeamDoc } from '../../data/types';
import { isJerseyTakenError, saveMyTeamMatchData } from './member-management-actions';

const mocks = vi.hoisted(() => ({
  callFn: vi.fn(),
  writeOpLog: vi.fn(),
  saveTeamMemberMatchData: vi.fn(),
}));

vi.mock('@/data/callables', () => ({ callFn: mocks.callFn }));
vi.mock('@/data/inbox-delivery', () => ({ deliverInboxMessage: vi.fn() }));
vi.mock('@/data/op-log', () => ({ writeOpLog: mocks.writeOpLog }));
vi.mock('../../data/teams-write', () => ({
  MEMBER_MATCH_LIMITS: { jerseyNumber: 12, position: 20, notes: 80 },
  saveTeamMemberMatchData: mocks.saveTeamMemberMatchData,
  saveTeamMemberNote: vi.fn(),
  saveTeamRoleChange: vi.fn(),
}));

const team: TeamDoc = { id: 'tm_self', _docId: 'tm_self', name: '測試俱樂部' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.callFn.mockResolvedValue({ ok: true });
});

describe('saveMyTeamMatchData', () => {
  it('背號去前導零、位置去空白後呼叫 updateMyTeamMatchData；不寫 Firestore、不寫操作日誌', async () => {
    await expect(saveMyTeamMatchData({ team, jerseyNumber: ' 07 ', position: ' 中場 ' })).resolves.toEqual({ ok: true });
    expect(mocks.callFn).toHaveBeenCalledWith('updateMyTeamMatchData', { teamId: 'tm_self', jerseyNumber: '7', position: '中場' });
    expect(mocks.saveTeamMemberMatchData).not.toHaveBeenCalled();
    expect(mocks.writeOpLog).not.toHaveBeenCalled();
  });

  it('空白背號送空字串', async () => {
    await saveMyTeamMatchData({ team, jerseyNumber: '', position: '' });
    expect(mocks.callFn).toHaveBeenCalledWith('updateMyTeamMatchData', { teamId: 'tm_self', jerseyNumber: '', position: '' });
  });

  it.each(['1000', 'abc'])('背號 %s 格式不符：不呼叫、回 invalid', async (raw) => {
    await expect(saveMyTeamMatchData({ team, jerseyNumber: raw, position: '' })).resolves.toEqual({ ok: false, reason: 'invalid' });
    expect(mocks.callFn).not.toHaveBeenCalled();
  });
});

describe('isJerseyTakenError', () => {
  it('already-exists＋JERSEY_TAKEN（message 或 details）才算', () => {
    expect(isJerseyTakenError({ code: 'already-exists', message: 'JERSEY_TAKEN' })).toBe(true);
    expect(isJerseyTakenError({ code: 'functions/already-exists', message: 'x', details: { reason: 'JERSEY_TAKEN' } })).toBe(true);
    expect(isJerseyTakenError({ code: 'already-exists', message: 'OTHER' })).toBe(false);
    expect(isJerseyTakenError({ code: 'failed-precondition', message: 'JERSEY_TAKEN' })).toBe(false);
    expect(isJerseyTakenError(null)).toBe(false);
  });
});
