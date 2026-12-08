import type { JSX } from 'preact';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { LocationProvider } from 'preact-iso';
import type { CpActions } from '../actions';
import type { StaffRole } from '../data/types';
import { loadCompetitionsDict } from '../i18n';
import { CpEnvProvider, type CpActor, type CpInjectedEnv } from '../env';
import { createFakeCpRepo } from '../testing/fake-cp-repo';
import {
  adminActor,
  coHostActor,
  competition,
  hostActor,
  idleActions,
  screenEnv,
} from '../testing/screen-fixtures';
import { taipeiMs } from '../format';
import CompetitionDetailPage from './CompetitionDetailPage';
import StaffPage from './StaffPage';
import StaffAssignPage from './StaffAssignPage';
import { competitionRoutes } from '../index';

// 共同主辦面板內部 user-directory 用這個替身；測試不連任何後端。
vi.mock('@/features/events/data/user-directory', () => ({
  loadUserDirectory: vi.fn(async () => true),
  getUserDirectory: vi.fn(() => [{ uid: 'uid_new', name: '新朋友', displayName: '新朋友', pictureUrl: '', role: 'user' }]),
  searchUserDirectory: vi.fn((users: { uid: string; name: string }[], q: string, ex: string[]) => users.filter((u) => !ex.includes(u.uid) && u.name.includes(q)).slice(0, 5)),
  verifyUserDirectorySelection: vi.fn(async (uids: string[]) => ({
    ok: true,
    users: [{ uid: uids[0], name: '新朋友', displayName: '新朋友', pictureUrl: '', role: 'user' }],
    missingUids: [],
    reason: '',
  })),
}));

const NOW = taipeiMs(2027, 1, 9, 18, 0);

function draw(env: CpInjectedEnv, node: JSX.Element) {
  return render(
    <LocationProvider>
      <CpEnvProvider value={env}>{node}</CpEnvProvider>
    </LocationProvider>,
  );
}

function baseEnvFactory(
  actor: CpActor,
  opts: { actions?: Partial<CpActions>; endedAt?: number | null } = {},
): { env: CpInjectedEnv; actions: CpActions; calls: () => number } {
  const baseActions = idleActions();
  const actions: CpActions = { ...baseActions, ...opts.actions };
  const repo = createFakeCpRepo({
    competitions: [competition({ id: 'cup', ...(opts.endedAt != null ? { endedAt: opts.endedAt } : {}) })],
    staff: {
      cup: [
        { uid: 'uid_host', roles: ['host' as const] },
        { uid: 'uid_co', roles: ['coHost' as const] },
      ],
    },
    assignments: {
      cup: [
        { uid: 'uid_host', roles: ['host' as const], matchIds: [] as string[], expiresAt: null, memberNo: 1 },
        { uid: 'uid_co', roles: ['coHost' as const], matchIds: [] as string[], expiresAt: null, memberNo: 2 },
      ],
    },
  });
  const env: CpInjectedEnv = { actor, repo, actions, now: NOW, route: { cid: 'cup' } };
  return { env, actions, calls: () => repo.calls().length };
}

function lastDialogButton(): HTMLButtonElement {
  const dialog = screen.getByRole('dialog');
  const buttons = [...dialog.querySelectorAll('button')] as HTMLButtonElement[];
  const last = buttons[buttons.length - 1];
  if (!last) throw new Error('確認視窗沒有按鈕');
  return last;
}

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

afterEach(() => {
  cleanup();
});

