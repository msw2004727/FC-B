// 俱樂部詳情頁入隊審核狀態（club-unify §10.3／§10.5）：紅點數字的合併去重、做完一筆立刻少 1、同意後重讀成員。
// 修正前應失敗的理由：修正前沒有成員頁審核；紅點與清單都不存在。
import { act, cleanup, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const storeState = vi.hoisted(() => ({ value: { uid: 'Ucap', messages: [] as unknown[], messagesStatus: 'ready', threads: [], threadsStatus: 'ready' } }));
vi.mock('@/features/inbox/data/inbox-store', () => ({ useInboxStore: () => storeState.value }));
vi.mock('../data/join-requests', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/join-requests')>()),
  countPendingJoinRequests: vi.fn(),
  loadCentralJoinRequests: vi.fn(),
  loadApplicantProfiles: vi.fn(),
}));
vi.mock('../data/membership', () => ({ reviewTeamJoinRequest: vi.fn() }));

import type { ViewerView } from '@/features/profile/data/viewer';
import { countPendingJoinRequests, loadApplicantProfiles, loadCentralJoinRequests } from '../data/join-requests';
import { reviewTeamJoinRequest } from '../data/membership';
import type { TeamDoc } from '../data/types';
import { useJoinReview, type JoinReviewController } from './use-join-review';

const team = { id: 'club', _docId: 'club', name: '測試隊', captainUid: 'Ucap' } as TeamDoc;
const captain = { uid: 'Ucap', teamIds: new Set(['club']), role: 'user', hasPermission: () => false } as unknown as ViewerView;
const member = { uid: 'Um', teamIds: new Set(['club']), role: 'user', hasPermission: () => false } as unknown as ViewerView;

function copyMsg(id: string, uid: string, groupId: string, ms: number) {
  return { id, actionType: 'team_join_request', actionStatus: 'pending', createdAt: ms, meta: { teamId: 'club', applicantUid: uid, groupId, applicantName: `名${uid}` } };
}
function centralRow(uid: string, groupId: string, ms: number) {
  return { applicantUid: uid, groupId, teamId: 'club', requestedAtMs: ms, source: 'central', fallbackName: '', coveredGroupIds: [groupId] };
}

let ctl: JoinReviewController;
function Probe(props: { viewer: ViewerView; deepLink?: boolean; roleReady?: boolean; onChanged?: () => void }) {
  ctl = useJoinReview({ team, viewer: props.viewer, enabled: true, deepLink: props.deepLink ?? false, roleReady: props.roleReady ?? true, onMembershipChanged: props.onChanged ?? (() => undefined) });
  return <div data-count={ctl.count} />;
}
const countNow = (): string | null => document.querySelector('[data-count]')?.getAttribute('data-count') ?? null;

beforeEach(() => {
  vi.clearAllMocks();
  storeState.value = { ...storeState.value, uid: 'Ucap', messages: [] };
  vi.mocked(countPendingJoinRequests).mockResolvedValue(0);
  vi.mocked(loadCentralJoinRequests).mockResolvedValue({ rows: [], cursor: null });
  vi.mocked(loadApplicantProfiles).mockResolvedValue(new Map());
});
afterEach(() => cleanup());

