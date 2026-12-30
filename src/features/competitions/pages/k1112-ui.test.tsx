// 第 4 步 K11 邀請記分員、K12 管理員下架與檢舉：畫面。K12 的入口在詳情頁右上「⋮」（站長賽事回饋第 4 項）。
import type { JSX } from 'preact';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocationProvider } from 'preact-iso';
import { _setLocationAssignForTest } from '@/core/open-external';
import { AppConfirmHost, _resetAppConfirmForTest } from '@/ui/AppConfirm';
import { toast } from '@/ui/Toast';

const fn = vi.hoisted(() => ({ httpsCallable: vi.fn() }));
vi.mock('firebase/functions', () => ({
  httpsCallable: (...args: unknown[]) => {
    fn.httpsCallable(...args);
    return async () => ({ data: {} });
  },
}));
import type { CpActions } from '../actions';
import { CpCallError } from '../data/cp-callables';
import { INVITE_STORE_KEY } from '../data/invite-link';
import type { InviteDoc, MatchDoc, ReportDoc, StaffAssignment, StaffRole } from '../data/types';
import { taipeiMs } from '../format';
import { loadCompetitionsDict } from '../i18n';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { createFakeCpRepo, type FakeCpRepo } from '../testing/fake-cp-repo';
import {
  adminActor,
  clubRepActor,
  coHostActor,
  competition,
  hostActor,
  idleActions,
  memberActor,
  screenEnv,
} from '../testing/screen-fixtures';
import CompetitionDetailPage from './CompetitionDetailPage';
import InviteAcceptPage from './InviteAcceptPage';
import StaffInvitePage from './StaffInvitePage';
import StaffPage from './StaffPage';

const CODE = 'AbCdEfGhIjKlMnOpQrStUv';
const IV = 'iv_aaaaaaaaaaaaaaaaaaaa';
const EXP = taipeiMs(2027, 1, 16, 18, 0);

function match(id: string, hour: number): MatchDoc {
  return {
    id,
    divisionId: 'dv_1',
    stageId: 'group',
    groupId: 'A',
    round: 1,
    matchNo: hour,
    label: null,
    matchKey: null,
    kickoffAt: taipeiMs(2027, 1, 9, hour, 0),
    venueIdx: 0,
    venueName: '1號場',
    home: { teamId: 'en_h', name: '雷霆隊' },
    away: { teamId: 'en_a', name: '海風隊' },
    teamIds: ['en_h', 'en_a'],
    score: { home: 0, away: 0 },
    penaltyScore: null,
    status: 'scheduled',
    rev: 0,
    resetRev: 0,
    lock: { locked: false },
    clockBase: { startedAt: null, pausedSec: 0, running: false, period: 'pre' },
    finishedAt: null,
    confirmedAt: null,
    walkoverSide: null,
    result: null,
    resultSource: null,
    updatedAt: null,
    cancelReason: null,
    cancelledAt: null,
  };
}

const hostRole: StaffRole[] = ['host'];
const coRole: StaffRole[] = ['coHost'];

const ASSIGN: StaffAssignment[] = [
  { uid: 'uid_host', roles: ['host'], matchIds: [], expiresAt: null, memberNo: 1 },
  { uid: 'uid_a', roles: ['scorer'], matchIds: ['mt_9'], expiresAt: EXP, memberNo: 3, displayName: '陳小明' },
  { uid: 'uid_b', roles: ['referee'], matchIds: [], expiresAt: null, memberNo: 4, displayName: null },
  { uid: 'uid_co', roles: ['coHost'], matchIds: [], expiresAt: EXP, memberNo: 2 },
];

const INVITES: InviteDoc[] = [
  { id: 'iv_open1', roles: ['scorer'], matchIds: ['mt_9', 'mt_10'], expiresAt: EXP, status: 'open', createdAt: 2, usedAt: null, usedMemberNo: null },
  { id: 'iv_used1', roles: ['referee'], matchIds: [], expiresAt: EXP, status: 'used', createdAt: 1, usedAt: 3, usedMemberNo: 3 },
];

function staffRepo(): FakeCpRepo {
  return createFakeCpRepo({
    competitions: [competition({ id: 'cup' })],
    staff: { cup: [{ uid: 'uid_host', roles: hostRole }, { uid: 'uid_co', roles: coRole }] },
    assignments: { cup: ASSIGN },
    invites: { cup: INVITES },
    matches: { cup: [match('mt_10', 10), match('mt_9', 9)] },
  });
}

function draw(env: CpInjectedEnv, node: JSX.Element) {
  return render(
    <LocationProvider>
      <CpEnvProvider value={env}>{node}</CpEnvProvider>
    </LocationProvider>,
  );
}

function button(name: string, root: ParentNode = document): HTMLButtonElement {
  const found = [...root.querySelectorAll('button')].find((node) => (node.textContent ?? '').trim() === name);
  if (!found) throw new Error(`找不到按鈕：${name}`);
  return found as HTMLButtonElement;
}

/** M3 審查 Q3-10：撤銷收進每列的 ⋮（紅字）；打開該列 ⋮ 再點「撤銷」。 */
function revokeIn(row: Element): void {
  const more = row.querySelector('button[aria-haspopup="menu"]') as HTMLButtonElement | null;
  if (!more) throw new Error('這列沒有 ⋮');
  expect(more.getAttribute('aria-label')).toMatch(/^更多 /);
  fireEvent.click(more);
  const item = [...row.querySelectorAll('[role="menuitem"]')].find((node) => node.textContent === '撤銷') as HTMLButtonElement;
  expect(item.classList.contains('cps-menu__danger')).toBe(true);
  fireEvent.click(item);
}

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  history.replaceState(null, '', '/');
});

