import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/data/callables', () => ({ callFn: vi.fn(), CallableError: class extends Error {} }));
vi.mock('@/data/firebase', () => ({ getFirebase: vi.fn() }));
vi.mock('firebase/firestore', () => ({ getDoc: vi.fn(), getDocs: vi.fn(), setDoc: vi.fn(), updateDoc: vi.fn() }));
vi.mock('./terminal', async () => {
  const actual = await vi.importActual<typeof import('./terminal')>('./terminal');
  return { ...actual, eventStartMs: vi.fn() };
});

import { callFn } from '@/data/callables';
import { eventStartMs } from './terminal';
import type { AdjustTeamReservationRequest } from '@/data/contract/callables';
import {
  canReleaseOtherTeamReservation,
  createTeamReservationController,
  getHostReleasableTeams,
  HOST_RELEASE_ONLY_MSG,
  type TeamReservationEvent,
  type TeamReservationSnapshot,
  type TeamReservationViewer,
} from './team-reservation';

const now = Date.parse('2026-11-04T00:00:00Z');
const viewer: TeamReservationViewer = { uid: 'u1', teamIds: new Set(['t1', 't2']), staffTeams: [] };
const event: TeamReservationEvent = {
  id: 'event-public', _docId: 'event-document', status: 'open', current: 28, max: 30,
  teamReservationSummaries: [
    { teamId: 't1', teamName: '一隊', reservedSlots: 8, usedSlots: 3, remainingSlots: 999 },
    { teamId: 't2', teamName: '二隊', reservedSlots: 2, usedSlots: 2 },
  ],
};
const base: TeamReservationSnapshot = { event, viewer, generation: 1, canManageEvent: true };
const occupancy = {
  current: 27, realCurrent: 20, waitlist: 1, status: 'open',
  participants: ['測試'], waitlistNames: ['候補'], participantsWithUid: [{ uid: 'test', name: '測試' }],
  waitlistWithUid: [{ uid: 'wait', name: '候補' }],
  teamReservationSummaries: [{ teamId: 't1', reservedSlots: 3, usedSlots: 3, remainingSlots: 0, occupiedSlots: 3 }],
};
const promoted = [{
  id: 'reg-promoted', docId: 'reg-promoted-document', userId: 'test', userName: '測試', teamSeatSource: 'reserved',
}];

function fixture() {
  let snapshot: TeamReservationSnapshot | null = base;
  const controller = createTeamReservationController(() => snapshot, {
    now: () => now,
    randomSuffix: () => 'abc',
  });
  return { controller, setSnapshot: (next: TeamReservationSnapshot | null) => { snapshot = next; } };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(eventStartMs).mockReturnValue(0);
  vi.mocked(callFn).mockReset();
  vi.mocked(callFn).mockResolvedValue({ success: true, event: occupancy, promoted });
});

describe('getHostReleasableTeams', () => {
  it('正常只回 remainingSlots > 0 的隊伍', () => {
    expect(getHostReleasableTeams(base, now)).toEqual([
      { teamId: 't1', teamName: '一隊', reservedSlots: 8, usedSlots: 3, remainingSlots: 5 },
    ]);
  });

  it('各排除條件回空', () => {
    const cases: TeamReservationSnapshot[] = [
      { ...base, event: { ...event, id: '' } },
      { ...base, viewer: { ...viewer, uid: null } },
      { ...base, loading: true },
      { ...base, courseRejected: true },
      { ...base, event: { ...event, courseLinked: true, courseLinkSource: 'eduCourseLesson' } },
      { ...base, canManageEvent: false },
      { ...base, event: { ...event, status: 'ended' } },
      { ...base, event: { ...event, status: 'cancelled' } },
    ];
    for (const snapshot of cases) expect(getHostReleasableTeams(snapshot, now)).toEqual([]);
  });

  it('已開始的活動回空', () => {
    vi.mocked(eventStartMs).mockReturnValue(now);
    expect(getHostReleasableTeams(base, now)).toEqual([]);
  });
});

describe('release', () => {
  it('成功時以 usedSlots 呼叫並回傳釋出訊息', async () => {
    const { controller } = fixture();
    const result = await controller.release('t1');
    expect(result).toMatchObject({ status: 'success', message: '已釋出 5 個團隊名額' });
    const payload = vi.mocked(callFn).mock.calls[0]![1] as AdjustTeamReservationRequest;
    expect(payload.reservedSlots).toBe(3);
    expect(payload.requestId?.startsWith('team_rel_')).toBe(true);
  });

  it('不在可釋出名單回 error', async () => {
    const { controller } = fixture();
    const result = await controller.release('t2');
    expect(result).toEqual({ status: 'error', message: '團隊名額調整失敗，請稍後重試' });
    expect(callFn).not.toHaveBeenCalled();
  });

  it('HOST_RELEASE_ONLY 顯示專用訊息', async () => {
    vi.mocked(callFn).mockRejectedValue({ code: 'permission-denied', message: 'HOST_RELEASE_ONLY' });
    const { controller } = fixture();
    const result = await controller.release('t1');
    expect(result).toEqual({ status: 'error', message: HOST_RELEASE_ONLY_MSG });
  });
});

describe('canReleaseOtherTeamReservation（與後端一致：管理員、主辦、委託人）', () => {
  const ev = { id: 'e1', creatorUid: 'u_host', ownerUid: 'u_owner', captainUid: 'u_cap', delegateUids: ['u_dele'] } as TeamReservationEvent;
  it.each(['u_host', 'u_owner', 'u_cap', 'u_dele'])('%s 可以', (uid) => {
    expect(canReleaseOtherTeamReservation(ev, { uid, role: 'user' })).toBe(true);
  });
  it.each(['admin', 'super_admin'])('%s 角色可以', (role) => {
    expect(canReleaseOtherTeamReservation(ev, { uid: 'u_x', role })).toBe(true);
  });
  it('教練、一般人、未登入、無活動都不行', () => {
    expect(canReleaseOtherTeamReservation(ev, { uid: 'u_x', role: 'coach' })).toBe(false);
    expect(canReleaseOtherTeamReservation(ev, { uid: 'u_x', role: 'user' })).toBe(false);
    expect(canReleaseOtherTeamReservation(ev, { uid: null, role: 'admin' })).toBe(false);
    expect(canReleaseOtherTeamReservation(null, { uid: 'u_host', role: 'user' })).toBe(false);
  });
});
