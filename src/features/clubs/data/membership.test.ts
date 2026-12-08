import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ── mocks（必須在 import 之下）─────────────
vi.mock('@/data/firebase', () => ({
  getFirebase: vi.fn(),
}));
vi.mock('@/data/callables', () => ({
  callFn: vi.fn(),
}));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn(),
  getDoc: vi.fn(),
  updateDoc: vi.fn(),
  serverTimestamp: vi.fn(() => ({ __serverTimestamp: true })),
}));

import { callFn } from '@/data/callables';
import { getFirebase } from '@/data/firebase';
import {
  doc as fsDoc,
  getDoc as fsGetDoc,
  serverTimestamp as fsServerTimestamp,
  updateDoc as fsUpdateDoc,
} from 'firebase/firestore';

import { _resetRecentInboxDeliveryForTest } from '@/data/inbox-delivery';
import golden from './__fixtures__/membership-golden.json';
import {
  buildLeaveMembershipUpdate,
  leaveTeam,
  normalizeMembership,
  requestTeamJoin,
} from './membership';
import type { TeamDoc, TeamMember } from './types';

/* ──────────────────────────────────────────────────
 * 純函式 golden 測試（讀 __fixtures__/membership-golden.json）
 * ────────────────────────────────────────────────── */

describe('normalizeMembership (golden)', () => {
  for (const tc of golden.normalizeMembership) {
    it(tc.name, () => {
      expect(normalizeMembership(tc.input as Record<string, unknown>)).toEqual(tc.output);
    });
  }
});

describe('buildLeaveMembershipUpdate (golden)', () => {
  for (const tc of golden.buildLeaveMembershipUpdate) {
    it(tc.name, () => {
      const { selfDoc, teamId } = tc.input as {
        selfDoc: Record<string, unknown>;
        teamId: string;
      };
      expect(buildLeaveMembershipUpdate(selfDoc, teamId)).toEqual(tc.output);
    });
  }
});

/* ──────────────────────────────────────────────────
 * 非同步動作測試（Callable 名稱、request 欄位、寫入路徑、payload、best-effort）
 * ────────────────────────────────────────────────── */

const mockDb = { __db: 'mock' };
const callFnMock = vi.mocked(callFn);
const getFirebaseMock = vi.mocked(getFirebase);
const docMock = vi.mocked(fsDoc);
const getDocMock = vi.mocked(fsGetDoc);
const updateDocMock = vi.mocked(fsUpdateDoc);
const serverTimestampMock = vi.mocked(fsServerTimestamp);

type CallFnImpl = (name: string, request: unknown) => Promise<unknown>;

const defaultCallFnImpl: CallFnImpl = async (name) => {
  if (name === 'deliverToInbox') return { success: true, delivered: 1 };
  if (name === 'syncGroupActionStatus') return { success: true, updated: 0 };
  if (name === 'autoPromoteTeamRole') return { success: true, targetUid: '', newRole: 'user' };
  if (name === 'writeAuditLog') return { success: true, dayKey: '', timeKey: '' };
  if (name === 'enqueuePrivilegedLineNotification') {
    return { queued: true, skipped: false, queueId: 'q1' };
  }
  return { success: true };
};