describe('工作人員頁（K11）', () => {
  it('名單用 displayName，null 退回成員 N；記分角色有到期才顯示到期', async () => {
    const repo = staffRepo();
    const view = draw({ actor: hostActor, repo, actions: idleActions(), route: { cid: 'cup' } }, <StaffPage />);
    expect(await screen.findByText('陳小明')).toBeTruthy();
    const names = [...view.container.querySelectorAll('.s4b-staff__name')].map((el) => el.textContent);
    // 只有協辦身分的成員 2 只列在上方協辦人區，不進下方指派清單（站長 12-03）
    expect(names).toEqual(['我自己', '陳小明', '成員 4']);
    const exp = [...view.container.querySelectorAll('.s4b-staff__exp')].map((el) => el.textContent);
    // 只有陳小明（記分員、有到期）。共同主辦沒有記分角色不顯示；裁判 null 不顯示。
    expect(exp).toEqual(['01/16 18:00 到期']);
    // A 組 #11：主辦、管理員另讀賽事主文件一次（與名單並行），判斷結束後收起按鈕
    expect(repo.calls()).toEqual(['getStaff', 'listStaff', 'listInvites', 'getCompetition']);
  });

  it('顧問 11-20：主辦兼記分顯示「主辦」「記分員」兩個標籤，到期跟著記分角色；只有主辦一個標籤', async () => {
    const repo = createFakeCpRepo({
      competitions: [competition({ id: 'cup' })],
      staff: { cup: [{ uid: 'uid_host', roles: hostRole }] },
      assignments: { cup: [
        { uid: 'uid_host', roles: ['host', 'scorer'], matchIds: ['mt_9', 'mt_10'], expiresAt: EXP, memberNo: 1 },
        { uid: 'uid_co', roles: ['coHost', 'referee'], matchIds: ['mt_9'], expiresAt: EXP, memberNo: 2 },
        { uid: 'uid_c', roles: ['coHost'], matchIds: [], expiresAt: null, memberNo: 3 },
      ] },
      invites: { cup: [] },
      matches: { cup: [match('mt_10', 10), match('mt_9', 9)] },
    });
    const view = draw({ actor: hostActor, repo, actions: idleActions(), route: { cid: 'cup' } }, <StaffPage />);
    expect(await screen.findByText('我自己')).toBeTruthy();
    const rows = [...view.container.querySelectorAll('.s4b-staff-list > .s4b-li')];
    const badgesOf = (row: Element) => [...row.querySelectorAll('.ui-badge')].map((el) => el.textContent?.trim());
    expect(badgesOf(rows[0] as Element)).toEqual(['主辦', '記分員']);
    // 角色標籤與到期在第二列（.s4b-staff__roles），標籤裡沒有 <wbr>（顧問 11-20：記分員被拆成兩行）
    expect(rows[0]?.querySelector('.s4b-staff__roles .s4b-staff__exp-inline')?.textContent).toBe('01/16 18:00 到期');
    expect(rows[0]?.querySelector('.s4b-staff__exp')).toBeNull();
    expect(rows[0]?.querySelector('.s4b-staff__roles wbr')).toBeNull();
    expect(rows[0]?.querySelector('.s4b-staff--multi')).toBeTruthy();
    // 協辦兼裁判：下方只列記分指派，不再掛協辦人標籤；只有協辦身分的 uid_c 不進下方清單（站長 12-03）
    expect(rows[1]?.textContent ?? '').toContain('裁判');
    expect(rows[1]?.textContent ?? '').not.toContain('協辦人');
    expect(rows).toHaveLength(2);
  });

  it('列出尚未使用的邀請，撤銷走確認框並送 {cid, ivId}', async () => {
    const revokeInvite = vi.fn(async () => ({ ivId: 'iv_open1', status: 'revoked' }));
    const actions: CpActions = { ...idleActions(), revokeInvite };
    const view = draw({ actor: coHostActor, repo: staffRepo(), actions, route: { cid: 'cup' } }, <StaffPage />);
    expect(await screen.findByText('尚未使用的邀請')).toBeTruthy();
    const rows = view.container.querySelectorAll('[data-invite]');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.textContent).toContain('記分員');
    expect(rows[0]?.textContent).toContain('2 場');
    expect(rows[0]?.textContent).toContain('01/16 18:00 到期');
    revokeIn(rows[0] as Element);
    expect(await screen.findByText('撤銷邀請？')).toBeTruthy();
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    fireEvent.click(button('撤銷', dialog));
    await waitFor(() => expect(revokeInvite).toHaveBeenCalledWith({ cid: 'cup', ivId: 'iv_open1' }));
    await waitFor(() => expect(view.container.querySelectorAll('[data-invite]')).toHaveLength(0));
    expect(screen.getByText('目前沒有尚未使用的邀請')).toBeTruthy();
  });

  it('撤銷失敗顯示錯誤文字', async () => {
    const actions: CpActions = { ...idleActions(), revokeInvite: async () => { throw new CpCallError('INVITE_NOT_OPEN', {}); } };
    const view = draw({ actor: hostActor, repo: staffRepo(), actions, route: { cid: 'cup' } }, <StaffPage />);
    await screen.findByText('尚未使用的邀請');
    revokeIn(view.container.querySelector('[data-invite]') as Element);
    await screen.findByText('撤銷邀請？');
    fireEvent.click(button('撤銷', document.querySelector('[role="dialog"]') as HTMLElement));
    expect(await screen.findByText('這個邀請已使用或已撤銷')).toBeTruthy();
  });

  it('只列 status open（repo 回混合狀態也篩掉）', async () => {
    const repo = staffRepo();
    const mixed = { ...repo, listInvites: async () => INVITES.map((row) => ({ ...row })) };
    const view = draw({ actor: hostActor, repo: mixed, actions: idleActions(), route: { cid: 'cup' } }, <StaffPage />);
    await screen.findByText('尚未使用的邀請');
    await waitFor(() => expect(view.container.querySelectorAll('[data-invite]')).toHaveLength(1));
    expect(view.container.querySelector('[data-invite="iv_used1"]')).toBeNull();
  });

  it('邀請讀取失敗：顯示讀取失敗與重試，不顯示「沒有」；重試成功列出', async () => {
    const repo = staffRepo();
    let fail = true;
    const flaky = {
      ...repo,
      listInvites: async (cid: string) => {
        if (fail) throw new Error('x');
        return repo.listInvites(cid);
      },
    };
    const view = draw({ actor: hostActor, repo: flaky, actions: idleActions(), route: { cid: 'cup' } }, <StaffPage />);
    expect(await screen.findByText('讀取失敗')).toBeTruthy();
    expect(view.container.textContent).not.toContain('目前沒有尚未使用的邀請');
    expect(screen.getByText('陳小明')).toBeTruthy();
    fail = false;
    fireEvent.click(button('重試'));
    await waitFor(() => expect(view.container.querySelectorAll('[data-invite]')).toHaveLength(1));
    expect(view.container.textContent).not.toContain('讀取失敗');
  });

  it('一般會員看不到，也不讀邀請', async () => {
    const repo = staffRepo();
    draw({ actor: memberActor, repo, actions: idleActions(), route: { cid: 'cup' } }, <StaffPage />);
    expect(await screen.findByText('你沒有這場賽事的管理權限')).toBeTruthy();
    expect(repo.calls()).toEqual(['getStaff']);
  });
});

