// club-unify §10.3／§10.4／§10.14：審核權限與伺服器一致、集中文件 ∪ 收件匣副本以 groupId 去重、缺複合索引時退回。
// 修正前應失敗的理由：修正前沒有集中文件讀取與合併；審核權限只在收件匣以舊規則判斷（不認 creatorUid／ownerUid、不去空白）。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fs = vi.hoisted(() => ({
  collection: vi.fn((...path: unknown[]) => ({ path: path.slice(1).join('/') })),
  doc: vi.fn((_db: unknown, ...path: string[]) => ({ path: path.join('/') })),
  query: vi.fn((col: unknown, ...constraints: unknown[]) => ({ col, constraints })),
  where: vi.fn((field: string, op: string, value: unknown) => ({ type: 'where', field, op, value })),
  orderBy: vi.fn((field: string, dir: string) => ({ type: 'orderBy', field, dir })),
  limit: vi.fn((n: number) => ({ type: 'limit', n })),
  startAfter: vi.fn((snap: unknown) => ({ type: 'startAfter', snap })),
  getDocs: vi.fn(),
  getDoc: vi.fn(),
  getCountFromServer: vi.fn(),
}));
vi.mock('firebase/firestore', () => fs);
vi.mock('@/data/firebase', () => ({ getFirebase: vi.fn(async () => ({ db: {} })) }));

import {
  canReviewJoinRequests,
  countPendingJoinRequests,
  isApplicantAlreadyMember,
  loadApplicantProfiles,
  loadCentralJoinRequests,
  mergeJoinRequests,
  pickInboxJoinCopies,
  toReviewOutcome,
  type PendingJoinRequest,
} from './join-requests';
import type { TeamDoc } from './types';

const team = { id: 'club', _docId: 'docClub', captainUid: 'Ucap', creatorUid: 'Ucre', ownerUid: 'Uown', leaderUid: 'Uold', leaderUids: [' Ulead '], coachUids: ['Ucoach'] } as TeamDoc;
const viewer = (uid: string, extra: { role?: string; perms?: string[] } = {}) => ({
  uid,
  teamIds: new Set<string>(),
  role: extra.role ?? 'user',
  hasPermission: (code: string) => (extra.perms ?? []).includes(code),
});