beforeEach(() => {
  _resetRecentInboxDeliveryForTest();
  vi.clearAllMocks();
  getFirebaseMock.mockResolvedValue({ db: mockDb } as never);
  docMock.mockImplementation(((...args: unknown[]) => {
    const path = args.slice(1).map((v) => String(v)).join('/');
    return { __ref: path } as never;
  }) as never);
  getDocMock.mockResolvedValue({
    exists: () => true,
    data: () => ({}),
  } as never);
  updateDocMock.mockResolvedValue(undefined as never);
  serverTimestampMock.mockReturnValue({ __serverTimestamp: true } as never);
  callFnMock.mockImplementation(defaultCallFnImpl as never);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/* ── requestTeamJoin ─────────────────────────── */

describe('requestTeamJoin', () => {
  const baseTeam: TeamDoc = {
    id: 'team_main',
    name: 'Main Team',
    captainUid: 'cap_uid',
    leaderUids: ['leader_uid'],
    coachUids: ['coach_uid'],
  };
  const baseApplicant: TeamMember = {
    uid: 'applicant_uid',
    displayName: '申請者',
  };

  it('deliverToInbox 對每位幹部 + enqueuePrivilegedLineNotification + writeAuditLog', async () => {
    const result = await requestTeamJoin({ team: baseTeam, applicant: baseApplicant });
    expect(result).toBeTruthy();
    expect((result as { groupId: string }).groupId).toMatch(/^tjr_/);

    const calls = callFnMock.mock.calls;

    // deliverToInbox 三次（cap/leader/coach）+ line 三次 + audit 一次
    const inboxCalls = calls.filter((c) => c[0] === 'deliverToInbox');
    expect(inboxCalls).toHaveLength(3);
    const deliveredUids = inboxCalls.map((c) => (c[1] as { targetUid: string }).targetUid);
    expect(deliveredUids.sort()).toEqual(['cap_uid', 'coach_uid', 'leader_uid']);

    for (const c of inboxCalls) {
      const req = c[1] as { message: Record<string, unknown>; targetUid: string };
      expect(req.message['title']).toBe('俱樂部加入申請');
      expect(req.message['body']).toBe('申請者 申請加入「Main Team」俱樂部，請審核此申請。');
      expect(req.message['type']).toBe('system');
      expect(req.message['typeName']).toBe('系統');
      expect(req.message['senderName']).toBe('申請者');
      expect(req.message['actionType']).toBe('team_join_request');
      expect(req.message['actionStatus']).toBe('pending');
      const meta = req.message['meta'] as Record<string, unknown>;
      expect(meta).toMatchObject({
        teamId: 'team_main',
        teamName: 'Main Team',
        applicantUid: 'applicant_uid',
        applicantName: '申請者',
      });
      expect(meta['groupId']).toMatch(/^tjr_/);
    }

    const lineCalls = calls.filter((c) => c[0] === 'enqueuePrivilegedLineNotification');
    expect(lineCalls).toHaveLength(3);
    for (const c of lineCalls) {
      const req = c[1] as Record<string, unknown>;
      expect(req['category']).toBe('system');
      expect(req['source']).toBe('team_join_request');
      expect(typeof req['uid']).toBe('string');
      expect(req['title']).toBe('俱樂部加入申請');
    }

    const auditCalls = calls.filter((c) => c[0] === 'writeAuditLog');
    expect(auditCalls).toHaveLength(1);
    expect(auditCalls[0]![1]).toMatchObject({
      action: 'team_join_request',
      targetType: 'team',
      targetId: 'team_main',
      targetLabel: 'Main Team',
      result: 'success',
      source: 'web',
    });
  });

  it('全部 deliverToInbox 回 already-exists 仍成功，LINE 與 audit 照常呼叫', async () => {
    callFnMock.mockImplementation((async (name: string, request: unknown) => {
      if (name === 'deliverToInbox') {
        throw {
          code: 'functions/already-exists',
          message: 'MESSAGE_ID_ALREADY_EXISTS',
        };
      }
      return defaultCallFnImpl(name, request);
    }) as never);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(
      requestTeamJoin({ team: baseTeam, applicant: baseApplicant }),
    ).resolves.toBeTruthy();

    const calls = callFnMock.mock.calls;
    expect(calls.filter((c) => c[0] === 'deliverToInbox')).toHaveLength(3);
    const lineCalls = calls.filter((c) => c[0] === 'enqueuePrivilegedLineNotification');
    expect(lineCalls).toHaveLength(3);
    expect(lineCalls.map((c) => (c[1] as { uid: string }).uid).sort())
      .toEqual(['cap_uid', 'coach_uid', 'leader_uid']);
    const auditCalls = calls.filter((c) => c[0] === 'writeAuditLog');
    expect(auditCalls).toHaveLength(1);
    expect(auditCalls[0]![1]).toMatchObject({
      action: 'team_join_request',
      targetId: 'team_main',
      result: 'success',
    });
    expect(warnSpy).not.toHaveBeenCalledWith(
      '[membership] requestTeamJoin.deliverToInbox failed',
      expect.anything(),
    );
  });

  it('一位職員 already-exists、其餘成功時仍成功且不記錄投遞失敗警告', async () => {
    callFnMock.mockImplementation((async (name: string, request: unknown) => {
      if (
        name === 'deliverToInbox'
        && (request as { targetUid: string }).targetUid === 'cap_uid'
      ) {
        throw {
          code: 'functions/already-exists',
          message: 'MESSAGE_ID_ALREADY_EXISTS',
        };
      }
      return defaultCallFnImpl(name, request);
    }) as never);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(
      requestTeamJoin({ team: baseTeam, applicant: baseApplicant }),
    ).resolves.toBeTruthy();

    const inboxCalls = callFnMock.mock.calls.filter((c) => c[0] === 'deliverToInbox');
    expect(inboxCalls).toHaveLength(3);
    expect(inboxCalls.map((c) => (c[1] as { targetUid: string }).targetUid).sort())
      .toEqual(['cap_uid', 'coach_uid', 'leader_uid']);
    expect(warnSpy).not.toHaveBeenCalledWith(
      '[membership] requestTeamJoin.deliverToInbox failed',
      expect.anything(),
    );
  });

  it('每次 deliverToInbox 的訊息與收件人均符合線上 team_join_request 條件', async () => {
    const result = await requestTeamJoin({ team: baseTeam, applicant: baseApplicant });
    expect(result).toBeTruthy();

    const inboxCalls = callFnMock.mock.calls.filter((c) => c[0] === 'deliverToInbox');
    expect(inboxCalls).toHaveLength(3);
    for (const c of inboxCalls) {
      const request = c[1] as { message: Record<string, unknown>; targetUid: string };
      const message = request.message;
      expect(message['actionType']).toBe('team_join_request');
      expect(message['actionStatus']).toBe('pending');
      expect('reviewerName' in message).toBe(false);

      const meta = message['meta'] as Record<string, unknown>;
      expect(Object.keys(meta).sort()).toEqual([
        'applicantName',
        'applicantUid',
        'groupId',
        'teamId',
        'teamName',
      ]);
      expect(meta['applicantUid']).toBe('applicant_uid');
      expect(meta['groupId']).toMatch(/^tjr_\d{10,16}_[a-z0-9]{1,8}$/);
      expect(meta['groupId']).toBe((result as { groupId: string }).groupId);
      expect(['cap_uid', 'leader_uid', 'coach_uid']).toContain(request.targetUid);
    }
  });

  it('Math.random 回傳 0 時 groupId 仍符合線上格式', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);

    const result = await requestTeamJoin({ team: baseTeam, applicant: baseApplicant });
    expect(result).toBeTruthy();
    const groupId = (result as { groupId: string }).groupId;
    expect(groupId).toMatch(/^tjr_\d{10,16}_[a-z0-9]{1,8}$/);

    const inboxCalls = callFnMock.mock.calls.filter((c) => c[0] === 'deliverToInbox');
    expect(inboxCalls).toHaveLength(3);
    for (const c of inboxCalls) {
      const request = c[1] as { message: { meta: { groupId: string } } };
      expect(request.message.meta.groupId).toBe(groupId);
      expect(request.message.meta.groupId).toMatch(/^tjr_\d{10,16}_[a-z0-9]{1,8}$/);
    }
  });

  it('LINE 推播失敗不影響主結果', async () => {
    callFnMock.mockImplementation((async (name: string, request: unknown) => {
      if (name === 'enqueuePrivilegedLineNotification') {
        throw new Error('line push down');
      }
      return defaultCallFnImpl(name, request);
    }) as never);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(
      requestTeamJoin({ team: baseTeam, applicant: baseApplicant }),
    ).resolves.toBeTruthy();
    expect(warnSpy).toHaveBeenCalled();
  });

  it('無幹部 → 拋錯', async () => {
    await expect(
      requestTeamJoin({
        team: { id: 'team_empty', name: 'Empty' },
        applicant: baseApplicant,
      }),
    ).rejects.toThrow(/no staff/);
  });

  it('全部 deliverToInbox 失敗 → 拋錯', async () => {
    callFnMock.mockImplementation((async (name: string) => {
      if (name === 'deliverToInbox') throw new Error('delivery down');
      return { success: true };
    }) as never);
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(
      requestTeamJoin({ team: baseTeam, applicant: baseApplicant }),
    ).rejects.toThrow(/all staff deliveries failed/);
  });
});