describe('未使用的邀請：複製連結／換新連結（站長 12-08）', () => {
  const NOW = taipeiMs(2027, 1, 10, 12, 0);
  const env = (actions: CpActions, repo: FakeCpRepo = staffRepo()): CpInjectedEnv => ({ actor: hostActor, repo, actions, route: { cid: 'cup' }, now: NOW });

  it('本機有存出「複製連結」，按下複製 # 格式網址；沒存出「換新連結」；撤銷收在同列的 ⋮', async () => {
    localStorage.setItem('fcb:cpInvite:cup:iv_open1', JSON.stringify({ c: CODE, e: EXP }));
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const show = vi.spyOn(toast, 'show');
    const view = draw(env(idleActions()), <StaffPage />);
    await waitFor(() => expect(view.container.querySelector('[data-invite-link="copy"]')).toBeTruthy());
    const row = view.container.querySelector('[data-invite="iv_open1"]') as Element;
    // 撤銷不再緊鄰複製連結：同一列，但收在 ⋮ 裡（M3 審查 Q3-10）
    expect(row.querySelector('[data-invite-link]')?.textContent).toBe('複製連結');
    expect(row.querySelector('button[aria-haspopup="menu"]')).toBeTruthy();
    expect([...row.querySelectorAll('button')].some((node) => node.textContent === '撤銷')).toBe(false);
    fireEvent.click(button('複製連結', row));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${location.origin}/competitions/cup/invite#i=iv_open1&c=${CODE}`));
    await waitFor(() => expect(show).toHaveBeenCalledWith({ message: '已複製', tone: 'success' }));
    // toast 不含代碼
    for (const call of show.mock.calls) expect(JSON.stringify(call)).not.toContain(CODE);

    cleanup();
    localStorage.clear();
    const view2 = draw(env(idleActions()), <StaffPage />);
    await waitFor(() => expect(view2.container.querySelector('[data-invite-link="rotate"]')).toBeTruthy());
    expect(view2.container.querySelector('[data-invite-link="copy"]')).toBeNull();
  });

  it('換新連結：確認框（主色鈕）→ 送 {cid, ivId} → 記住新代碼、該列改成複製連結、提示已換新；不重讀', async () => {
    const rotateInvite = vi.fn(async () => ({ ivId: 'iv_open1', code: 'ZyXwVuTsRqPoNmLkJiHgFe', expiresAt: EXP }));
    const show = vi.spyOn(toast, 'show');
    const repo = staffRepo();
    const view = draw(env({ ...idleActions(), rotateInvite }, repo), <StaffPage />);
    await waitFor(() => expect(view.container.querySelector('[data-invite-link="rotate"]')).toBeTruthy());
    const before = repo.calls().length;
    fireEvent.click(button('換新連結', view.container.querySelector('[data-invite="iv_open1"]') as Element));
    expect(await screen.findByText('換新連結？')).toBeTruthy();
    expect(screen.getByText('舊連結會立刻失效，請改傳新連結。')).toBeTruthy();
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    const confirmBtn = button('換新連結', dialog);
    expect(confirmBtn.className).toContain('ui-button--primary');
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(rotateInvite).toHaveBeenCalledWith({ cid: 'cup', ivId: 'iv_open1' }));
    await waitFor(() => expect(view.container.querySelector('[data-invite-link="copy"]')).toBeTruthy());
    expect(JSON.parse(localStorage.getItem('fcb:cpInvite:cup:iv_open1') ?? 'null')).toEqual({ c: 'ZyXwVuTsRqPoNmLkJiHgFe', e: EXP });
    expect(show).toHaveBeenCalledWith({ message: '已換新連結，可以複製了', tone: 'success' });
    expect(repo.calls().length).toBe(before);
  });

  it('換新失敗顯示錯誤文字（INVITE_ROTATE_LIMIT 帶上限），不記代碼', async () => {
    const rotateInvite = vi.fn(async () => { throw new CpCallError('INVITE_ROTATE_LIMIT', { max: 10 }); });
    const view = draw(env({ ...idleActions(), rotateInvite }), <StaffPage />);
    await waitFor(() => expect(view.container.querySelector('[data-invite-link="rotate"]')).toBeTruthy());
    fireEvent.click(button('換新連結', view.container.querySelector('[data-invite="iv_open1"]') as Element));
    await screen.findByText('換新連結？');
    fireEvent.click(button('換新連結', document.querySelector('[role="dialog"]') as HTMLElement));
    expect(await screen.findByText('這個邀請已換過 10 次連結，請撤銷後重新邀請')).toBeTruthy();
    expect(localStorage.getItem('fcb:cpInvite:cup:iv_open1')).toBeNull();
  });

  it('換新時邀請已被接受（INVITE_NOT_OPEN）：顯示錯誤、該列拿掉、清本機代碼', async () => {
    localStorage.setItem('fcb:cpInvite:cup:iv_open1', JSON.stringify({ c: CODE, e: EXP }));
    const repo = staffRepo();
    const withHash = { ...repo, listInvites: async () => [{ ...INVITES[0]!, codeHash: 'f'.repeat(64) }] };
    const rotateInvite = vi.fn(async () => { throw new CpCallError('INVITE_NOT_OPEN', {}); });
    const view = draw(env({ ...idleActions(), rotateInvite }, withHash as FakeCpRepo), <StaffPage />);
    await waitFor(() => expect(view.container.querySelector('[data-invite-link="rotate"]')).toBeTruthy());
    fireEvent.click(button('換新連結', view.container.querySelector('[data-invite="iv_open1"]') as Element));
    await screen.findByText('換新連結？');
    fireEvent.click(button('換新連結', document.querySelector('[role="dialog"]') as HTMLElement));
    expect(await screen.findByText('這個邀請已使用或已撤銷')).toBeTruthy();
    await waitFor(() => expect(view.container.querySelector('[data-invite="iv_open1"]')).toBeNull());
  });

  it('撤銷成功清掉本機代碼；進頁時這場不在 open 清單的、任何賽事已過期的都清掉，別場未過期的留著', async () => {
    localStorage.setItem('fcb:cpInvite:cup:iv_open1', JSON.stringify({ c: CODE, e: EXP }));
    localStorage.setItem('fcb:cpInvite:cup:iv_used1', JSON.stringify({ c: CODE, e: EXP }));
    localStorage.setItem('fcb:cpInvite:other:iv_old', JSON.stringify({ c: CODE, e: NOW - 1 }));
    localStorage.setItem('fcb:cpInvite:other:iv_live', JSON.stringify({ c: CODE, e: EXP }));
    localStorage.setItem('fcb:cpInvite:other:iv_bad', '{oops');
    const revokeInvite = vi.fn(async () => ({}));
    const view = draw(env({ ...idleActions(), revokeInvite }), <StaffPage />);
    await waitFor(() => expect(view.container.querySelector('[data-invite-link="copy"]')).toBeTruthy());
    expect(Object.keys(localStorage).filter((k) => k.startsWith('fcb:cpInvite:')).sort()).toEqual(['fcb:cpInvite:cup:iv_open1', 'fcb:cpInvite:other:iv_live']);
    revokeIn(view.container.querySelector('[data-invite="iv_open1"]') as Element);
    await screen.findByText('撤銷邀請？');
    fireEvent.click(button('撤銷', document.querySelector('[role="dialog"]') as HTMLElement));
    await waitFor(() => expect(revokeInvite).toHaveBeenCalled());
    await waitFor(() => expect(localStorage.getItem('fcb:cpInvite:cup:iv_open1')).toBeNull());
    expect(localStorage.getItem('fcb:cpInvite:other:iv_live')).not.toBeNull();
  });

  it('另一台裝置換過連結（codeHash 不符）：本機代碼刪掉、改出換新連結；相符照出複製連結', async () => {
    const { createHash } = await import('node:crypto');
    const hash = (code: string) => createHash('sha256').update(code).digest('hex');
    localStorage.setItem('fcb:cpInvite:cup:iv_open1', JSON.stringify({ c: CODE, e: EXP }));
    const repo = staffRepo();
    const stale = { ...repo, listInvites: async () => [{ ...INVITES[0]!, codeHash: hash('ZyXwVuTsRqPoNmLkJiHgFe') }] };
    const view = draw(env(idleActions(), stale as FakeCpRepo), <StaffPage />);
    await waitFor(() => expect(view.container.querySelector('[data-invite-link="rotate"]')).toBeTruthy());
    expect(localStorage.getItem('fcb:cpInvite:cup:iv_open1')).toBeNull();

    cleanup();
    localStorage.setItem('fcb:cpInvite:cup:iv_open1', JSON.stringify({ c: CODE, e: EXP }));
    const fresh = { ...repo, listInvites: async () => [{ ...INVITES[0]!, codeHash: hash(CODE) }] };
    const view2 = draw(env(idleActions(), fresh as FakeCpRepo), <StaffPage />);
    await waitFor(() => expect(view2.container.querySelector('[data-invite-link="copy"]')).toBeTruthy());
  });

  it('邀請讀取失敗不清本機代碼；賽事已結束不出換新連結（後端會拒絕），本機有存仍可複製', async () => {
    localStorage.setItem('fcb:cpInvite:cup:iv_open1', JSON.stringify({ c: CODE, e: EXP }));
    const repo = staffRepo();
    const broken = { ...repo, listInvites: async () => { throw new Error('offline'); } };
    draw(env(idleActions(), broken as FakeCpRepo), <StaffPage />);
    expect(await screen.findByText('讀取失敗')).toBeTruthy();
    expect(localStorage.getItem('fcb:cpInvite:cup:iv_open1')).not.toBeNull();

    cleanup();
    const ended = createFakeCpRepo({
      competitions: [competition({ id: 'cup', endedAt: NOW - 86400_000 } as Parameters<typeof competition>[0])],
      staff: { cup: [{ uid: 'uid_host', roles: hostRole }] },
      assignments: { cup: ASSIGN },
      invites: { cup: [INVITES[0]!, { ...INVITES[0]!, id: 'iv_open2' }] },
      matches: { cup: [match('mt_9', 9)] },
    });
    const view = draw(env(idleActions(), ended), <StaffPage />);
    // staff-invite P3-2：結束後接受邀請會被拒（participant acceptInvite COMPETITION_ENDED），本機有存也不出「複製連結」
    await screen.findByText('尚未使用的邀請');
    expect(view.container.querySelector('[data-invite-link="copy"]')).toBeNull();
    expect(view.container.querySelector('[data-invite-link="rotate"]')).toBeNull();
  });
});