function snapDoc(id: string, data: Record<string, unknown>) {
  return { id, data: () => data };
}
function central(uid: string, groupId: string, ms: number, previous: string[] = []) {
  return { applicantUid: uid, groupId, teamId: 'club', requestedAtMs: ms, source: 'central' as const, fallbackName: '', coveredGroupIds: [groupId, ...previous] };
}
function copy(uid: string, groupId: string, ms: number): PendingJoinRequest {
  return { applicantUid: uid, groupId, teamId: 'club', requestedAtMs: ms, source: 'inbox', fallbackName: `名${uid}` };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('canReviewJoinRequests（同伺服器 isTeamStaffForData ＋ admin ＋ team.manage_all）', () => {
  it.each(['Ucap', 'Ucre', 'Uown', 'Uold', 'Ulead', 'Ucoach'])('本隊幹部 %s 可審（欄位去空白比對）', (uid) => {
    expect(canReviewJoinRequests(viewer(uid), team)).toBe(true);
  });

  it('admin／super_admin、team.manage_all 可審；一般成員、訪客、缺俱樂部不可', () => {
    expect(canReviewJoinRequests(viewer('Ux', { role: 'admin' }), team)).toBe(true);
    expect(canReviewJoinRequests(viewer('Ux', { role: 'super_admin' }), team)).toBe(true);
    expect(canReviewJoinRequests(viewer('Ux', { perms: ['team.manage_all'] }), team)).toBe(true);
    expect(canReviewJoinRequests(viewer('Ux', { role: 'coach' }), team)).toBe(false);
    expect(canReviewJoinRequests(viewer(''), team)).toBe(false);
    expect(canReviewJoinRequests(viewer('Ucap'), null)).toBe(false);
  });
});

describe('pickInboxJoinCopies', () => {
  it('只取這隊（meta.teamId 等於 id 或文件代號）、待審、欄位齊全的入隊副本；不設天數門檻', () => {
    const old = { id: 'm0', actionType: 'team_join_request', actionStatus: 'pending', createdAt: Date.UTC(2026, 3, 1), meta: { teamId: 'club', applicantUid: 'Ua', groupId: 'tjr_a', applicantName: '甲' } };
    const byDocId = { id: 'm1', actionType: 'team_join_request', actionStatus: 'pending', createdAt: 2, meta: { teamId: 'docClub', applicantUid: 'Ub', groupId: 'tjr_b' } };
    const reviewed = { ...old, id: 'm2', actionStatus: 'approved' };
    const otherTeam = { ...old, id: 'm3', meta: { ...old.meta, teamId: 'other' } };
    const otherType = { ...old, id: 'm4', actionType: 'friend_request' };
    const noGroup = { ...old, id: 'm5', meta: { teamId: 'club', applicantUid: 'Uc' } };
    const picked = pickInboxJoinCopies([old, byDocId, reviewed, otherTeam, otherType, noGroup], team);
    expect(picked.map((c) => [c.applicantUid, c.groupId, c.teamId])).toEqual([['Ua', 'tjr_a', 'club'], ['Ub', 'tjr_b', 'docClub']]);
    expect(picked[0]!.fallbackName).toBe('甲');
    expect(picked[0]!.requestedAtMs).toBe(Date.UTC(2026, 3, 1));
  });
});

describe('mergeJoinRequests（§10.3 以 groupId 去重）', () => {
  it('副本的 groupId 是集中文件本輪或舊輪：略過；沒有集中文件的申請保留；由舊到新', () => {
    const merged = mergeJoinRequests(
      [central('Ua', 'tjr_a2', 30, ['tjr_a1'])],
      [copy('Ua', 'tjr_a2', 30), copy('Ua', 'tjr_a1', 10), copy('Ub', 'tjr_b', 20)],
    );
    expect(merged.map((e) => [e.applicantUid, e.groupId, e.source])).toEqual([['Ub', 'tjr_b', 'inbox'], ['Ua', 'tjr_a2', 'central']]);
  });

  it('同一位申請人只留一列：有集中文件用集中文件；只有副本時取最新一輪', () => {
    const merged = mergeJoinRequests(
      [central('Ua', 'tjr_a3', 50)],
      [copy('Ua', 'tjr_old', 5), copy('Uc', 'tjr_c1', 10), copy('Uc', 'tjr_c2', 40), copy('Uc', 'tjr_c0', 1)],
    );
    expect(merged.map((e) => [e.applicantUid, e.groupId])).toEqual([['Uc', 'tjr_c2'], ['Ua', 'tjr_a3']]);
  });
});

describe('讀取', () => {
  it('待審數用 count 聚合（status == pending），路徑用文件代號', async () => {
    fs.getCountFromServer.mockResolvedValue({ data: () => ({ count: 4 }) });
    await expect(countPendingJoinRequests('docClub')).resolves.toBe(4);
    expect(fs.collection).toHaveBeenCalledWith({}, 'teams', 'docClub', 'joinRequests');
    expect(fs.where).toHaveBeenCalledWith('status', '==', 'pending');
  });

  it('清單：status == pending 依 requestedAt 由舊到新、每頁 50；滿頁才給游標；送審 teamId 用 team.id', async () => {
    const docs = Array.from({ length: 50 }, (_, i) => snapDoc(`U${i}`, { applicantUid: `U${i}`, groupId: `tjr_${i}`, status: 'pending', requestedAt: { toMillis: () => 1000 - i } }));
    fs.getDocs.mockResolvedValue({ docs });
    const page = await loadCentralJoinRequests(team);
    expect(fs.collection).toHaveBeenCalledWith({}, 'teams', 'docClub', 'joinRequests');
    expect(fs.orderBy).toHaveBeenCalledWith('requestedAt', 'asc');
    expect(fs.limit).toHaveBeenCalledWith(50);
    expect(page.cursor).toBe(docs[49]);
    expect(page.rows[0]!.requestedAtMs).toBe(951);
    expect(page.rows.every((r) => r.teamId === 'club')).toBe(true);
  });

  it('缺複合索引（failed-precondition）：退回只用 status 條件，前端依時間排序；其他錯誤照拋', async () => {
    fs.getDocs
      .mockRejectedValueOnce(Object.assign(new Error('index'), { code: 'failed-precondition' }))
      .mockResolvedValueOnce({ docs: [
        snapDoc('Ub', { groupId: 'tjr_b', status: 'pending', requestedAt: { toMillis: () => 20 } }),
        snapDoc('Ua', { groupId: 'tjr_a', status: 'pending', requestedAt: { toMillis: () => 10 } }),
        snapDoc('Uc', { groupId: 'tjr_c', status: 'rejected', requestedAt: { toMillis: () => 5 } }),
      ] });
    const page = await loadCentralJoinRequests(team);
    expect(page.rows.map((r) => r.applicantUid)).toEqual(['Ua', 'Ub']);
    expect(page.cursor).toBeNull();
    const fallbackQuery = fs.query.mock.calls[1]!;
    expect(fallbackQuery.some((c) => (c as { type?: string })?.type === 'orderBy')).toBe(false);

    fs.getDocs.mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'permission-denied' }));
    await expect(loadCentralJoinRequests(team)).rejects.toThrow('denied');
  });

  it('申請人資料：文件不存在標 exists=false；單筆讀取失敗不擋其他人', async () => {
    fs.getDoc.mockImplementation(async (ref: { path: string }) => {
      if (ref.path === 'users/Ugone') return { exists: () => false };
      if (ref.path === 'users/Uerr') throw new Error('net');
      return { exists: () => true, data: () => ({ displayName: '甲', pictureUrl: 'https://x/a.png', teamIds: ['docClub'] }) };
    });
    const map = await loadApplicantProfiles(['Ua', 'Ugone', 'Uerr', 'Ua']);
    expect(fs.getDoc).toHaveBeenCalledTimes(3);
    expect(map.get('Ua')).toEqual({ exists: true, name: '甲', pictureUrl: 'https://x/a.png', teamIds: ['docClub'] });
    expect(map.get('Ugone')?.exists).toBe(false);
    expect(map.has('Uerr')).toBe(false);
    expect(isApplicantAlreadyMember(map.get('Ua'), team)).toBe(true);
    expect(isApplicantAlreadyMember(map.get('Ugone'), team)).toBe(false);
  });
});

describe('toReviewOutcome（reviewTeamJoin 回應對照）', () => {
  it('alreadyReviewed 帶先到者的決定與名字；同意時已是成員；其餘視為完成', () => {
    expect(toReviewOutcome({ alreadyReviewed: true, actionStatus: 'approved', reviewerName: ' 黃經理 ' } as never, 'reject'))
      .toEqual({ kind: 'alreadyReviewed', decision: 'approve', reviewerName: '黃經理' });
    expect(toReviewOutcome({ alreadyReviewed: true, actionStatus: 'rejected' } as never, 'approve'))
      .toEqual({ kind: 'alreadyReviewed', decision: 'reject', reviewerName: '' });
    expect(toReviewOutcome({ alreadyReviewed: false, alreadyMember: true, membershipAdded: false } as never, 'approve')).toEqual({ kind: 'alreadyMember' });
    expect(toReviewOutcome({ alreadyReviewed: false, alreadyMember: false, membershipAdded: true } as never, 'approve')).toEqual({ kind: 'done' });
    expect(toReviewOutcome({ alreadyReviewed: false } as never, 'reject')).toEqual({ kind: 'done' });
  });
});