/* ── approveTeamJoin ─────────────────────────── */

/* ── rejectTeamJoin ──────────────────────────── */

/* ── leaveTeam ───────────────────────────────── */

describe('leaveTeam', () => {
  const team: TeamDoc = {
    id: 'team_main',
    name: 'Main Team',
    captainUid: 'cap_uid',
    leaderUids: ['leader_uid'],
    coachUids: ['coach_uid'],
  };

  it('單隊使用者 → 寫清空形狀並回 stillStaff=false', async () => {
    getDocMock.mockResolvedValue({
      exists: () => true,
      data: () => ({
        teamIds: ['team_main'],
        teamNames: ['Main Team'],
        teamId: 'team_main',
        teamName: 'Main Team',
      }),
    } as never);

    const self: TeamMember = { uid: 'regular_uid', displayName: '一般' };
    const result = await leaveTeam({ team, self });

    expect(result.stillStaff).toBe(false);

    const write = updateDocMock.mock.calls.find((c) => {
      const ref = (c[0] as { __ref?: string } | undefined)?.__ref ?? '';
      return ref === 'users/regular_uid';
    });
    expect(write).toBeTruthy();
    const payload = write![1] as unknown as Record<string, unknown>;
    expect(payload['teamId']).toBeNull();
    expect(payload['teamName']).toBeNull();
    expect(payload['teamIds']).toEqual([]);
    expect(payload['teamNames']).toEqual([]);
    expect(payload['updatedAt']).toEqual({ __serverTimestamp: true });

    const autoPromote = callFnMock.mock.calls.find(
      (c) => c[0] === 'autoPromoteTeamRole',
    );
    expect(autoPromote).toBeTruthy();
    expect(autoPromote![1]).toMatchObject({ targetUid: 'regular_uid', teamId: 'team_main' });
  });

  it('coach 退出 → stillStaff=true（B 不寫 team.coachUids）', async () => {
    getDocMock.mockResolvedValue({
      exists: () => true,
      data: () => ({
        teamIds: ['team_main', 'team_other'],
        teamNames: ['Main Team', 'Other Team'],
        teamId: 'team_main',
        teamName: 'Main Team',
      }),
    } as never);

    const self: TeamMember = { uid: 'coach_uid', displayName: '教練' };
    const result = await leaveTeam({ team, self });

    expect(result.stillStaff).toBe(true);
    // 沒有 teams/{id} 寫入
    const teamWrite = updateDocMock.mock.calls.find((c) => {
      const ref = (c[0] as { __ref?: string } | undefined)?.__ref ?? '';
      return ref.startsWith('teams/');
    });
    expect(teamWrite).toBeUndefined();
  });

  it('users 主寫入失敗往外拋', async () => {
    getDocMock.mockResolvedValue({
      exists: () => true,
      data: () => ({
        teamIds: ['team_main'],
        teamNames: ['Main Team'],
        teamId: 'team_main',
        teamName: 'Main Team',
      }),
    } as never);
    updateDocMock.mockImplementation((async () => {
      throw new Error('permission-denied');
    }) as never);

    await expect(
      leaveTeam({ team, self: { uid: 'regular_uid' } }),
    ).rejects.toThrow(/permission-denied/);
  });

  it('autoPromoteTeamRole 失敗只 warn，主結果成功', async () => {
    getDocMock.mockResolvedValue({
      exists: () => true,
      data: () => ({
        teamIds: ['team_main'],
        teamNames: ['Main Team'],
        teamId: 'team_main',
        teamName: 'Main Team',
      }),
    } as never);
    callFnMock.mockImplementation((async (name: string) => {
      if (name === 'autoPromoteTeamRole') throw new Error('role service down');
      return { success: true };
    }) as never);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const result = await leaveTeam({ team, self: { uid: 'regular_uid' } });
    expect(result.stillStaff).toBe(false);
    expect(warnSpy).toHaveBeenCalled();
  });
});