describe('useJoinReview', () => {
  it('收件匣沒有副本：只用 count，不讀清單', async () => {
    vi.mocked(countPendingJoinRequests).mockResolvedValue(2);
    render(<Probe viewer={captain} />);
    await waitFor(() => expect(countNow()).toBe('2'));
    expect(loadCentralJoinRequests).not.toHaveBeenCalled();
  });

  it('有副本：讀集中文件合併，groupId 相同的同一筆申請不重複算；沒有集中文件的舊申請照算', async () => {
    vi.mocked(countPendingJoinRequests).mockResolvedValue(2);
    vi.mocked(loadCentralJoinRequests).mockResolvedValue({ rows: [centralRow('Ua', 'tjr_a', 10), centralRow('Ub', 'tjr_b', 20)], cursor: null } as never);
    storeState.value = { ...storeState.value, messages: [copyMsg('m1', 'Ua', 'tjr_a', 10), copyMsg('m2', 'Uc', 'tjr_c', 5)] };
    render(<Probe viewer={captain} />);
    await waitFor(() => expect(countNow()).toBe('3'));
    expect(loadCentralJoinRequests).toHaveBeenCalledTimes(1);
  });

  it('做完一筆立刻少 1（含已被別人處理）；同意加入時通知頁面重讀成員', async () => {
    const onChanged = vi.fn();
    vi.mocked(countPendingJoinRequests).mockResolvedValue(2);
    vi.mocked(loadCentralJoinRequests).mockResolvedValue({ rows: [centralRow('Ua', 'tjr_a', 10), centralRow('Ub', 'tjr_b', 20)], cursor: null } as never);
    render(<Probe viewer={captain} onChanged={onChanged} />);
    await waitFor(() => expect(countNow()).toBe('2'));
    act(() => ctl.openSheet());
    await waitFor(() => expect(ctl.sheet?.status).toBe('ready'));
    expect(ctl.sheet?.items.map((i) => i.applicantUid)).toEqual(['Ua', 'Ub']);

    vi.mocked(reviewTeamJoinRequest).mockResolvedValueOnce({ ok: true, actionStatus: 'approved', alreadyReviewed: false, membershipAdded: true } as never);
    let outcome: unknown;
    await act(async () => { outcome = await ctl.review('Ua', 'approve'); });
    expect(outcome).toEqual({ kind: 'done' });
    expect(reviewTeamJoinRequest).toHaveBeenCalledWith({ teamId: 'club', groupId: 'tjr_a', applicantUid: 'Ua', teamName: '測試隊' }, 'approve');
    expect(countNow()).toBe('1');
    expect(onChanged).toHaveBeenCalledTimes(1);

    vi.mocked(reviewTeamJoinRequest).mockResolvedValueOnce({ ok: true, actionStatus: 'rejected', alreadyReviewed: true, reviewerName: '黃經理' } as never);
    await act(async () => { outcome = await ctl.review('Ub', 'approve'); });
    expect(outcome).toEqual({ kind: 'alreadyReviewed', decision: 'reject', reviewerName: '黃經理' });
    expect(countNow()).toBe('0');
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('失敗不扣數字', async () => {
    vi.mocked(countPendingJoinRequests).mockResolvedValue(1);
    vi.mocked(loadCentralJoinRequests).mockResolvedValue({ rows: [centralRow('Ua', 'tjr_a', 10)], cursor: null } as never);
    render(<Probe viewer={captain} />);
    act(() => ctl.openSheet());
    await waitFor(() => expect(ctl.sheet?.status).toBe('ready'));
    vi.mocked(reviewTeamJoinRequest).mockRejectedValueOnce(new Error('boom'));
    await act(async () => { await expect(ctl.review('Ua', 'reject')).rejects.toThrow('boom'); });
    expect(countNow()).toBe('1');
  });

  it('退修 r2：清單第一次讀取失敗、按重試第二次成功，不會一直轉圈', async () => {
    vi.mocked(countPendingJoinRequests).mockResolvedValue(1);
    vi.mocked(loadCentralJoinRequests)
      .mockRejectedValueOnce(new Error('net'))
      .mockResolvedValueOnce({ rows: [centralRow('Ua', 'tjr_a', 10)], cursor: null } as never);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    render(<Probe viewer={captain} />);
    act(() => ctl.openSheet());
    await waitFor(() => expect(ctl.sheet?.status).toBe('error'));
    act(() => ctl.retry());
    await waitFor(() => expect(ctl.sheet?.status).toBe('ready'));
    expect(ctl.sheet?.items.map((i) => i.applicantUid)).toEqual(['Ua']);
    expect(loadCentralJoinRequests).toHaveBeenCalledTimes(2);
  });

  it('退修 r2：清單比待審數先回來時，「還有 N 筆」等待審數到了再算', async () => {
    let resolveCount: (n: number) => void = () => undefined;
    vi.mocked(countPendingJoinRequests).mockImplementation(() => new Promise<number>((r) => { resolveCount = r; }));
    const rows = Array.from({ length: 50 }, (_, i) => centralRow(`U${i}`, `tjr_${i}`, i));
    vi.mocked(loadCentralJoinRequests).mockResolvedValue({ rows, cursor: { id: 'last' } } as never);
    render(<Probe viewer={captain} />);
    act(() => ctl.openSheet());
    await waitFor(() => expect(ctl.sheet?.status).toBe('ready'));
    expect(ctl.sheet?.remaining).toBe(0);
    await act(async () => { resolveCount(57); });
    await waitFor(() => expect(ctl.sheet?.remaining).toBe(7));
  });

  it('非幹部：不讀任何資料；深連結進來只給提示', async () => {
    render(<Probe viewer={member} deepLink />);
    await waitFor(() => expect(ctl.denied).toBe(true));
    expect(ctl.canReview).toBe(false);
    expect(countNow()).toBe('0');
    expect(countPendingJoinRequests).not.toHaveBeenCalled();
    expect(loadCentralJoinRequests).not.toHaveBeenCalled();
  });

  it('admin 角色晚到：角色讀完前不提示，讀完是 admin 就直接開清單（站長裁定 r1）', async () => {
    const admin = { ...member, role: 'admin' } as unknown as ViewerView;
    const view = render(<Probe viewer={member} deepLink roleReady={false} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(ctl.denied).toBe(false);
    expect(ctl.sheet).toBeNull();
    view.rerender(<Probe viewer={admin} deepLink roleReady />);
    await waitFor(() => expect(ctl.sheet).not.toBeNull());
    expect(ctl.denied).toBe(false);
  });

  it('提示之後權限才補到（個別授權）：收掉提示改開清單', async () => {
    const granted = { ...member, hasPermission: (code: string) => code === 'team.manage_all' } as unknown as ViewerView;
    const view = render(<Probe viewer={member} deepLink />);
    await waitFor(() => expect(ctl.denied).toBe(true));
    view.rerender(<Probe viewer={granted} deepLink />);
    await waitFor(() => expect(ctl.sheet).not.toBeNull());
    expect(ctl.denied).toBe(false);
  });
});
