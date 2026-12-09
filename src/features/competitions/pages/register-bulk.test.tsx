// FE2 報隊彈窗一鍵報名：全隊／全組一鍵、手動勾選、前端超額預檢、bulkAddRoster 錯誤處理。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import coreZh from '@/i18n/messages/zh-TW.json';
import { CpCallError, type CpBulkAddRosterResult } from '../data/cp-callables';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import type { EntryUnitsPort, RegisterSubgroup } from '../data/entry-units';
import type { BulkMember } from '../data/bulk-roster';
import { idleActions, memberActor, repActor, screenEnv } from '../testing/screen-fixtures';
import { AppConfirmHost, _resetAppConfirmForTest } from '@/ui/AppConfirm';
import { loadCompetitionsDict } from '../i18n';
import cpZh from '../locales-lazy/zh-TW.json';
import CompetitionDetailPage from './CompetitionDetailPage';

function flatten(obj: Record<string, unknown>, prefix = '', out: Record<string, string> = {}) {
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object') flatten(value as Record<string, unknown>, path, out);
    else out[path] = String(value);
  }
  return out;
}

const dict = {
  ...flatten(coreZh as unknown as Record<string, unknown>),
  ...flatten(cpZh as unknown as Record<string, unknown>, 'competitions'),
};

vi.mock('@/i18n/i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/i18n/i18n')>();
  return {
    ...actual,
    useT: () => (key: string, params?: Record<string, unknown>) => {
      let text = dict[key] ?? key;
      for (const [name, value] of Object.entries(params ?? {})) text = text.replace(`{${name}}`, String(value));
      return text;
    },
  };
});

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

afterEach(() => { cleanup(); _resetAppConfirmForTest(); });

function bm(uid: string, name: string, role: BulkMember['role'] = 'member', joinedAtMs: number | null = 1000): BulkMember {
  return { uid, name, role, joinedAtMs };
}

function makeUnits(opt: { members?: BulkMember[] | (() => Promise<BulkMember[] | null>) | null; subgroups?: RegisterSubgroup[]; noMembers?: boolean }): EntryUnitsPort {
  const subgroups = opt.subgroups ?? [];
  const port: EntryUnitsPort = {
    coachClubs: vi.fn(async () => []),
    subgroups: vi.fn(async () => subgroups),
  };
  if (!opt.noMembers) {
    const fixed = opt.members;
    port.members = typeof fixed === 'function'
      ? (_teamId: string) => fixed()
      : vi.fn(async (_teamId: string): Promise<BulkMember[] | null> => fixed ?? []);
  }
  return port;
}

function mount(env: CpInjectedEnv) {
  return render(
    <LocationProvider>
      <CpEnvProvider value={env}>
        <CompetitionDetailPage />
        <AppConfirmHost />
      </CpEnvProvider>
    </LocationProvider>,
  );
}

function setup(port: EntryUnitsPort, overrides: Partial<ReturnType<typeof idleActions>> = {}) {
  const registerEntry = vi.fn(async () => ({ cid: 'cup', enId: 'en_AAAAAAAAAAAAAAAAAAAA' }));
  const bulkAddRoster = vi.fn(async (_input: unknown): Promise<CpBulkAddRosterResult> => ({
    cid: 'cup',
    enId: 'en_AAAAAAAAAAAAAAAAAAAA',
    mode: 'bulk',
    added: [],
    skipped: [],
  }));
  const withdrawEntry = vi.fn(async () => ({}));
  const actions = {
    ...idleActions(),
    registerEntry,
    bulkAddRoster,
    withdrawEntry,
    ...overrides,
  };
  const env = { ...screenEnv('detail-rep', actions), actor: repActor, entryUnits: port } as CpInjectedEnv;
  return { env, registerEntry, bulkAddRoster, withdrawEntry };
}

const sheet = () => document.querySelector('.d2-panel') as HTMLElement;

async function openSheet() {
  fireEvent.click(await screen.findByRole('button', { name: '報隊' }));
}

/** 預設是「只報隊」；要一鍵報名得先選「全隊（全組）」分段。名單載入後才有人數，所以用開頭比對。 */
function pickAll(group = false) {
  fireEvent.click(screen.getByRole('radio', { name: new RegExp(`^${group ? '全組' : '全隊'}( [0-9]+ 人)?$`) }));
}