/* ── K3：recountTeamMembers 接線 ─────────────── */

describe('recountTeamMembers（K3）', () => {
  const team: TeamDoc = {
    id: 'team_main',
    name: 'Main Team',
    captainUid: 'cap_uid',
    leaderUids: [],
    coachUids: [],
  };
  const liveSingleTeam = {
    exists: () => true,
    data: () => ({
      teamIds: ['team_main'],
      teamNames: ['Main Team'],
      teamId: 'team_main',
      teamName: 'Main Team',
    }),
  };

  it('退出後呼叫 recountTeamMembers；失敗只 warn、主結果成功', async () => {
    getDocMock.mockResolvedValue(liveSingleTeam as never);
    callFnMock.mockImplementation((async (name: string) => {
      if (name === 'recountTeamMembers') throw new Error('recount down');
      return { success: true };
    }) as never);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const result = await leaveTeam({ team, self: { uid: 'regular_uid' } });

    expect(result.stillStaff).toBe(false);
    const recount = callFnMock.mock.calls.filter((c) => c[0] === 'recountTeamMembers');
    expect(recount).toHaveLength(1);
    expect(recount[0]![1]).toEqual({ teamId: 'team_main' });
    expect(warnSpy).toHaveBeenCalled();
  });
});

describe('入隊通知的 source 與關聯鍵', () => {
  const team: TeamDoc = {
    id: 'team_main',
    name: 'Main Team',
    captainUid: 'cap_uid',
    leaderUids: ['leader_uid'],
    coachUids: ['coach_uid'],
  };
  const keys = { teamId: 'team_main', applicantUid: 'applicant_uid' };

  function callsNamed(name: string): Record<string, unknown>[] {
    return callFnMock.mock.calls
      .filter((c) => c[0] === name)
      .map((c) => c[1] as Record<string, unknown>);
  }

  it('requestTeamJoin：站內信與 LINE 帶 team_join_request、teamId、applicantUid，稽核不帶這些鍵', async () => {
    await requestTeamJoin({
      team,
      applicant: { uid: 'applicant_uid', displayName: '申請者' },
    });

    const inbox = callsNamed('deliverToInbox');
    expect(inbox).toHaveLength(3);
    for (const req of inbox) {
      expect(Object.keys(req).sort()).toEqual([
        'applicantUid', 'message', 'targetRoles', 'targetTeamId', 'targetType', 'targetUid', 'teamId',
      ]);
      expect(req['teamId']).toBe('team_main');
      expect(req['applicantUid']).toBe('applicant_uid');
      const message = req['message'] as Record<string, unknown>;
      expect(message['source']).toBe('team_join_request');
      expect(message['actionType']).toBe('team_join_request');
      expect(message).not.toHaveProperty('applicantUid');
      expect(message).not.toHaveProperty('assignmentRole');
    }

    const line = callsNamed('enqueuePrivilegedLineNotification');
    expect(line.map((req) => req['uid']).sort()).toEqual(['cap_uid', 'coach_uid', 'leader_uid']);
    for (const req of line) {
      const { dedupeKey, ...rest } = req;
      expect(typeof dedupeKey).toBe('string');
      expect(dedupeKey).not.toBe('');
      expect(rest).toEqual({
        uid: req['uid'],
        title: '俱樂部加入申請',
        body: '申請者 申請加入「Main Team」俱樂部，請審核此申請。',
        category: 'system',
        source: 'team_join_request',
        ...keys,
      });
    }

    expect(callsNamed('writeAuditLog')).toEqual([{
      action: 'team_join_request',
      targetType: 'team',
      targetId: 'team_main',
      targetLabel: 'Main Team',
      result: 'success',
      source: 'web',
      meta: { teamId: 'team_main' },
    }]);
  });

  it('沒有 team.id 或 applicant uid 時不呼叫 Callable，也不送空字串', async () => {
    await expect(requestTeamJoin({
      team: { ...team, id: '   ' },
      applicant: { uid: 'applicant_uid', displayName: '申請者' },
    })).rejects.toThrow(/team.id/);
    await expect(requestTeamJoin({
      team,
      applicant: { uid: '   ', displayName: '申請者' },
    })).rejects.toThrow(/applicant.uid/);
    expect(callFnMock).not.toHaveBeenCalled();
  });

});