describe('人員頁共同主辦面板', () => {
  it('主辦可搜尋新增共同主辦，成功後重讀名單', async () => {
    const addCoHosts = vi.fn(async ({ cid, uids }: { cid: string; uids: readonly string[] }) => ({
      cid, added: uids.length, already: 0, coHostCount: uids.length,
    }));
    const removeStaff = vi.fn(async () => ({}));
    const leaveCoHost = vi.fn(async ({ cid }: { cid: string }) => ({ cid, roles: [], deleted: true, revokedInviteIds: [] }));
    const { env, calls } = baseEnvFactory(hostActor, { actions: { addCoHosts, removeStaff, leaveCoHost } as Partial<CpActions> });
    const view = draw(env, <StaffPage />);
    await waitFor(() => expect(view.container.querySelector('.cpco')).not.toBeNull());
    const before = calls();
    const panel = view.container.querySelector('.cpco')!;
    const search = panel.querySelector('input') as HTMLInputElement | null;
    expect(search).not.toBeNull();
    expect(search!.getAttribute('placeholder')).toBe('輸入會員名稱');
    fireEvent.input(search!, { target: { value: '新' } });
    await waitFor(() => expect(screen.getByText('新朋友')).toBeTruthy());
    fireEvent.click(screen.getByText('新朋友'));
    await waitFor(() => {
      const primary = ([...panel.querySelectorAll('button')] as HTMLButtonElement[]).find(
        (b) => (b.textContent ?? '').includes('委託 1 位協辦人'),
      );
      expect(primary).toBeTruthy();
      expect(primary!.disabled).toBe(false);
    });
    const primaryBtn = ([...panel.querySelectorAll('button')] as HTMLButtonElement[]).find(
      (b) => (b.textContent ?? '').includes('委託 1 位協辦人'),
    )!;
    fireEvent.click(primaryBtn);
    await waitFor(() => expect(screen.getByRole('dialog')).not.toBeNull());
    fireEvent.click(lastDialogButton());
    await waitFor(() => expect(addCoHosts).toHaveBeenCalledWith({ cid: 'cup', uids: ['uid_new'] }));
    await waitFor(() => expect(calls()).toBeGreaterThan(before));
  });

  it('主辦移除共同主辦會呼叫 removeStaff', async () => {
    const addCoHosts = vi.fn();
    const removeStaff = vi.fn(async () => ({ revokedInviteIds: [] }));
    const leaveCoHost = vi.fn();
    const { env } = baseEnvFactory(hostActor, { actions: { addCoHosts, removeStaff, leaveCoHost } as Partial<CpActions> });
    const view = draw(env, <StaffPage />);
    await waitFor(() => expect(view.container.querySelector('.cpco')).not.toBeNull());
    const panel = view.container.querySelector('.cpco')!;
    const coRow = [...panel.querySelectorAll('.cpco-li')].find((el) => (el.textContent ?? '').includes('成員 2'));
    expect(coRow).toBeTruthy();
    const trashBtn = coRow!.querySelector('button[aria-label^="移除協辦人"]') as HTMLButtonElement | null;
    expect(trashBtn).toBeTruthy();
    fireEvent.click(trashBtn!);
    await waitFor(() => expect(screen.getByRole('dialog')).not.toBeNull());
    fireEvent.click(lastDialogButton());
    await waitFor(() => expect(removeStaff).toHaveBeenCalledWith({ cid: 'cup', uid: 'uid_co', roles: ['coHost'] }));
  });

  it('共同主辦看不到搜尋框，自列有退出按鈕', async () => {
    const addCoHosts = vi.fn();
    const removeStaff = vi.fn();
    const leaveCoHost = vi.fn(async ({ cid }: { cid: string }) => ({ cid, roles: [], deleted: true, revokedInviteIds: [] }));
    const { env } = baseEnvFactory(coHostActor, { actions: { addCoHosts, removeStaff, leaveCoHost } as Partial<CpActions> });
    const view = draw(env, <StaffPage />);
    await waitFor(() => expect(view.container.querySelector('.cpco')).not.toBeNull());
    const panel = view.container.querySelector('.cpco')!;
    expect(panel.querySelector('input')).toBeNull();
    const selfRow = [...panel.querySelectorAll('.cpco-li')].find((el) => (el.textContent ?? '').includes('我自己'));
    expect(selfRow).toBeTruthy();
    const leaveBtn = ([...selfRow!.querySelectorAll('button')] as HTMLButtonElement[]).find(
      (b) => (b.textContent ?? '').trim() === '退出',
    );
    expect(leaveBtn).toBeTruthy();
    fireEvent.click(leaveBtn!);
    await waitFor(() => expect(screen.getByRole('dialog')).not.toBeNull());
    fireEvent.click(lastDialogButton());
    await waitFor(() => expect(leaveCoHost).toHaveBeenCalledWith({ cid: 'cup' }));
  });

  it('賽事已結束時主辦看不到搜尋框', async () => {
    const addCoHosts = vi.fn();
    const removeStaff = vi.fn();
    const leaveCoHost = vi.fn();
    const { env } = baseEnvFactory(hostActor, {
      actions: { addCoHosts, removeStaff, leaveCoHost } as Partial<CpActions>,
      endedAt: NOW - 60_000,
    });
    const view = draw(env, <StaffPage />);
    await waitFor(() => expect(view.container.querySelector('.cpco')).not.toBeNull());
    const panel = view.container.querySelector('.cpco')!;
    expect(panel.querySelector('input')).toBeNull();
  });
});