/** 方案 A：手動勾選的整列入口（勾選成員 → 已勾 N 人）。 */
const PICK_ROW = { name: /^勾選成員/ };

describe('FE2 報隊彈窗：一鍵報名', () => {
  it('缺少 members port：畫面無一鍵、送出只呼叫 registerEntry', async () => {
    const port = makeUnits({ noMembers: true });
    const { env: e, registerEntry, bulkAddRoster } = setup(port);
    mount(e);
    await openSheet();
    await waitFor(() => expect(sheet().querySelector('.d2-panel')).toBeFalsy());
    expect(sheet().textContent).not.toContain(dict['competitions.bulkMembersLabel']);
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(registerEntry).toHaveBeenCalled());
    expect(bulkAddRoster).not.toHaveBeenCalled();
  });

  it('選全隊一鍵：bulkAddRoster 用全部成員 uid、source bulk-club', async () => {
    const members = [bm('u1', '小明'), bm('u2', '阿花', 'staff')];
    const port = makeUnits({ members });
    const { env: e, registerEntry, bulkAddRoster } = setup(port);
    bulkAddRoster.mockResolvedValueOnce({
      cid: 'cup',
      enId: 'en_AAAAAAAAAAAAAAAAAAAA',
      mode: 'bulk',
      added: members.map((m, i) => ({ uid: m.uid, plId: `pl${i}`, number: i + 1 })),
      skipped: [],
    });
    mount(e);
    await openSheet();
    await waitFor(() => expect(port.members).toHaveBeenCalledWith('club_a'));
    pickAll();
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(bulkAddRoster).toHaveBeenCalledWith({
      cid: 'cup',
      enId: 'en_AAAAAAAAAAAAAAAAAAAA',
      uids: ['u1', 'u2'],
      source: 'bulk-club',
      privacyAck: true,
    }));
    expect(registerEntry).toHaveBeenCalledTimes(1);
  });

  it('小組報名：source bulk-group，uids 只含 memberUids、members 只讀一次', async () => {
    const port = makeUnits({
      members: [bm('u1', '小明'), bm('u2', '阿花', 'staff'), bm('u3', '阿華')],
      subgroups: [{ id: 'sg01', gen: 5, name: 'A 隊', memberUids: ['u1', 'u3'] }],
    });
    const { env: e, bulkAddRoster } = setup(port);
    bulkAddRoster.mockResolvedValueOnce({
      cid: 'cup',
      enId: 'en_AAAAAAAAAAAAAAAAAAAA',
      mode: 'bulk',
      added: [{ uid: 'u1', plId: 'p1', number: 1 }, { uid: 'u3', plId: 'p3', number: 2 }],
      skipped: [],
    });
    mount(e);
    await openSheet();
    fireEvent.click(await screen.findByRole('radio', { name: '以小組報名' }));
    await waitFor(() => expect(port.members).toHaveBeenCalledTimes(1));
    pickAll(true);
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(bulkAddRoster).toHaveBeenCalledWith(expect.objectContaining({
      source: 'bulk-group',
      uids: ['u1', 'u3'],
    })));
    expect(port.members).toHaveBeenCalledTimes(1);
  });

  it('前端預檢超額：不呼叫 registerEntry、不呼叫 bulkAddRoster，畫面有超額提示與「改為手動勾選」', async () => {
    const members = Array.from({ length: 25 }, (_, i) => bm(`u${i + 1}`, `m${i + 1}`));
    const port = makeUnits({ members });
    const { env: e, registerEntry, bulkAddRoster } = setup(port);
    mount(e);
    await openSheet();
    await waitFor(() => expect(port.members).toHaveBeenCalledWith('club_a'));
    pickAll();
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(sheet().textContent).toContain('超過上限 12 人'));
    expect(registerEntry).not.toHaveBeenCalled();
    expect(bulkAddRoster).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: dict['competitions.bulkSwitchToManual']! }));
    await waitFor(() => expect(document.querySelectorAll('.d2-panel').length).toBeGreaterThan(1));
  });

  it('手動勾選：picked 保留兩次送出，切換回全部時清空', async () => {
    const members = [bm('u1', '小明'), bm('u2', '阿花'), bm('u3', '阿華')];
    const port = makeUnits({ members });
    const { env: e, registerEntry, bulkAddRoster } = setup(port);
    bulkAddRoster.mockResolvedValueOnce({
      cid: 'cup',
      enId: 'en_AAAAAAAAAAAAAAAAAAAA',
      mode: 'manual',
      added: [{ uid: 'u1', plId: 'p1', number: 1 }, { uid: 'u2', plId: 'p2', number: 2 }],
      skipped: [],
    });
    mount(e);
    await openSheet();
    await waitFor(() => expect(port.members).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('radio', { name: dict['competitions.bulkModeManual']! }));
    fireEvent.click(screen.getByRole('button', PICK_ROW));
    fireEvent.click(await screen.findByRole('checkbox', { name: '小明' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '阿花' }));
    fireEvent.click(screen.getAllByRole('button', { name: '送出' })[0]!);
    // 回到報隊彈窗，header 顯示已勾 2 人
    await waitFor(() => expect(sheet().textContent).toContain('已勾 2 人'));
    // 切回「只報隊」再切回手動：勾選被清空（入口顯示「未勾選」）
    fireEvent.click(screen.getByRole('radio', { name: dict['competitions.bulkModeNone']! }));
    fireEvent.click(screen.getByRole('radio', { name: dict['competitions.bulkModeManual']! }));
    await waitFor(() => expect(sheet().textContent).toContain(dict['competitions.bulkPickNone']!));
    expect(registerEntry).not.toHaveBeenCalled();
    // 再勾 2 人送出：報隊一次、bulkAddRoster 用 manual-pick 與勾的人
    fireEvent.click(screen.getByRole('button', PICK_ROW));
    fireEvent.click(await screen.findByRole('checkbox', { name: '小明' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '阿花' }));
    fireEvent.click(screen.getAllByRole('button', { name: '送出' })[0]!);
    await waitFor(() => expect(sheet().textContent).toContain('已勾 2 人'));
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(bulkAddRoster).toHaveBeenCalledWith(expect.objectContaining({
      source: 'manual-pick',
      uids: ['u1', 'u2'],
    })));
    expect(registerEntry).toHaveBeenCalledTimes(1);
  });

  it('結果畫面五類分群、依序，沒有 uid，點完成才 onDone', async () => {
    const members = [bm('u1', '小明'), bm('u2', '阿花'), bm('u3', '阿華'), bm('u4', '阿美'), bm('u5', '阿勇'), bm('u6', '阿良')];
    const port = makeUnits({ members });
    const { env: e, bulkAddRoster } = setup(port);
    bulkAddRoster.mockResolvedValueOnce({
      cid: 'cup',
      enId: 'en_AAAAAAAAAAAAAAAAAAAA',
      mode: 'bulk',
      added: [{ uid: 'u1', plId: 'p1', number: 1 }],
      skipped: [
        { uid: 'u2', reason: 'NEEDS_PROXY' },
        { uid: 'u3', reason: 'ALREADY_IN_ROSTER' },
        { uid: 'u4', reason: 'NOT_MEMBER' },
        { uid: 'u5', reason: 'SELF_LEFT' },
        { uid: 'u6', reason: 'ROSTER_FULL' },
      ],
    });
    mount(e);
    await openSheet();
    await waitFor(() => expect(port.members).toHaveBeenCalled());
    pickAll();
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(sheet().textContent).toContain('小明'));
    const text = sheet().textContent ?? '';
    expect(text).not.toMatch(/u1|u2|u3|u4|u5|u6/);
    expect(text).toContain('阿花');
    expect(text).toContain('阿華');
    expect(text).toContain('阿美');
    expect(text).toContain('阿勇');
    expect(text).toContain('阿良');
    expect(text).toContain(dict['competitions.bulkNeedsProxyHint']!);
    // 舊後端回應（前後端分開上線的相容）：每類一個區塊，標題含人數、名字是獨立標籤；本人退出自成一組
    const groups = [...sheet().querySelectorAll('[data-bulk-group]')].map((n) => n.getAttribute('data-bulk-group'));
    expect(groups).toEqual(['added', 'needsProxy', 'inOther', 'selfLeft', 'notMember', 'full']);
    expect(sheet().querySelector('[data-bulk-group="needsProxy"] .cps-br__h')!.textContent).toBe('需要代填（1）');
    expect([...sheet().querySelectorAll('[data-bulk-group="added"] .cps-br__n')].map((n) => n.textContent)).toEqual(['小明']);
    fireEvent.click(screen.getByRole('button', { name: dict['competitions.bulkDone']! }));
    await waitFor(() => expect(document.querySelector('.d2-panel')).toBeFalsy());
  });

  it('新後端：已加入需留意逐人寫原因與改善方式；沒加入的每組都寫原因與改善方式；不顯示 uid', async () => {
    const members = [bm('u1', '小明'), bm('u2', '阿花'), bm('u3', '阿華'), bm('u4', '阿美'), bm('u5', '阿勇')];
    const port = makeUnits({ members });
    const { env: e, bulkAddRoster } = setup(port);
    bulkAddRoster.mockResolvedValueOnce({
      cid: 'cup',
      enId: 'en_AAAAAAAAAAAAAAAAAAAA',
      mode: 'bulk',
      added: [
        { uid: 'u1', plId: 'p1', number: 1, attn: [] },
        { uid: 'u2', plId: 'p2', number: 2, attn: ['minor'] },
        { uid: 'u3', plId: 'p3', number: 3, attn: ['birthdayMissing'] },
      ],
      skipped: [
        { uid: 'u4', reason: 'NOT_MEMBER', detail: 'NOT_CLUB_MEMBER' },
        { uid: 'u5', reason: 'NOT_MEMBER', detail: 'ACCOUNT_UNAVAILABLE' },
      ],
    });
    mount(e);
    await openSheet();
    await waitFor(() => expect(port.members).toHaveBeenCalled());
    pickAll();
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(sheet().textContent).toContain('小明'));
    const text = sheet().textContent ?? '';
    expect(text).not.toMatch(/u[1-5]/);
    const groups = [...sheet().querySelectorAll('[data-bulk-group]')].map((n) => n.getAttribute('data-bulk-group'));
    expect(groups).toEqual(['added', 'attention', 'notClub', 'unavailable']);
    const attention = sheet().querySelector('[data-bulk-group="attention"]')!.textContent ?? '';
    expect(attention).toContain('阿花');
    expect(attention).toContain(dict['competitions.bulkAttnMinor']!);
    expect(attention).toContain(dict['competitions.bulkAttnFixMinor']!);
    expect(attention).toContain(dict['competitions.bulkAttnFixBirthday']!);
    expect(sheet().querySelector('[data-bulk-group="notClub"]')!.textContent).toContain(dict['competitions.bulkFixNotClub']!);
    expect(sheet().querySelector('[data-bulk-group="unavailable"]')!.textContent).toContain(dict['competitions.bulkWhyUnavailable']!);
  });

  it('結果畫面：只有「需要代填」時只出一個區塊，按「去代為新增」關彈窗並導到該報隊的代為新增頁', async () => {
    const members = [bm('u1', '小明'), bm('u2', '阿花')];
    const port = makeUnits({ members });
    const { env: e, bulkAddRoster } = setup(port);
    bulkAddRoster.mockResolvedValueOnce({
      cid: 'cup',
      enId: 'en_AAAAAAAAAAAAAAAAAAAA',
      mode: 'bulk',
      added: [],
      skipped: [{ uid: 'u2', reason: 'NEEDS_PROXY' }],
    });
    mount(e);
    await openSheet();
    await waitFor(() => expect(port.members).toHaveBeenCalled());
    pickAll();
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(sheet().querySelector('[data-bulk-group]')).toBeTruthy());
    expect(sheet().querySelectorAll('[data-bulk-group]')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: dict['competitions.bulkGoProxy']! }));
    await waitFor(() => expect(location.pathname).toMatch(/\/entries\/en_[A-Za-z]+\/add$/));
  });

  it('ROSTER_FULL：顯示超額與改手動；改手動後 bulkAddRoster 用原 enId、registerEntry 不再呼叫', async () => {
    const members = [bm('u1', '小明'), bm('u2', '阿花'), bm('u3', '阿華'), bm('u4', '阿美'), bm('u5', '阿勇'), bm('u6', '阿良')];
    const port = makeUnits({ members });
    const { env: e, registerEntry, bulkAddRoster } = setup(port);
    bulkAddRoster.mockRejectedValueOnce(new CpCallError('ROSTER_FULL', { max: 5, requested: 6 }));
    mount(e);
    await openSheet();
    await waitFor(() => expect(port.members).toHaveBeenCalled());
    pickAll();
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(sheet().textContent).toContain('超過上限 5 人'));
    expect(registerEntry).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: dict['competitions.bulkSwitchToManual']! }));
    fireEvent.click(await screen.findByRole('checkbox', { name: '小明' }));
    bulkAddRoster.mockResolvedValueOnce({
      cid: 'cup', enId: 'en_AAAAAAAAAAAAAAAAAAAA', mode: 'manual',
      added: [{ uid: 'u1', plId: 'p1', number: 1 }], skipped: [],
    });
    fireEvent.click(screen.getAllByRole('button', { name: '送出' })[0]!);
    await waitFor(() => expect(bulkAddRoster).toHaveBeenCalledTimes(2));
    expect(registerEntry).toHaveBeenCalledTimes(1);
    const secondCall = bulkAddRoster.mock.calls[1]?.[0] as { source: string; enId: string };
    expect(secondCall.source).toBe('manual-pick');
    expect(secondCall.enId).toBe('en_AAAAAAAAAAAAAAAAAAAA');
  });

  it('背號第三階段：added 背號是 null（沒有俱樂部背號）也算加入成功，直接完成、不再有背號用完提示', async () => {
    const members = [bm('u1', '小明'), bm('u2', '阿花')];
    const port = makeUnits({ members });
    const { env: e, bulkAddRoster } = setup(port);
    bulkAddRoster.mockResolvedValueOnce({
      cid: 'cup', enId: 'en_AAAAAAAAAAAAAAAAAAAA', mode: 'bulk',
      added: [{ uid: 'u1', plId: 'p1', number: 7 }, { uid: 'u2', plId: 'p2', number: null }],
      skipped: [],
    });
    mount(e);
    await openSheet();
    await waitFor(() => expect(port.members).toHaveBeenCalled());
    pickAll();
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(bulkAddRoster).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.querySelector('.d2-panel')).toBeNull());
    expect(document.body.textContent).not.toContain('無可用背號');
    expect(dict['competitions.bulkNumberExhausted']).toBeUndefined();
    expect(dict['competitions.reason.NUMBER_EXHAUSTED']).toBeUndefined();
  });

  it('MAIN_DB_UNAVAILABLE：重試只呼叫 bulk、取消呼叫 withdraw 後關閉', async () => {
    const port = makeUnits({ members: [bm('u1', '小明')] });
    const { env: e, registerEntry, bulkAddRoster, withdrawEntry } = setup(port);
    bulkAddRoster.mockRejectedValueOnce(new CpCallError('MAIN_DB_UNAVAILABLE', {}));
    mount(e);
    await openSheet();
    await waitFor(() => expect(port.members).toHaveBeenCalled());
    pickAll();
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(sheet().textContent).toContain(dict['competitions.bulkRetry']!));
    expect(registerEntry).toHaveBeenCalledTimes(1);
    bulkAddRoster.mockResolvedValueOnce({
      cid: 'cup', enId: 'en_AAAAAAAAAAAAAAAAAAAA', mode: 'bulk',
      added: [{ uid: 'u1', plId: 'p1', number: 1 }], skipped: [],
    });
    fireEvent.click(screen.getByRole('button', { name: dict['competitions.bulkRetry']! }));
    await waitFor(() => expect(bulkAddRoster).toHaveBeenCalledTimes(2));
    expect(registerEntry).toHaveBeenCalledTimes(1);
    // withdraw 分支不在此斷言（第一個錯誤後已不存在 MAIN_DB 的兩個按鈕一起存在的情境，改用另一案例）
    expect(withdrawEntry).not.toHaveBeenCalled();
  });

  it('MAIN_DB_UNAVAILABLE：取消本次報名會呼叫 withdraw 後關閉', async () => {
    const port = makeUnits({ members: [bm('u1', '小明')] });
    const { env: e, bulkAddRoster, withdrawEntry } = setup(port);
    bulkAddRoster.mockRejectedValueOnce(new CpCallError('MAIN_DB_UNAVAILABLE', {}));
    mount(e);
    await openSheet();
    await waitFor(() => expect(port.members).toHaveBeenCalled());
    pickAll();
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(sheet().textContent).toContain(dict['competitions.bulkCancelEntry']!));
    // 先出確認框；按「取消」不撤回、彈窗維持
    fireEvent.click(screen.getByRole('button', { name: dict['competitions.bulkCancelEntry']! }));
    await waitFor(() => expect(document.getElementById('app-confirm-modal')).toBeTruthy());
    expect(document.getElementById('app-confirm-modal')!.textContent).toContain(dict['competitions.bulkCancelAsk']!);
    fireEvent.click(document.getElementById('app-confirm-cancel')!);
    await waitFor(() => expect(document.getElementById('app-confirm-modal')).toBeFalsy());
    expect(withdrawEntry).not.toHaveBeenCalled();
    expect(document.querySelector('.d2-panel')).toBeTruthy();
    // 再按一次、確定才撤回
    fireEvent.click(screen.getByRole('button', { name: dict['competitions.bulkCancelEntry']! }));
    await waitFor(() => expect(document.getElementById('app-confirm-ok')).toBeTruthy());
    fireEvent.click(document.getElementById('app-confirm-ok')!);
    await waitFor(() => expect(withdrawEntry).toHaveBeenCalledWith({ cid: 'cup', enId: 'en_AAAAAAAAAAAAAAAAAAAA' }));
    await waitFor(() => expect(document.querySelector('.d2-panel')).toBeFalsy());
  });

  it('UNKNOWN_ACTION：顯示「功能建置中，請稍後再試」、送出鈕停用', async () => {
    const port = makeUnits({ members: [bm('u1', '小明')] });
    const { env: e, bulkAddRoster } = setup(port);
    bulkAddRoster.mockRejectedValueOnce(new CpCallError('UNKNOWN_ACTION', {}));
    mount(e);
    await openSheet();
    await waitFor(() => expect(port.members).toHaveBeenCalled());
    pickAll();
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(sheet().textContent).toContain(dict['competitions.bulkBackendOffline']!));
    const submitBtn = screen.getByRole('button', { name: '送出報名' }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);
  });

  it('成員讀取失敗：全隊與手動停用、可重試；仍可只報隊送出（站長決定、Opus 審 P2）', async () => {
    let calls = 0;
    const port = makeUnits({
      members: () => (++calls === 1
        ? Promise.reject(new Error('offline'))
        : Promise.resolve([bm('u1', '小明')])),
    });
    const { env: e, registerEntry, bulkAddRoster } = setup(port);
    mount(e);
    await openSheet();
    await waitFor(() => expect(sheet().textContent).toContain(dict['competitions.bulkMembersUnavailable']!));
    // 失敗時標題不帶人數；全隊與手動停用，只報隊可選
    const all = screen.getByRole('radio', { name: '全隊' }) as HTMLInputElement;
    expect(all.disabled).toBe(true);
    expect((screen.getByRole('radio', { name: dict['competitions.bulkModeManual']! }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('radio', { name: dict['competitions.bulkModeNone']! }) as HTMLInputElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: '送出報名' }) as HTMLButtonElement).disabled).toBe(false);
    // 重試成功後可改選全隊並送出
    fireEvent.click(screen.getByRole('button', { name: dict['competitions.bulkRetry']! }));
    await waitFor(() => expect((screen.getByRole('radio', { name: '全隊 1 人' }) as HTMLInputElement).disabled).toBe(false));
    expect(registerEntry).not.toHaveBeenCalled();
    pickAll();
    bulkAddRoster.mockResolvedValueOnce({
      cid: 'cup', enId: 'en_AAAAAAAAAAAAAAAAAAAA', mode: 'bulk',
      added: [{ uid: 'u1', plId: 'p1', number: 1 }], skipped: [],
    });
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(bulkAddRoster).toHaveBeenCalledTimes(1));
  });

  it('成員讀取失敗（回 null）：直接送出＝只報隊，registerEntry 一次、不呼叫 bulkAddRoster', async () => {
    const port = makeUnits({ members: null });
    port.members = vi.fn(async () => null);
    const { env: e, registerEntry, bulkAddRoster } = setup(port);
    mount(e);
    await openSheet();
    await waitFor(() => expect(sheet().textContent).toContain(dict['competitions.bulkMembersUnavailable']!));
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(registerEntry).toHaveBeenCalledTimes(1));
    expect(bulkAddRoster).not.toHaveBeenCalled();
  });

  it('預設只報隊：三個選項、全隊附人數；送出只呼叫 registerEntry、不呼叫 bulkAddRoster', async () => {
    const port = makeUnits({ members: [bm('u1', '小明'), bm('u2', '阿花')] });
    const { env: e, registerEntry, bulkAddRoster } = setup(port);
    mount(e);
    await openSheet();
    await waitFor(() => expect(port.members).toHaveBeenCalled());
    await screen.findByRole('radio', { name: '全隊 2 人' });
    expect((screen.getByRole('radio', { name: dict['competitions.bulkModeNone']! }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('radio', { name: dict['competitions.bulkModeManual']! }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(registerEntry).toHaveBeenCalledTimes(1));
    expect(bulkAddRoster).not.toHaveBeenCalled();
  });

  it('小組模式：分段標題是「全組 N 人」', async () => {
    const port = makeUnits({
      members: [bm('u1', '小明'), bm('u2', '阿花'), bm('u3', '阿華')],
      subgroups: [{ id: 'sg01', gen: 5, name: 'A 隊', memberUids: ['u1', 'u3'] }],
    });
    const { env: e } = setup(port);
    mount(e);
    await openSheet();
    fireEvent.click(await screen.findByRole('radio', { name: '以小組報名' }));
    await screen.findByRole('radio', { name: '全組 2 人' });
  });

  it('手動勾選時 ROSTER_FULL：顯示報隊名額已滿，不叫人「改為手動勾選」', async () => {
    const members = [bm('u1', '小明'), bm('u2', '阿花')];
    const port = makeUnits({ members });
    const { env: e, bulkAddRoster } = setup(port);
    bulkAddRoster.mockRejectedValueOnce(new CpCallError('ROSTER_FULL', { max: 5, requested: 2 }));
    mount(e);
    await openSheet();
    await waitFor(() => expect(port.members).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('radio', { name: dict['competitions.bulkModeManual']! }));
    fireEvent.click(screen.getByRole('button', PICK_ROW));
    fireEvent.click(await screen.findByRole('checkbox', { name: '小明' }));
    fireEvent.click(screen.getAllByRole('button', { name: '送出' })[0]!);
    await waitFor(() => expect(sheet().textContent).toContain('報隊')) ;
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(sheet().textContent).toContain(dict['competitions.bulkManualFull']!));
    expect(sheet().textContent).not.toContain(dict['competitions.bulkSwitchToManual']!);
    expect(sheet().textContent).not.toContain('超過上限');
  });

  it('報隊建好後（bulk 失敗）：俱樂部／小組／組別鎖住不能再改', async () => {
    const port = makeUnits({
      members: [bm('u1', '小明'), bm('u2', '阿花')],
      subgroups: [{ id: 'sg01', gen: 5, name: 'A 隊', memberUids: ['u1'] }],
    });
    const { env: e, bulkAddRoster } = setup(port);
    bulkAddRoster.mockRejectedValueOnce(new CpCallError('INTERNAL_X', {}));
    mount(e);
    await openSheet();
    fireEvent.click(await screen.findByRole('radio', { name: '以小組報名' }));
    await waitFor(() => expect(port.members).toHaveBeenCalled());
    const radios = () => Array.from(sheet().querySelectorAll<HTMLInputElement>('input[type="radio"]'));
    const lockedNames = ['以俱樂部報名', '以小組報名', '成人組', 'U12'];
    for (const name of lockedNames) {
      expect(screen.getByRole('radio', { name }).hasAttribute('disabled'), name).toBe(false);
    }
    pickAll(true);
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(bulkAddRoster).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(sheet().querySelector('[role="alert"]')).toBeTruthy());
    for (const name of lockedNames) {
      expect((screen.getByRole('radio', { name }) as HTMLInputElement).disabled, name).toBe(true);
    }
    // 子群組下拉（combobox／select）也鎖住；報名成員三個選項沒有被鎖
    expect(radios().filter((r) => !r.disabled).length).toBeGreaterThanOrEqual(3);
    const selects = Array.from(sheet().querySelectorAll<HTMLElement>('select, [role="combobox"], button[aria-haspopup]'));
    for (const el of selects) {
      expect(el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true', el.outerHTML.slice(0, 80)).toBe(true);
    }
  });

  it('報隊建好後按「取消」或標題列關閉：走 onDone（頁面重讀並提示），沒建好就只是關閉', async () => {
    const port = makeUnits({ members: [bm('u1', '小明')] });
    const { env: e, bulkAddRoster } = setup(port);
    bulkAddRoster.mockRejectedValueOnce(new CpCallError('INTERNAL_X', {}));
    mount(e);
    await openSheet();
    await waitFor(() => expect(port.members).toHaveBeenCalled());
    // 還沒報隊：取消只關閉，沒有「報名成功」提示
    fireEvent.click(screen.getByRole('button', { name: dict['competitions.cancel']! }));
    await waitFor(() => expect(document.querySelector('.d2-panel')).toBeFalsy());
    // onDone 會讓頁面重讀；測試環境的重讀讀不到賽事，畫面換成「找不到」，拿它當 onDone 有沒有被呼叫的訊號。
    expect(document.body.textContent).not.toContain('找不到這場賽事');
    // 重開、報隊後 bulk 失敗，再按取消：視同報名完成，頁面收到 onDone
    await openSheet();
    await waitFor(() => expect(port.members).toHaveBeenCalled());
    pickAll();
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(bulkAddRoster).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(sheet().querySelector('[role="alert"]')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: dict['competitions.cancel']! }));
    await waitFor(() => expect(document.querySelector('.d2-panel')).toBeFalsy());
    await waitFor(() => expect(document.body.textContent).toContain('找不到這場賽事'));
  });

  it('手動模式勾 0 人：只報隊、不呼叫 bulkAddRoster', async () => {
    const port = makeUnits({ members: [bm('u1', '小明')] });
    const { env: e, registerEntry, bulkAddRoster } = setup(port);
    mount(e);
    await openSheet();
    await waitFor(() => expect(port.members).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('radio', { name: dict['competitions.bulkModeManual']! }));
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(registerEntry).toHaveBeenCalled());
    expect(bulkAddRoster).not.toHaveBeenCalled();
  });

  it('全隊一鍵但成員名單是空的：只報隊、不送空 uids 給 bulkAddRoster', async () => {
    const port = makeUnits({ members: [] });
    const { env: e, registerEntry, bulkAddRoster } = setup(port);
    mount(e);
    await openSheet();
    await waitFor(() => expect(port.members).toHaveBeenCalled());
    pickAll();
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(registerEntry).toHaveBeenCalled());
    expect(bulkAddRoster).not.toHaveBeenCalled();
  });

  it('bulkAddRoster 一般失敗後再按送出報名：沿用同一個 enId，不重新報隊', async () => {
    const members = [bm('u1', '小明'), bm('u2', '阿花')];
    const port = makeUnits({ members });
    const { env: e, registerEntry, bulkAddRoster } = setup(port);
    bulkAddRoster.mockRejectedValueOnce(new CpCallError('INTERNAL_X', {}));
    mount(e);
    await openSheet();
    await waitFor(() => expect(port.members).toHaveBeenCalled());
    pickAll();
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(bulkAddRoster).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(sheet().querySelector('[role="alert"]')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(bulkAddRoster).toHaveBeenCalledTimes(2));
    expect(registerEntry).toHaveBeenCalledTimes(1);
    expect(bulkAddRoster.mock.calls[1]?.[0]).toMatchObject({ enId: 'en_AAAAAAAAAAAAAAAAAAAA', source: 'bulk-club', uids: ['u1', 'u2'] });
  });

  it('手動超過 100 人：bulkAddRoster 被呼叫 2 次（100＋1）', async () => {
    const members = Array.from({ length: 101 }, (_, i) => bm(`u${i + 1}`, `m${i + 1}`));
    const port = makeUnits({ members });
    const { env: e, bulkAddRoster } = setup(port);
    bulkAddRoster.mockImplementation(async (input: unknown) => {
      const { uids } = input as { uids: string[] };
      return {
        cid: 'cup', enId: 'en_AAAAAAAAAAAAAAAAAAAA', mode: 'manual' as const,
        added: uids.map((uid, i) => ({ uid, plId: `p${i}`, number: i + 1 })),
        skipped: [],
      };
    });
    mount(e);
    await openSheet();
    await waitFor(() => expect(port.members).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('radio', { name: dict['competitions.bulkModeManual']! }));
    fireEvent.click(screen.getByRole('button', PICK_ROW));
    await screen.findAllByRole('checkbox');
    fireEvent.click(screen.getByRole('checkbox', { name: '全選（101 人）' }));
    // 點 picker 的 submit（第二顆 submit）
    fireEvent.click(screen.getAllByRole('button', { name: '送出' })[0]!);
    await waitFor(() => expect(sheet().textContent).toContain('已勾'));
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(bulkAddRoster).toHaveBeenCalledTimes(2));
    const first = bulkAddRoster.mock.calls[0]?.[0] as { uids: string[] };
    const second = bulkAddRoster.mock.calls[1]?.[0] as { uids: string[] };
    expect(first.uids.length).toBe(100);
    expect(second.uids.length).toBe(1);
  });
});