describe('邀請表單（K11）', () => {
  it('第一個問題是「要邀請哪種人員」：記分員、裁判兩張卡各附工作說明；標題「邀請工作人員」（站長 12-03）', async () => {
    const view = draw({ actor: hostActor, repo: staffRepo(), actions: idleActions(), route: { cid: 'cup' } }, <StaffInvitePage />);
    await screen.findByText('產生邀請連結');
    expect(view.container.querySelector('.cps-top h1')?.textContent).toBe('邀請工作人員');
    expect(view.container.querySelector('.cps-root')?.classList.contains('cph-flat')).toBe(true);
    const fieldset = view.container.querySelector('fieldset.s4b-roles');
    expect(fieldset?.querySelector('legend')?.textContent).toBe('要邀請哪種人員');
    // 卡片在場次勾選之前
    const firstBox = view.container.querySelector('input[type="checkbox"]');
    expect(fieldset && firstBox ? fieldset.compareDocumentPosition(firstBox) & Node.DOCUMENT_POSITION_FOLLOWING : 0).toBeTruthy();
    const cards = [...(fieldset?.querySelectorAll('.s4b-role') ?? [])].map((el) => el.textContent);
    expect(cards).toEqual(['記分員在指定場次記錄比分', '裁判執法並記錄比分']);
    expect(fieldset?.querySelector('.s4b-roles__note')?.textContent).toBe('兩者系統權限相同，只差名單上的稱呼');
    expect(fieldset?.querySelector('.s4b-role--on')?.textContent).toContain('記分員');
    fireEvent.click(screen.getByRole('radio', { name: /^裁判/ }));
    await waitFor(() => expect(fieldset?.querySelector('.s4b-role--on')?.textContent).toContain('裁判'));
  });

  it('送出角色與依時間排序的場次，成功後顯示 # 格式連結與只顯示一次', async () => {
    const createInvite = vi.fn(async () => ({ ivId: IV, code: CODE, expiresAt: EXP }));
    const view = draw({ actor: hostActor, repo: staffRepo(), actions: { ...idleActions(), createInvite }, route: { cid: 'cup' } }, <StaffInvitePage />);
    await screen.findByText('產生邀請連結');
    expect(view.container.querySelector('select')).toBeNull();
    const boxes = [...view.container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes).toHaveLength(2);
    fireEvent.click(boxes[1] as HTMLInputElement);
    fireEvent.click(boxes[0] as HTMLInputElement);
    // 角色改成兩張卡（站長 12-03），卡的名稱含工作說明，用 radio 的名稱開頭找
    fireEvent.click(screen.getByRole('radio', { name: /^裁判/ }));
    fireEvent.click(button('產生邀請連結'));
    await waitFor(() => expect(createInvite).toHaveBeenCalledWith({ cid: 'cup', roles: ['referee'], matchIds: ['mt_9', 'mt_10'] }));
    const url = (await screen.findByText(/\/competitions\/cup\/invite#/)).textContent ?? '';
    expect(url).toBe(`${location.origin}/competitions/cup/invite#i=${IV}&c=${CODE}`);
    expect(url).not.toContain('?');
    expect(screen.getByText('已存在這支手機，可在清單再複製')).toBeTruthy();
    expect(view.container.textContent).toContain('角色：裁判');
    // 12-08：代碼記在這支裝置，人員頁可再複製
    expect(JSON.parse(localStorage.getItem(`fcb:cpInvite:cup:${IV}`) ?? 'null')).toEqual({ c: CODE, e: EXP });
  });

  it('分享到 LINE：iPhone App 同頁換頁交給系統；電腦開網頁版，被擋就複製連結', async () => {
    const createInvite = vi.fn(async () => ({ ivId: IV, code: CODE, expiresAt: EXP }));
    const assign = vi.fn();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const ua = vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 ToosterXiOS/1.0');
    const toastShow = vi.spyOn(toast, 'show');
    _setLocationAssignForTest(assign);
    try {
      draw({ actor: hostActor, repo: staffRepo(), actions: { ...idleActions(), createInvite }, route: { cid: 'cup' } }, <StaffInvitePage />);
      fireEvent.click(await screen.findByText('產生邀請連結'));
      const url = (await screen.findByText(/\/competitions\/cup\/invite#/)).textContent ?? '';
      fireEvent.click(button('分享到 LINE'));
      expect(assign).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^https:\/\/line\.me\/R\/share\?text=/));
      expect(open).not.toHaveBeenCalled();

      ua.mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/143.0.0.0 Safari/537.36');
      fireEvent.click(button('分享到 LINE'));
      const opened = new URL(String(open.mock.calls[0]?.[0]));
      expect(opened.hostname).toBe('social-plugins.line.me');
      expect(opened.searchParams.get('url')).toBe(url);
      expect(opened.searchParams.get('text')).not.toContain(CODE);
      await waitFor(() => expect(toastShow).toHaveBeenCalledOnce());
    } finally {
      _setLocationAssignForTest(null);
      open.mockRestore();
      ua.mockRestore();
      toastShow.mockRestore();
    }
  });

  it('錯誤碼顯示文字（INVITE_LIMIT 帶上限）', async () => {
    const createInvite = vi.fn(async () => { throw new CpCallError('INVITE_LIMIT', { max: 30 }); });
    draw({ actor: hostActor, repo: staffRepo(), actions: { ...idleActions(), createInvite }, route: { cid: 'cup' } }, <StaffInvitePage />);
    fireEvent.click(await screen.findByText('產生邀請連結'));
    expect(await screen.findByText('邀請已達 30 張上限')).toBeTruthy();
  });

  it('俱樂部目前代表可以產生邀請；前代表進不來', async () => {
    const createInvite = vi.fn(async () => ({ ivId: IV, code: CODE, expiresAt: EXP }));
    const repo = staffRepo();
    draw({ actor: clubRepActor, repo, actions: { ...idleActions(), createInvite }, route: { cid: 'cup' } }, <StaffInvitePage />);
    fireEvent.click(await screen.findByText('產生邀請連結'));
    await waitFor(() => expect(createInvite).toHaveBeenCalled());
    expect(repo.calls().filter((name) => name === 'getCompetition').length).toBeLessThanOrEqual(1);
    cleanup();

    const former = staffRepo();
    draw({ actor: { ...clubRepActor, repClubs: [] }, repo: former, actions: idleActions(), route: { cid: 'cup' } }, <StaffInvitePage />);
    expect(await screen.findByText('你沒有這場賽事的管理權限')).toBeTruthy();
    expect(former.calls()).toEqual(['getStaff']);
  });

  it('一般會員進不來，只讀自己的 staff', async () => {
    const repo = staffRepo();
    draw({ actor: memberActor, repo, actions: idleActions(), route: { cid: 'cup' } }, <StaffInvitePage />);
    expect(await screen.findByText('你沒有這場賽事的管理權限')).toBeTruthy();
    expect(repo.calls()).toEqual(['getStaff']);
  });
});

describe('接受邀請（K11，代碼放 #）', () => {
  let logs: unknown[][];
  beforeEach(() => {
    logs = [];
    for (const level of ['error', 'warn', 'log', 'info'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { logs.push(args); });
    }
  });

  function acceptEnv(over: Partial<CpInjectedEnv> = {}): CpInjectedEnv {
    return { actor: memberActor, repo: staffRepo(), actions: idleActions(), route: { cid: 'cup' }, ...over };
  }

  function openWithHash(): void {
    history.replaceState(null, '', `/competitions/cup/invite#i=${IV}&c=${CODE}`);
  }

  function noCodeLeak(): void {
    expect(location.href).not.toContain(CODE);
    expect(location.hash).toBe('');
    expect(JSON.stringify(logs)).not.toContain(CODE);
  }

  it('進頁立刻拿掉 #；已登入顯示賽事名，接受送 {cid, ivId, code} 並導到我的場次、清掉暫存', async () => {
    openWithHash();
    const show = vi.spyOn(toast, 'show');
    const acceptInvite = vi.fn(async () => ({ cid: 'cup', roles: ['scorer'], matchCount: 2 }));
    draw(acceptEnv({ actions: { ...idleActions(), acceptInvite } }), <InviteAcceptPage />);
    expect(location.pathname).toBe('/competitions/cup/invite');
    noCodeLeak();
    expect(await screen.findByText('示範盃')).toBeTruthy();
    // 已登入不寫暫存（Opus 審 P3-1）。
    expect(sessionStorage.getItem(INVITE_STORE_KEY)).toBeNull();
    fireEvent.click(button('接受邀請'));
    await waitFor(() => expect(acceptInvite).toHaveBeenCalledWith({ cid: 'cup', ivId: IV, code: CODE }));
    await waitFor(() => expect(location.pathname).toBe('/competitions/cup/my-matches'));
    expect(sessionStorage.getItem(INVITE_STORE_KEY)).toBeNull();
    expect(JSON.stringify(show.mock.calls)).not.toContain(CODE);
    noCodeLeak();
  });

  it('錯誤碼顯示對應文字；toast、console 都不含代碼；暫存清掉', async () => {
    const cases: [string, string][] = [
      ['INVITE_REVOKED', '主辦已撤銷這個邀請'],
      ['INVITE_USED', '這個邀請已經被使用'],
      ['INVITE_EXPIRED', '這個邀請已過期'],
      ['INVITE_INVALID', '邀請連結無效'],
      ['COMPETITION_ENDED', '賽事已結束，邀請無法使用'],
      ['COMPETITION_HIDDEN', '這場賽事目前不公開'],
    ];
    for (const [reason, text] of cases) {
      openWithHash();
      const show = vi.spyOn(toast, 'show');
      const acceptInvite = vi.fn(async () => { throw new CpCallError(reason, {}); });
      draw(acceptEnv({ actions: { ...idleActions(), acceptInvite } }), <InviteAcceptPage />);
      fireEvent.click(await screen.findByText('接受邀請', { selector: 'button *, button' }));
      expect(await screen.findByText(text)).toBeTruthy();
      expect(sessionStorage.getItem(INVITE_STORE_KEY)).toBeNull();
      expect(JSON.stringify(show.mock.calls)).not.toContain(CODE);
      expect(document.body.innerHTML).not.toContain(CODE);
      noCodeLeak();
      cleanup();
    }
  });

  it('未登入：提示登入；按登入才暫存到 sessionStorage 並呼叫 signIn；卸載後清掉', async () => {
    openWithHash();
    const signIn = vi.fn(async () => undefined);
    draw(acceptEnv({ actor: { ...memberActor, uid: null }, signIn }), <InviteAcceptPage />);
    expect(await screen.findByText('登入後才能接受邀請')).toBeTruthy();
    noCodeLeak();
    expect(sessionStorage.getItem(INVITE_STORE_KEY)).toBeNull();
    fireEvent.click(button('登入'));
    await waitFor(() => expect(signIn).toHaveBeenCalledTimes(1));
    expect(JSON.parse(sessionStorage.getItem(INVITE_STORE_KEY) ?? '{}')).toEqual({ cid: 'cup', ivId: IV, code: CODE });
    cleanup();
    expect(sessionStorage.getItem(INVITE_STORE_KEY)).toBeNull();
  });

  it('登入後不重整就變會員：邀請頁從「請登入」換成接受邀請', async () => {
    openWithHash();
    const env = acceptEnv();
    const view = draw({ ...env, actor: { ...memberActor, uid: null } }, <InviteAcceptPage />);
    expect(await screen.findByText('登入後才能接受邀請')).toBeTruthy();
    view.rerender(<LocationProvider><CpEnvProvider value={env}><InviteAcceptPage /></CpEnvProvider></LocationProvider>);
    expect(await screen.findByText('接受邀請', { selector: 'button *, button' })).toBeTruthy();
    expect(screen.queryByText('登入後才能接受邀請')).toBeNull();
  });

  it('登入回來（網址沒有 #）從 sessionStorage 接續', async () => {
    history.replaceState(null, '', '/competitions/cup/invite');
    sessionStorage.setItem(INVITE_STORE_KEY, JSON.stringify({ cid: 'cup', ivId: IV, code: CODE }));
    const acceptInvite = vi.fn(async () => ({ cid: 'cup', roles: ['scorer'], matchCount: 1 }));
    draw(acceptEnv({ actions: { ...idleActions(), acceptInvite } }), <InviteAcceptPage />);
    fireEvent.click(await screen.findByText('接受邀請', { selector: 'button *, button' }));
    await waitFor(() => expect(acceptInvite).toHaveBeenCalledWith({ cid: 'cup', ivId: IV, code: CODE }));
    await waitFor(() => expect(sessionStorage.getItem(INVITE_STORE_KEY)).toBeNull());
  });

  it('# 後格式錯誤：仍拿掉 #、查詢字串保留，顯示連結無效', async () => {
    history.replaceState(null, '', '/competitions/cup/invite?from=line#i=bad&c=zz');
    draw(acceptEnv(), <InviteAcceptPage />);
    expect(await screen.findByText('邀請連結無效')).toBeTruthy();
    expect(location.pathname).toBe('/competitions/cup/invite');
    expect(location.search).toBe('?from=line');
    expect(location.hash).toBe('');
  });

  // PM 11-20：CpActions 改回必填，「缺動作」不再可能（型別擋）；改測注入的動作失敗時顯示通用失敗、不退回正式 Functions。
  it('注入的 acceptInvite 失敗（UNKNOWN）：顯示通用失敗，不送任何 Callable', async () => {
    openWithHash();
    fn.httpsCallable.mockClear();
    const acceptInvite = vi.fn(() => Promise.reject(new CpCallError('UNKNOWN', {})));
    draw(acceptEnv({ actions: { ...idleActions(), acceptInvite } }), <InviteAcceptPage />);
    fireEvent.click(await screen.findByText('接受邀請', { selector: 'button *, button' }));
    expect(await screen.findByText('操作失敗，請稍後再試')).toBeTruthy();
    expect(acceptInvite).toHaveBeenCalledTimes(1);
    expect(fn.httpsCallable).not.toHaveBeenCalled();
    noCodeLeak();
  });

  it('顧問 11-20：連線或不明錯誤保留邀請可直接再按（暫存照清）；伺服器明確判定無效、已用、撤銷、過期才整個清掉', async () => {
    for (const reason of ['UNAVAILABLE', 'UNKNOWN', 'DEADLINE_EXCEEDED']) {
      openWithHash();
      sessionStorage.setItem(INVITE_STORE_KEY, JSON.stringify({ cid: 'cup', ivId: IV, code: CODE }));
      const acceptInvite = vi.fn()
        .mockImplementationOnce(() => Promise.reject(new CpCallError(reason, {})))
        .mockImplementationOnce(async () => ({ cid: 'cup', roles: ['scorer'], matchCount: 1 }));
      draw(acceptEnv({ actions: { ...idleActions(), acceptInvite } }), <InviteAcceptPage />);
      fireEvent.click(await screen.findByText('接受邀請', { selector: 'button *, button' }));
      await waitFor(() => expect(acceptInvite).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(button('接受邀請')).toBeTruthy());
      expect(sessionStorage.getItem(INVITE_STORE_KEY)).toBeNull();
      fireEvent.click(button('接受邀請'));
      await waitFor(() => expect(acceptInvite).toHaveBeenCalledTimes(2));
      expect(acceptInvite.mock.calls[1]).toEqual([{ cid: 'cup', ivId: IV, code: CODE }]);
      await waitFor(() => expect(location.pathname).toBe('/competitions/cup/my-matches'));
      noCodeLeak();
      cleanup();
    }
    for (const reason of ['INVITE_INVALID', 'INVITE_USED', 'INVITE_REVOKED', 'INVITE_EXPIRED']) {
      openWithHash();
      const acceptInvite = vi.fn(async () => { throw new CpCallError(reason, {}); });
      draw(acceptEnv({ actions: { ...idleActions(), acceptInvite } }), <InviteAcceptPage />);
      fireEvent.click(await screen.findByText('接受邀請', { selector: 'button *, button' }));
      await waitFor(() => expect(acceptInvite).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.queryByText('接受邀請', { selector: 'button *, button' })).toBeNull());
      cleanup();
    }
  });

  it('顧問 11-20：已登入看到告知句（接受後成為記分人員、主辦會看到顯示名稱）', async () => {
    openWithHash();
    draw(acceptEnv(), <InviteAcceptPage />);
    expect(await screen.findByText('接受後你會依邀請成為這場賽事的記分員或裁判，主辦會看到你的顯示名稱。')).toBeTruthy();
  });

  it('顧問 11-20：沒有 # 也沒有暫存（換瀏覽器、LINE 登入回來暫存不見）顯示找不到邀請資料', async () => {
    history.replaceState(null, '', '/competitions/cup/invite');
    sessionStorage.removeItem(INVITE_STORE_KEY);
    draw(acceptEnv(), <InviteAcceptPage />);
    expect(await screen.findByText('找不到邀請資料，請重新點開邀請連結。')).toBeTruthy();
    cleanup();
    history.replaceState(null, '', '/competitions/cup/invite?from=line');
    draw(acceptEnv({ actor: { ...memberActor, uid: null } }), <InviteAcceptPage />);
    expect(await screen.findByText('找不到邀請資料，請重新點開邀請連結。')).toBeTruthy();
  });

  it('顧問 11-20：停在「找不到邀請資料」時換上新的 #（hashchange）：重新讀取、立刻拿掉、可以接受；格式錯的 # 顯示連結無效', async () => {
    history.replaceState(null, '', '/competitions/cup/invite');
    const acceptInvite = vi.fn(async () => ({ cid: 'cup', roles: ['scorer'], matchCount: 1 }));
    draw(acceptEnv({ actions: { ...idleActions(), acceptInvite } }), <InviteAcceptPage />);
    expect(await screen.findByText('找不到邀請資料，請重新點開邀請連結。')).toBeTruthy();
    history.replaceState(null, '', `/competitions/cup/invite#i=bad&c=zz`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(await screen.findByText('邀請連結無效')).toBeTruthy();
    expect(location.hash).toBe('');
    history.replaceState(null, '', `/competitions/cup/invite#i=${IV}&c=${CODE}`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(await screen.findByText('接受後你會依邀請成為這場賽事的記分員或裁判，主辦會看到你的顯示名稱。')).toBeTruthy();
    expect(location.hash).toBe('');
    noCodeLeak();
    fireEvent.click(button('接受邀請'));
    await waitFor(() => expect(acceptInvite).toHaveBeenCalledWith({ cid: 'cup', ivId: IV, code: CODE }));
  });

  it('別的賽事的暫存不接續；沒有代碼顯示找不到邀請資料', async () => {
    history.replaceState(null, '', '/competitions/cup/invite');
    sessionStorage.setItem(INVITE_STORE_KEY, JSON.stringify({ cid: 'other', ivId: IV, code: CODE }));
    const acceptInvite = vi.fn();
    draw(acceptEnv({ actions: { ...idleActions(), acceptInvite } }), <InviteAcceptPage />);
    expect(await screen.findByText('找不到邀請資料，請重新點開邀請連結。')).toBeTruthy();
    expect(acceptInvite).not.toHaveBeenCalled();
  });
});

const REPORTS = [
  { id: 'rp_aaaaaaaa', reason: 'impersonation', detail: '冒用我們俱樂部的名字', count: 3, lastAt: taipeiMs(2027, 1, 8, 21, 5), status: 'open', reopened: false, reporterUid: 'uid_secret_reporter' },
  { id: 'rp_bbbbbbbb', reason: 'fake', detail: null, count: 1, lastAt: taipeiMs(2027, 1, 7, 9, 0), status: 'resolved', reopened: false, reporterUid: 'uid_secret_two' },
] as unknown as ReportDoc[];

function detailEnv(who: typeof memberActor, actions: CpActions = idleActions(), hidden = false): { env: CpInjectedEnv; repo: FakeCpRepo } {
  const base = screenEnv('real-recruit', actions);
  const repo = createFakeCpRepo({ reports: { cup: REPORTS } });
  const bundle = base.bundle;
  if (!bundle?.competition) throw new Error('fixture');
  return {
    repo,
    env: {
      ...base,
      actor: who,
      actions,
      repo,
      bundle: {
        ...bundle,
        staff: who === hostActor ? { uid: 'uid_host', roles: hostRole } : bundle.staff,
        competition: { ...bundle.competition, hidden, hiddenReason: hidden ? '主辦資料不實' : null },
      },
    },
  };
}

/** 打開右上「⋮」（已開著就不動），回傳各列文字。 */
function menuLabels(): string[] {
  const trigger = screen.getByRole('button', { name: '更多' });
  if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger);
  return [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((node) => (node.textContent ?? '').trim());
}

/** 從右上「⋮」按某一列（站長賽事回饋第 4 項：下架、恢復顯示、檢舉紀錄都收進「⋮」）。 */
function pickMenu(name: string): HTMLButtonElement {
  menuLabels();
  const item = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find((node) => (node.textContent ?? '').trim() === name);
  if (!item) throw new Error(`「⋮」裡沒有：${name}`);
  fireEvent.click(item);
  return item as HTMLButtonElement;
}

/** 頁面上的按鈕（不含「⋮」選單列）。 */
function pageButtons(): string[] {
  return [...document.querySelectorAll('button:not([role="menuitem"])')].map((node) => (node.textContent ?? '').trim());
}

describe('詳情頁管理員區（K12）', () => {
  beforeEach(() => {
    _resetAppConfirmForTest();
  });

  it('一般會員、主辦看不到下架與檢舉，也不讀檢舉', async () => {
    for (const who of [memberActor, hostActor]) {
      const { env, repo } = detailEnv(who);
      const view = draw(env, <CompetitionDetailPage />);
      await screen.findByText('示範盃');
      expect(view.container.querySelector('[data-admin-panel]')).toBeNull();
      expect(view.container.textContent).not.toContain('檢舉紀錄');
      const labels = menuLabels();
      expect(labels[0]).toBe('檢舉');
      for (const name of ['下架', '檢舉紀錄', '恢復顯示']) expect(labels).not.toContain(name);
      expect(view.container.textContent).not.toContain('下架');
      expect(repo.calls()).not.toContain('listReports');
      cleanup();
    }
  });

  it('管理員「⋮」順序：檢舉、檢舉紀錄、細線後紅字下架、刪除賽事；頁面最下方沒有管理員按鈕列', async () => {
    const { env } = detailEnv(adminActor);
    const view = draw(env, <CompetitionDetailPage />);
    await screen.findByText('示範盃');
    expect(view.container.querySelector('[data-admin-panel]')).toBeNull();
    expect(view.container.querySelector('.cps-del-zone')).toBeNull();
    for (const name of ['下架', '恢復', '恢復顯示', '檢舉紀錄', '刪除賽事']) expect(pageButtons()).not.toContain(name);
    // 退回籌備（已發布、首場前，管理員也有）紅字排在刪除之前
    expect(menuLabels()).toEqual(['檢舉', '檢舉紀錄', '延期或取消賽事', '下架', '退回籌備', '刪除賽事']);
    const danger = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((node) => node.classList.contains('cps-menu__danger'));
    expect(danger).toEqual([false, false, true, true, true, true]);
  });

  it('管理員按下才讀檢舉（一次）；DOM 不含 reporterUid；標已處理送 reviewReport', async () => {
    const reviewReport = vi.fn(async () => ({}));
    const { env, repo } = detailEnv(adminActor, { ...idleActions(), reviewReport });
    const view = draw(env, <CompetitionDetailPage />);
    await screen.findByText('示範盃');
    expect(repo.calls()).not.toContain('listReports');
    pickMenu('檢舉紀錄');
    expect(await screen.findByText('冒用我們俱樂部的名字')).toBeTruthy();
    expect(repo.calls().filter((name) => name === 'listReports')).toHaveLength(1);
    expect(view.container.querySelector('[data-admin-panel] h2')?.textContent).toBe('檢舉紀錄');
    const html = view.container.innerHTML;
    expect(html).not.toContain('uid_secret');
    expect(html).not.toContain('reporterUid');
    const first = view.container.querySelector('[data-report="rp_aaaaaaaa"]') as HTMLElement;
    expect(first.textContent).toContain('冒用單位或個人名義');
    expect(first.textContent).toContain('3 次');
    expect(first.textContent).toContain('最後 01/08 21:05');
    expect(first.textContent).toContain('待處理');
    const second = view.container.querySelector('[data-report="rp_bbbbbbbb"]') as HTMLElement;
    expect(second.textContent).toContain('已處理');
    expect(() => button('重新開啟', second)).not.toThrow();
    fireEvent.click(button('標為已處理', first));
    await waitFor(() => expect(reviewReport).toHaveBeenCalledWith({ cid: 'cup', reportId: 'rp_aaaaaaaa', status: 'resolved' }));
    await waitFor(() => expect(() => button('重新開啟', first)).not.toThrow());
    // 「⋮」再按一次收起卡片、再按一次打開：讀過就不重讀。
    pickMenu('檢舉紀錄');
    expect(view.container.querySelector('[data-admin-panel]')).toBeNull();
    pickMenu('檢舉紀錄');
    expect(view.container.querySelector('[data-report="rp_aaaaaaaa"]')).not.toBeNull();
    expect(repo.calls().filter((name) => name === 'listReports')).toHaveLength(1);
  });

  it('檢舉處理失敗顯示錯誤文字', async () => {
    const show = vi.spyOn(toast, 'show');
    const reviewReport = vi.fn(async () => { throw new CpCallError('REPORT_NOT_FOUND', {}); });
    const { env } = detailEnv(adminActor, { ...idleActions(), reviewReport });
    const view = draw(env, <CompetitionDetailPage />);
    await screen.findByText('示範盃');
    pickMenu('檢舉紀錄');
    await screen.findByText('冒用我們俱樂部的名字');
    fireEvent.click(button('標為不處理', view.container.querySelector('[data-report="rp_aaaaaaaa"]') as HTMLElement));
    await waitFor(() => expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: '找不到這筆檢舉' })));
  });

  it('管理員下架：原因必填；送出 {cid, hidden:true, reason} 後頂部出現下架提示', async () => {
    const moderate = vi.fn(async () => ({ cid: 'cup', hidden: true }));
    const { env } = detailEnv(adminActor, { ...idleActions(), moderate });
    draw(env, <CompetitionDetailPage />);
    await screen.findByText('示範盃');
    pickMenu('下架');
    expect(await screen.findByText('下架賽事')).toBeTruthy();
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    fireEvent.click(button('下架', dialog));
    expect(moderate).not.toHaveBeenCalled();
    expect(dialog.textContent).toMatch(/還有必填項目沒填|字數須介於 2 與 200 之間/);
    const area = dialog.querySelector('textarea') as HTMLTextAreaElement;
    fireEvent.input(area, { target: { value: '  冒用他人名義  ' } });
    fireEvent.click(button('下架', dialog));
    await waitFor(() => expect(moderate).toHaveBeenCalledWith({ cid: 'cup', hidden: true, reason: '冒用他人名義' }));
    expect(await screen.findByText('此賽事已被管理員下架：冒用他人名義')).toBeTruthy();
    // 下架後「⋮」把「下架」換成「恢復顯示」（細線上方），刪除賽事仍是最後一列紅字。
    // 下架中不受理檢舉，選單不放檢舉
    expect(menuLabels()).toEqual(['檢舉紀錄', '恢復顯示', '延期或取消賽事', '退回籌備', '刪除賽事']);
    const danger = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((node) => node.classList.contains('cps-menu__danger'));
    expect(danger).toEqual([false, false, true, true, true]);
  });

  it('下架錯誤碼顯示在對話框', async () => {
    const moderate = vi.fn(async () => { throw new CpCallError('NO_CHANGE', {}); });
    const { env } = detailEnv(adminActor, { ...idleActions(), moderate });
    draw(env, <CompetitionDetailPage />);
    fireEvent.click(screen.getByLabelText('更多'));
    fireEvent.click(await screen.findByText('下架', { selector: '[role="menuitem"]' }));
    const dialog = (await screen.findByRole('dialog')) as HTMLElement;
    fireEvent.input(dialog.querySelector('textarea') as HTMLTextAreaElement, { target: { value: '測試原因' } });
    fireEvent.click(button('下架', dialog));
    expect(await screen.findByText('狀態沒有變更')).toBeTruthy();
  });

  it('注入的 moderate 失敗（UNKNOWN）：對話框顯示通用失敗，不送任何 Callable', async () => {
    fn.httpsCallable.mockClear();
    const moderate = vi.fn(() => Promise.reject(new CpCallError('UNKNOWN', {})));
    const { env } = detailEnv(adminActor, { ...idleActions(), moderate });
    draw(env, <CompetitionDetailPage />);
    await screen.findByText('示範盃');
    pickMenu('下架');
    const dialog = (await screen.findByRole('dialog')) as HTMLElement;
    fireEvent.input(dialog.querySelector('textarea') as HTMLTextAreaElement, { target: { value: '測試原因' } });
    fireEvent.click(button('下架', dialog));
    expect(await screen.findByText('操作失敗，請稍後再試')).toBeTruthy();
    expect(moderate).toHaveBeenCalledTimes(1);
    expect(fn.httpsCallable).not.toHaveBeenCalled();
  });

  it('恢復顯示：先確認，取消不送；確定送 {cid, hidden:false}，下架提示消失、提示已恢復、「⋮」換回下架', async () => {
    const show = vi.spyOn(toast, 'show');
    const moderate = vi.fn(async () => ({ cid: 'cup', hidden: false }));
    const { env } = detailEnv(adminActor, { ...idleActions(), moderate }, true);
    draw(env, <><CompetitionDetailPage /><AppConfirmHost /></>);
    expect(await screen.findByText('此賽事已被管理員下架：主辦資料不實')).toBeTruthy();
    pickMenu('恢復顯示');
    expect(await screen.findByText('恢復後這場賽事會重新公開，確定恢復？')).toBeTruthy();
    expect(document.getElementById('app-confirm-ok')?.textContent?.trim()).toBe('恢復');
    fireEvent.click(document.getElementById('app-confirm-cancel') as HTMLElement);
    await waitFor(() => expect(document.querySelector('.app-confirm-overlay.open')).toBeNull());
    expect(moderate).not.toHaveBeenCalled();
    pickMenu('恢復顯示');
    await screen.findByText('恢復後這場賽事會重新公開，確定恢復？');
    fireEvent.click(document.getElementById('app-confirm-ok') as HTMLElement);
    await waitFor(() => expect(moderate).toHaveBeenCalledWith({ cid: 'cup', hidden: false }));
    await waitFor(() => expect(screen.queryByText('此賽事已被管理員下架：主辦資料不實')).toBeNull());
    expect(moderate).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledWith({ message: '已恢復', tone: 'success' });
    expect(menuLabels()).toEqual(['檢舉', '檢舉紀錄', '延期或取消賽事', '下架', '退回籌備', '刪除賽事']);
  });

  it('恢復顯示失敗：提示錯誤文字，下架提示留著', async () => {
    const show = vi.spyOn(toast, 'show');
    const moderate = vi.fn(async () => { throw new CpCallError('NO_CHANGE', {}); });
    const { env } = detailEnv(adminActor, { ...idleActions(), moderate }, true);
    draw(env, <><CompetitionDetailPage /><AppConfirmHost /></>);
    await screen.findByText('此賽事已被管理員下架：主辦資料不實');
    pickMenu('恢復顯示');
    await screen.findByText('恢復後這場賽事會重新公開，確定恢復？');
    fireEvent.click(document.getElementById('app-confirm-ok') as HTMLElement);
    await waitFor(() => expect(show).toHaveBeenCalledWith({ message: '狀態沒有變更', tone: 'error' }));
    expect(screen.getByText('此賽事已被管理員下架：主辦資料不實')).toBeTruthy();
    expect(menuLabels()).toContain('恢復顯示');
  });

  it('「⋮」鍵盤：Esc 收起焦點回「⋮」；選檢舉紀錄後焦點到頁面最下方的卡片標題', async () => {
    const { env } = detailEnv(adminActor);
    draw(env, <CompetitionDetailPage />);
    await screen.findByText('示範盃');
    const trigger = screen.getByRole('button', { name: '更多' });
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    fireEvent.click(trigger);
    const items = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')] as HTMLElement[];
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0] as HTMLElement, { key: 'ArrowUp' });
    expect(document.activeElement?.textContent).toBe('刪除賽事');
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    pickMenu('檢舉紀錄');
    expect(document.querySelector('[role="menu"]')).toBeNull();
    await screen.findByText('冒用我們俱樂部的名字');
    expect(document.activeElement).toBe(document.querySelector('[data-admin-panel] h2'));
  });

  it('screen-fixtures 的 idleActions 五支 K11／K12 動作都有（CpActions 必填）', () => {
    const a = idleActions();
    for (const k of ['createInvite', 'revokeInvite', 'acceptInvite', 'moderate', 'reviewReport'] as const) {
      expect(typeof a[k]).toBe('function');
    }
  });

  it('主辦打開已下架的賽事看到原因', async () => {
    const { env } = detailEnv(hostActor, idleActions(), true);
    draw(env, <CompetitionDetailPage />);
    expect(await screen.findByText('此賽事已被管理員下架：主辦資料不實')).toBeTruthy();
  });
});
