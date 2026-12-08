// club-unify §10.4：所有俱樂部的入隊審核都走 Callable reviewTeamJoin（成員頁審核清單呼叫 reviewTeamJoinRequest）；
// 申請端遇到伺服器 JOIN_REQUEST_PENDING／JOIN_REQUEST_COOLDOWN 時拋 JoinRequestBlockedError。
//
// 修正前應失敗的理由：修正前官方俱樂部的同意／拒絕由前端直寫 users、呼叫 syncGroupActionStatus 並自發通知，
// 只有自建俱樂部走 reviewTeamJoin；申請被伺服器擋下時只回通用錯誤，拿不到剩餘小時。

import { describe, it, expect, beforeEach, vi } from 'vitest';

const { callFnMock, deliverMock, getDocMock, updateDocMock } = vi.hoisted(() => ({
  callFnMock: vi.fn(),
  deliverMock: vi.fn(),
  getDocMock: vi.fn(),
  updateDocMock: vi.fn(),
}));

vi.mock('@/data/callables', () => ({ callFn: callFnMock }));
vi.mock('@/data/firebase', () => ({ getFirebase: vi.fn(async () => ({ db: {} })) }));
vi.mock('@/data/inbox-delivery', () => ({ deliverInboxMessage: deliverMock }));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn((_db: unknown, c: string, id: string) => ({ c, id })),
  getDoc: getDocMock,
  updateDoc: updateDocMock,
  serverTimestamp: vi.fn(() => ({ __ts: true })),
}));
vi.mock('@/i18n/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n/i18n')>()),
  t: (key: string) => key,
}));

import {
  JoinRequestBlockedError,
  requestTeamJoin,
  reviewTeamJoinRequest,
} from '@/features/clubs/data/membership';
import type { TeamDoc } from '@/features/clubs/data/types';
import { getUserFacingMessage } from '@/features/clubs/data/user-team-errors';

const TEAM_ID = 'team_official_1';
const target = { teamId: TEAM_ID, groupId: 'tjr_1', applicantUid: 'Uapplicant', teamName: '官方隊' };

function callsNamed(name: string): unknown[] {
  return callFnMock.mock.calls.filter((c) => c[0] === name).map((c) => c[1]);
}

