// 改完俱樂部運動馬上建賽（顧問 12-24）：檢視者還在重讀、或重讀失敗時，代表俱樂部不能帶舊的運動。
// 用真的 viewer 與真的 rep-clubs，只換掉 Firestore。
import { act, cleanup, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getCurrentUser } from '@/data/auth';
import { getFirebase } from '@/data/firebase';
import { requestViewerRefresh, resetViewerCacheForTest, useViewer } from '@/features/profile/data/viewer';
import { peekViewerTeamScan } from '@/features/profile/data/viewer-team-scan';
import { getDoc, getDocs } from 'firebase/firestore';
import { loadRepClubs, resetRepClubsCacheForTest } from './rep-clubs';

vi.mock('@/data/auth', () => ({ getCurrentUser: vi.fn() }));
vi.mock('@/data/firebase', () => ({ getFirebase: vi.fn() }));
vi.mock('firebase/firestore', () => ({
  collection: vi.fn((...parts: unknown[]) => parts),
  doc: vi.fn((...parts: unknown[]) => parts),
  query: vi.fn((_col: unknown, clause: unknown) => clause),
  where: vi.fn((field: string) => ({ field })),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
}));

let sportTag = 'football';
let users: () => Promise<unknown>;
const userDoc = { exists: () => true, data: () => ({ role: 'user', displayName: '甲', teamIds: [] }) };

function Probe() {
  return <output>{useViewer().displayName ?? ''}</output>;
}

beforeEach(() => {
  sportTag = 'football';
  users = async () => userDoc;
  resetRepClubsCacheForTest();
  vi.mocked(getCurrentUser).mockResolvedValue({ uid: 'u1' } as never);
  vi.mocked(getFirebase).mockResolvedValue({ db: {}, auth: {} } as never);
  vi.mocked(getDoc).mockImplementation((async (ref: unknown[]) => (ref.includes('users') ? users() : { exists: () => false, data: () => undefined })) as never);
  vi.mocked(getDocs).mockImplementation((async (clause: { field?: string }) => {
    const data = { name: '示範隊', captainUid: 'u1', sportTag };
    return { docs: clause.field === 'captainUid' ? [{ id: 'team_a', data: () => data }] : [] };
  }) as never);
});

afterEach(() => {
  cleanup();
  resetViewerCacheForTest();
  vi.restoreAllMocks();
});

async function changeSport(): Promise<void> {
  render(<Probe />);
  await waitFor(() => expect(peekViewerTeamScan('u1')).not.toBeNull());
  expect(await loadRepClubs('u1')).toEqual([{ id: 'team_a', name: '示範隊', sportTag: 'football' }]);
  sportTag = 'basketball';
}

const NEXT = [{ id: 'team_a', name: '示範隊', sportTag: 'basketball' }];

it('檢視者還在重讀時就去建賽：帶新的運動，重讀完也是新的', async () => {
  await changeSport();
  let release: (value: unknown) => void = () => undefined;
  users = () => new Promise((done) => { release = done; });
  act(() => requestViewerRefresh());
  expect(await loadRepClubs('u1')).toEqual(NEXT);
  await act(async () => { release(userDoc); });
  await waitFor(() => expect(peekViewerTeamScan('u1')).not.toBeNull());
  resetRepClubsCacheForTest();
  expect(await loadRepClubs('u1')).toEqual(NEXT);
});

it('檢視者重讀失敗：之後建賽仍帶新的運動', async () => {
  await changeSport();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.mocked(getFirebase).mockRejectedValueOnce(new Error('offline'));
  act(() => requestViewerRefresh());
  await waitFor(() => expect(warn).toHaveBeenCalledWith('[viewer] load failed', expect.any(Error)));
  expect(peekViewerTeamScan('u1')).toBeNull();
  expect(await loadRepClubs('u1')).toEqual(NEXT);
});