describe('詳情頁共同主辦選單', () => {
  function detailEnv(actor: CpActor, staff: StaffRole[] | null, endedAt?: number | null): CpInjectedEnv {
    const base = screenEnv('real-recruit');
    if (!base.bundle) throw new Error('fixture');
    return {
      ...base,
      actor,
      actions: idleActions(),
      repo: createFakeCpRepo(),
      now: NOW,
      route: { cid: 'cup' },
      preview: { ...(base.preview ?? {}), menuOpen: true } as CpInjectedEnv['preview'],
      bundle: {
        ...base.bundle,
        staff: staff && actor.uid ? { uid: actor.uid, roles: staff } : null,
        competition: competition({
          id: 'cup',
          hostType: 'personal',
          hostTeamId: null,
          ...(endedAt != null ? { endedAt } : {}),
        }),
      },
    };
  }

  function menuTexts(): string[] {
    const trigger = document.querySelector('button[aria-haspopup="menu"]') as HTMLButtonElement | null;
    if (trigger && trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger);
    return [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((el) => (el.textContent ?? '').trim());
  }

  it('主辦在選單看到共同主辦管理項目', async () => {
    draw(detailEnv(hostActor, ['host']), <CompetitionDetailPage />);
    await waitFor(() => expect(menuTexts().length).toBeGreaterThan(0));
    expect(menuTexts().some((t) => t.includes('管理協辦人'))).toBe(true);
  });

  it('共同主辦在選單看不到共同主辦管理項目', async () => {
    draw(detailEnv(coHostActor, ['coHost']), <CompetitionDetailPage />);
    await waitFor(() => expect(menuTexts().length).toBeGreaterThan(0));
    expect(menuTexts().some((t) => t.includes('管理協辦人'))).toBe(false);
  });

  it('賽事已結束時主辦也看不到共同主辦管理項目', async () => {
    draw(detailEnv(hostActor, ['host'], NOW - 60_000), <CompetitionDetailPage />);
    await waitFor(() => expect(menuTexts().length).toBeGreaterThan(0));
    expect(menuTexts().some((t) => t.includes('管理協辦人'))).toBe(false);
  });

  it('管理員在選單也看到共同主辦管理項目', async () => {
    draw(detailEnv(adminActor, null), <CompetitionDetailPage />);
    await waitFor(() => expect(menuTexts().length).toBeGreaterThan(0));
    expect(menuTexts().some((t) => t.includes('管理協辦人'))).toBe(true);
  });
});

describe('人員頁與指派頁標題（重設計第 3 批：人員頁頁名同入口「指派工作人員」、清單卡標題「人員」；指派頁維持「指派」）', () => {
  it('人員頁頁首「指派工作人員」、清單卡標題「人員」；指派頁頁首「指派」', async () => {
    const a = baseEnvFactory(hostActor);
    const staffView = draw(a.env, <StaffPage />);
    await waitFor(() => expect(staffView.container.querySelector('.cps-top h1')?.textContent).toBe('指派工作人員'));
    expect(staffView.container.querySelector('.s4b-listcard h2')?.textContent).toBe('人員');
    cleanup();
    const b = baseEnvFactory(hostActor);
    const assignView = draw(b.env, <StaffAssignPage />);
    await waitFor(() => expect(assignView.container.querySelector('.cps-top h1')?.textContent).toBe('指派'));
  });

  it('人員頁順序：清單卡 →［指派｜邀請］→ 尚未使用的邀請 → 協辦人卡；平面外觀（cph-flat）', async () => {
    const { env } = baseEnvFactory(hostActor);
    const view = draw(env, <StaffPage />);
    await waitFor(() => expect(view.container.querySelector('.cpco')).not.toBeNull());
    const root = view.container.querySelector('.cps-root')!;
    expect(root.classList.contains('cph-flat')).toBe(true);
    const list = root.querySelector('.s4b-listcard')!;
    const pair = root.querySelector('.s4b-pair')!;
    const invites = screen.getByText('尚未使用的邀請');
    const cohost = root.querySelector('.cpco')!;
    const after = (x: Node, y: Node) => (x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(after(list, pair)).toBe(true);
    expect(after(pair, invites)).toBe(true);
    expect(after(invites, cohost)).toBe(true);
    expect([...pair.querySelectorAll('button')].map((x) => x.textContent)).toEqual(['指派工作人員', '邀請工作人員']);
  });

  it('路由標題鍵：/staff 用 staffPeopleTitle，/staff/assign 仍用 staffTitle', () => {
    const byPath = new Map(competitionRoutes().map((r) => [r.path, r.titleKey]));
    expect(byPath.get('/competitions/:cid/staff')).toBe('competitions.staffPeopleTitle');
    expect(byPath.get('/competitions/:cid/staff/assign')).toBe('competitions.staffTitle');
  });
});
