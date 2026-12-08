// 顧問 §3.1438②：入隊申請重試沿用同一輪 groupId（sessionStorage，key 綁 uid＋teamId，24 小時內有效）。
// 伺服器對已投遞過的幹部回 delivered: 0、同一封信回 already-exists，前端都當成功。
// 修正前應失敗的理由：修正前每次呼叫 requestTeamJoin 都產生新的 groupId，部分投遞或回應遺失後重試，
// 伺服器會把它當成新一輪而回 JOIN_REQUEST_PENDING 擋 24 小時。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { callFnMock } = vi.hoisted(() => ({ callFnMock: vi.fn() }));
vi.mock('@/data/callables', () => ({ callFn: callFnMock }));
vi.mock('@/data/firebase', () => ({ getFirebase: vi.fn(async () => ({ db: {} })) }));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn((_db: unknown, c: string, id: string) => ({ c, id })),
  getDoc: vi.fn(async () => ({ exists: () => true, data: () => ({ teamIds: ['team_join_1'], teamNames: ['測試隊'] }) })),
  updateDoc: vi.fn(async () => undefined),
  serverTimestamp: vi.fn(() => ({ __ts: true })),
}));

import { _resetRecentInboxDeliveryForTest } from '@/data/inbox-delivery';
import {
  JoinRequestBlockedError,
  leaveTeam,
  requestTeamJoin,
  resolveJoinGroupId,
  reviewTeamJoinRequest,
} from '@/features/clubs/data/membership';
import type { TeamDoc } from '@/features/clubs/data/types';

const TEAM_ID = 'team_join_1';
const UID = 'Uapplicant';
const KEY = `club-join-group:${UID}:${TEAM_ID}`;
const DAY = 24 * 60 * 60 * 1000;
const team = { id: TEAM_ID, name: '測試隊', captainUid: 'Ucap', leaderUids: ['Ulead'] } as TeamDoc;
const applicant = { uid: UID, displayName: '候選人' };

/** 伺服器替身：照 team-join-request-delivery.js 的同一輪冪等與 24 小時擋下規則。 */
function fakeServer() {
  const state = { groupId: '' as string, deliveredTo: new Set<string>(), messageIds: new Set<string>() };
  const failures: Array<{ staff: string; mode: 'error' | 'lost' }> = [];
  const groupIdsSeen: string[] = [];
  callFnMock.mockImplementation(async (name: string, req: { message?: Record<string, unknown>; targetUid?: string }) => {
    if (name !== 'deliverToInbox') return { success: true };
    const staff = String(req.targetUid);
    const msg = req.message!;
    const groupId = String((msg['meta'] as { groupId: string }).groupId);
    groupIdsSeen.push(groupId);
    const failIdx = failures.findIndex((f) => f.staff === staff);
    const fail = failIdx >= 0 ? failures.splice(failIdx, 1)[0] : undefined;
    if (fail?.mode === 'error') throw Object.assign(new Error('unavailable'), { code: 'functions/unavailable' });
    if (state.messageIds.has(String(msg['id']))) {
      throw Object.assign(new Error('MESSAGE_ID_ALREADY_EXISTS'), { code: 'functions/already-exists' });
    }
    let delivered = 1;
    if (state.groupId && state.groupId !== groupId) {
      throw Object.assign(new Error('JOIN_REQUEST_PENDING'), { code: 'functions/failed-precondition', details: { retryAfterHours: 23 } });
    }
    state.groupId = groupId;
    if (state.deliveredTo.has(staff)) delivered = 0;
    else {
      state.deliveredTo.add(staff);
      state.messageIds.add(String(msg['id']));
    }
    // 'lost'：伺服器已寫入，但回應在網路上遺失。
    if (fail?.mode === 'lost') throw Object.assign(new Error('network'), { code: 'functions/deadline-exceeded' });
    return { success: true, delivered };
  });
  return { state, failures, groupIdsSeen };
}