beforeEach(() => {
  callFnMock.mockReset();
  deliverMock.mockReset();
  getDocMock.mockReset();
  updateDocMock.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('reviewTeamJoinRequest（所有俱樂部走 reviewTeamJoin）', () => {
  it('approve：只呼叫 reviewTeamJoin，membershipAdded 時重算人數並寫審計；不直寫 users、不自發通知、不呼叫 syncGroupActionStatus', async () => {
    callFnMock.mockImplementation(async (name: string) =>
      name === 'reviewTeamJoin'
        ? { ok: true, teamId: TEAM_ID, groupId: 'tjr_1', applicantUid: 'Uapplicant', actionStatus: 'approved', alreadyReviewed: false, membershipAdded: true, alreadyMember: false, updatedMessages: 2, reviewerName: '主席' }
        : { success: true });

    const res = await reviewTeamJoinRequest(target, 'approve');

    expect(res.actionStatus).toBe('approved');
    expect(callsNamed('reviewTeamJoin')).toEqual([{ teamId: TEAM_ID, groupId: 'tjr_1', applicantUid: 'Uapplicant', action: 'approve' }]);
    expect(callsNamed('recountTeamMembers')).toEqual([{ teamId: TEAM_ID }]);
    await vi.waitFor(() => expect(callsNamed('writeAuditLog')).toHaveLength(1));
    expect(callsNamed('writeAuditLog')[0]).toMatchObject({ action: 'team_join_approve', targetId: TEAM_ID, targetLabel: '官方隊', meta: { teamId: TEAM_ID, statusTo: 'approved' } });
    expect(callsNamed('syncGroupActionStatus')).toHaveLength(0);
    expect(callsNamed('deliverToInbox')).toHaveLength(0);
    expect(callsNamed('enqueuePrivilegedLineNotification')).toHaveLength(0);
    expect(updateDocMock).not.toHaveBeenCalled();
    expect(deliverMock).not.toHaveBeenCalled();
  });

  it('已是成員（membershipAdded=false）不重算人數', async () => {
    callFnMock.mockResolvedValue({ ok: true, actionStatus: 'approved', alreadyReviewed: false, membershipAdded: false, alreadyMember: true });
    await reviewTeamJoinRequest(target, 'approve');
    expect(callsNamed('recountTeamMembers')).toHaveLength(0);
  });

  it('reject：action 帶 reject，審計寫 team_join_reject', async () => {
    callFnMock.mockResolvedValue({ ok: true, actionStatus: 'rejected', alreadyReviewed: false, membershipAdded: false });
    await reviewTeamJoinRequest(target, 'reject');
    expect(callsNamed('reviewTeamJoin')[0]).toMatchObject({ action: 'reject' });
    await vi.waitFor(() => expect(callsNamed('writeAuditLog')).toHaveLength(1));
    expect(callsNamed('writeAuditLog')[0]).toMatchObject({ action: 'team_join_reject', meta: { statusTo: 'rejected' } });
  });

  it('已由別人審過（alreadyReviewed=true）不重寫審計；審計失敗不影響結果', async () => {
    callFnMock.mockResolvedValue({ ok: true, actionStatus: 'rejected', alreadyReviewed: true, reviewerName: '經理' });
    await expect(reviewTeamJoinRequest(target, 'approve')).resolves.toMatchObject({ alreadyReviewed: true, reviewerName: '經理' });
    expect(callsNamed('writeAuditLog')).toHaveLength(0);

    callFnMock.mockReset();
    callFnMock.mockImplementation(async (name: string) => {
      if (name === 'writeAuditLog') throw new Error('audit down');
      return { ok: true, actionStatus: 'approved', alreadyReviewed: false, membershipAdded: false };
    });
    await expect(reviewTeamJoinRequest(target, 'approve')).resolves.toMatchObject({ actionStatus: 'approved' });
  });

  it('teamId 照呼叫端給的原樣送出（不改格式），只去空白', async () => {
    callFnMock.mockResolvedValue({ ok: true, actionStatus: 'approved', alreadyReviewed: false });
    await reviewTeamJoinRequest({ ...target, teamId: ' tm_1792700000000_own001 ' }, 'approve');
    expect(callsNamed('reviewTeamJoin')[0]).toMatchObject({ teamId: 'tm_1792700000000_own001' });
  });

  it('缺 teamId／groupId／applicantUid 時不呼叫 Callable，回 notFound 文案', async () => {
    const err = await reviewTeamJoinRequest({ ...target, groupId: ' ' }, 'approve').catch((e: unknown) => e);
    expect(getUserFacingMessage(err)).toBe('clubs.joinReview.error.notFound');
    expect(callFnMock).not.toHaveBeenCalled();
  });

  it('錯誤碼轉成使用者文案（UserFacingError），不露出原始錯誤', async () => {
    callFnMock.mockRejectedValue(Object.assign(new Error('TEAM_JOIN_REVIEW_DENIED'), { code: 'functions/permission-denied' }));
    const denied = await reviewTeamJoinRequest(target, 'approve').catch((e: unknown) => e);
    expect(getUserFacingMessage(denied)).toBe('clubs.joinReview.error.denied');

    callFnMock.mockRejectedValue(Object.assign(new Error('APPLICANT_NOT_FOUND'), { code: 'functions/not-found' }));
    const missing = await reviewTeamJoinRequest(target, 'approve').catch((e: unknown) => e);
    expect(getUserFacingMessage(missing)).toBe('clubs.joinReview.error.notFound');

    callFnMock.mockRejectedValue(new Error('internal stack trace'));
    const unknown = await reviewTeamJoinRequest(target, 'approve').catch((e: unknown) => e);
    expect(getUserFacingMessage(unknown)).toBe('clubs.joinReview.error.failed');
  });
});

describe('requestTeamJoin：伺服器擋下重複申請', () => {
  const team = { id: TEAM_ID, name: '官方隊', captainUid: 'Ucap', leaderUids: ['Uleader'] } as TeamDoc;

  it.each([
    ['JOIN_REQUEST_PENDING', 5, 5],
    ['JOIN_REQUEST_COOLDOWN', 0.2, 1],
    ['JOIN_REQUEST_COOLDOWN', undefined, 24],
  ] as const)('%s（retryAfterHours=%s）→ JoinRequestBlockedError，小時=%s；不再投遞下一位、不送 LINE', async (code, hours, expected) => {
    deliverMock.mockRejectedValue(Object.assign(new Error(code), {
      code: 'functions/failed-precondition',
      details: hours === undefined ? undefined : { retryAfterHours: hours },
    }));
    callFnMock.mockResolvedValue({ success: true });

    const err = await requestTeamJoin({ team, applicant: { uid: 'Uapplicant', displayName: '候選人' } }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(JoinRequestBlockedError);
    expect((err as JoinRequestBlockedError).code).toBe(code);
    expect((err as JoinRequestBlockedError).retryAfterHours).toBe(expected);
    expect(deliverMock).toHaveBeenCalledTimes(1);
    expect(callsNamed('enqueuePrivilegedLineNotification')).toHaveLength(0);
    expect(callsNamed('writeAuditLog')).toHaveLength(0);
  });

  it('其他投遞錯誤維持原行為：逐位嘗試，全部失敗才拋一般錯誤', async () => {
    deliverMock.mockRejectedValue(Object.assign(new Error('RECIPIENT_NOT_TEAM_STAFF'), { code: 'functions/permission-denied' }));
    callFnMock.mockResolvedValue({ success: true });
    const err = await requestTeamJoin({ team, applicant: { uid: 'Uapplicant', displayName: '候選人' } }).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(JoinRequestBlockedError);
    expect(deliverMock).toHaveBeenCalledTimes(2);
  });
});