beforeEach(() => {
  callFnMock.mockReset();
  window.sessionStorage.clear();
  _resetRecentInboxDeliveryForTest();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('requestTeamJoin：重試沿用同一輪 groupId', () => {
  it('① 第一輪只投遞到部分幹部，重試沿用同一個 groupId，補送到漏掉的幹部', async () => {
    const server = fakeServer();
    server.failures.push({ staff: 'Ulead', mode: 'error' });
    const first = await requestTeamJoin({ team, applicant });
    expect(server.state.deliveredTo).toEqual(new Set(['Ucap']));

    _resetRecentInboxDeliveryForTest();
    const second = await requestTeamJoin({ team, applicant });
    expect(second).toEqual(first);
    expect(new Set(server.groupIdsSeen)).toEqual(new Set([first!.groupId]));
    expect(server.state.deliveredTo).toEqual(new Set(['Ucap', 'Ulead']));
  });

  it('② 其實送到了但回應遺失：重試沿用同一個 groupId，伺服器回 delivered: 0 時顯示成功（不被擋 24 小時）', async () => {
    const server = fakeServer();
    server.failures.push({ staff: 'Ucap', mode: 'lost' }, { staff: 'Ulead', mode: 'lost' });
    await expect(requestTeamJoin({ team, applicant })).rejects.toThrow('all staff deliveries failed');
    expect(server.state.deliveredTo).toEqual(new Set(['Ucap', 'Ulead']));

    _resetRecentInboxDeliveryForTest();
    const retry = await requestTeamJoin({ team, applicant });
    expect(retry?.groupId).toBe(server.state.groupId);
    expect(new Set(server.groupIdsSeen).size).toBe(1);
    const deliverIdx = callFnMock.mock.calls.map((c, i) => (c[0] === 'deliverToInbox' ? i : -1)).filter((i) => i >= 0).slice(-2);
    const deliverResults = await Promise.all(deliverIdx.map((i) => callFnMock.mock.results[i]!.value as Promise<{ delivered?: number }>));
    expect(deliverResults.map((r) => r.delivered)).toEqual([0, 0]);
  });

  it('同一封信 message id 已存在（already-exists）也當成功', async () => {
    callFnMock.mockImplementation(async (name: string) => {
      if (name === 'deliverToInbox') throw Object.assign(new Error('MESSAGE_ID_ALREADY_EXISTS'), { code: 'functions/already-exists' });
      return { success: true };
    });
    await expect(requestTeamJoin({ team, applicant })).resolves.toEqual({ groupId: expect.stringMatching(/^tjr_/) });
  });

  it('伺服器回 JOIN_REQUEST_PENDING／COOLDOWN 時照舊顯示剩餘小時', async () => {
    callFnMock.mockImplementation(async (name: string) => {
      if (name === 'deliverToInbox') {
        throw Object.assign(new Error('JOIN_REQUEST_COOLDOWN'), { code: 'functions/failed-precondition', details: { retryAfterHours: 7 } });
      }
      return { success: true };
    });
    const err = await requestTeamJoin({ team, applicant }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(JoinRequestBlockedError);
    expect((err as JoinRequestBlockedError).retryAfterHours).toBe(7);
  });

  it('③ 超過 24 小時才產生新的 groupId', () => {
    const t0 = Date.UTC(2026, 11, 8, 2);
    const first = resolveJoinGroupId(UID, TEAM_ID, t0);
    expect(resolveJoinGroupId(UID, TEAM_ID, t0 + DAY - 1)).toBe(first);
    const later = resolveJoinGroupId(UID, TEAM_ID, t0 + DAY);
    expect(later).not.toBe(first);
    expect(JSON.parse(window.sessionStorage.getItem(KEY)!)).toEqual({ groupId: later, createdAt: t0 + DAY });
    // 不同俱樂部、不同人各自一輪。
    expect(resolveJoinGroupId(UID, 'team_other', t0 + DAY)).not.toBe(later);
    expect(resolveJoinGroupId('Uother', TEAM_ID, t0 + DAY)).not.toBe(later);
  });

  it.each([
    ['不是 JSON', '{oops'],
    ['groupId 格式不對', JSON.stringify({ groupId: 'evil/../x', createdAt: Date.now() })],
    ['createdAt 不是數字', JSON.stringify({ groupId: 'tjr_1765160000000_ab12', createdAt: 'x' })],
    ['createdAt 在未來', JSON.stringify({ groupId: 'tjr_1765160000000_ab12', createdAt: Date.now() + DAY })],
    ['null', 'null'],
  ])('④ sessionStorage 壞資料（%s）：安全退回產生新 groupId 並覆寫', (_label, raw) => {
    window.sessionStorage.setItem(KEY, raw);
    const groupId = resolveJoinGroupId(UID, TEAM_ID);
    expect(groupId).toMatch(/^tjr_\d{10,16}_[a-z0-9]{1,8}$/);
    expect(groupId).not.toBe('tjr_1765160000000_ab12');
    expect(JSON.parse(window.sessionStorage.getItem(KEY)!).groupId).toBe(groupId);
  });

  it('④ sessionStorage 不可用（讀寫都丟錯）：照樣產生 groupId，不拋錯', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    expect(resolveJoinGroupId(UID, TEAM_ID)).toMatch(/^tjr_/);
  });

  it('退修 r2：退出俱樂部成功後清掉暫存的 groupId，再申請用新的一輪', async () => {
    const before = resolveJoinGroupId(UID, TEAM_ID);
    callFnMock.mockResolvedValue({ success: true });
    await leaveTeam({ team, self: { uid: UID, displayName: '候選人' } });
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
    expect(resolveJoinGroupId(UID, TEAM_ID)).not.toBe(before);
  });

  it.each(['approved', 'rejected'])('退修 r2：審核回 %s（含已由別人審過）時清掉申請人這隊的 groupId', async (status) => {
    resolveJoinGroupId(UID, TEAM_ID);
    callFnMock.mockImplementation(async (name: string) =>
      name === 'reviewTeamJoin' ? { ok: true, actionStatus: status, alreadyReviewed: true, membershipAdded: false } : { success: true });
    await reviewTeamJoinRequest({ teamId: TEAM_ID, groupId: 'tjr_1765160000000_ab12', applicantUid: UID, teamName: '測試隊' }, 'approve');
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
  });

  it('退修 r2：審核失敗不清（這一輪還沒結案）', async () => {
    resolveJoinGroupId(UID, TEAM_ID);
    callFnMock.mockRejectedValue(Object.assign(new Error('x'), { code: 'functions/unavailable' }));
    await expect(reviewTeamJoinRequest({ teamId: TEAM_ID, groupId: 'tjr_1765160000000_ab12', applicantUid: UID }, 'approve')).rejects.toThrow();
    expect(window.sessionStorage.getItem(KEY)).not.toBeNull();
  });

  it('退修 r2：申請被回冷卻中（上一輪被拒）時清掉 groupId；審核中則保留', async () => {
    for (const [code, kept] of [['JOIN_REQUEST_COOLDOWN', false], ['JOIN_REQUEST_PENDING', true]] as const) {
      window.sessionStorage.clear();
      _resetRecentInboxDeliveryForTest();
      callFnMock.mockImplementation(async (name: string) => {
        if (name === 'deliverToInbox') throw Object.assign(new Error(code), { code: 'functions/failed-precondition', details: { retryAfterHours: 3 } });
        return { success: true };
      });
      await expect(requestTeamJoin({ team, applicant })).rejects.toBeInstanceOf(JoinRequestBlockedError);
      expect(window.sessionStorage.getItem(KEY) !== null).toBe(kept);
    }
  });

  it('退修 r2：伺服器錯誤原因碼保留在 UserFacingError.reason（清單據此改成帳號已不存在）', async () => {
    callFnMock.mockRejectedValue(Object.assign(new Error('APPLICANT_NOT_FOUND'), { code: 'functions/not-found' }));
    const err = await reviewTeamJoinRequest({ teamId: TEAM_ID, groupId: 'tjr_1765160000000_ab12', applicantUid: UID }, 'approve').catch((e: unknown) => e);
    expect((err as { reason?: string }).reason).toBe('APPLICANT_NOT_FOUND');
  });
});
