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

afterEach(() => { cleanup(); });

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

  it('預設全隊一鍵：bulkAddRoster 用全部成員 uid、source bulk-club', async () => {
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
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(sheet().textContent).toContain('超過本組可報名上限'));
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
    fireEvent.click(screen.getByRole('button', { name: dict['competitions.bulkManualTitle']! }));
    const checkboxes = await screen.findAllByRole('checkbox');
    fireEvent.click(checkboxes[0]!);
    fireEvent.click(checkboxes[1]!);
    fireEvent.click(screen.getAllByRole('button', { name: '送出' })[0]!);
    // 回到報隊彈窗，header 顯示已勾 2 人
    await waitFor(() => expect(sheet().textContent).toContain('已勾 2 人'));
    // 切回「全部帶入」再切回手動：勾選被清空
    fireEvent.click(screen.getByRole('radio', { name: dict['competitions.bulkClubAll']! }));
    fireEvent.click(screen.getByRole('radio', { name: dict['competitions.bulkModeManual']! }));
    await waitFor(() => expect(sheet().textContent).toContain('已勾 0 人'));
    expect(registerEntry).not.toHaveBeenCalled();
    // 再勾 2 人送出：報隊一次、bulkAddRoster 用 manual-pick 與勾的人
    fireEvent.click(screen.getByRole('button', { name: dict['competitions.bulkManualTitle']! }));
    const again = await screen.findAllByRole('checkbox');
    fireEvent.click(again[0]!);
    fireEvent.click(again[1]!);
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
    fireEvent.click(screen.getByRole('button', { name: dict['competitions.bulkDone']! }));
    await waitFor(() => expect(document.querySelector('.d2-panel')).toBeFalsy());
  });

  it('ROSTER_FULL：顯示超額與改手動；改手動後 bulkAddRoster 用原 enId、registerEntry 不再呼叫', async () => {
    const members = [bm('u1', '小明'), bm('u2', '阿花'), bm('u3', '阿華'), bm('u4', '阿美'), bm('u5', '阿勇'), bm('u6', '阿良')];
    const port = makeUnits({ members });
    const { env: e, registerEntry, bulkAddRoster } = setup(port);
    bulkAddRoster.mockRejectedValueOnce(new CpCallError('ROSTER_FULL', { max: 5, requested: 6 }));
    mount(e);
    await openSheet();
    await waitFor(() => expect(port.members).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(sheet().textContent).toContain('超過本組可報名上限'));
    expect(registerEntry).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: dict['competitions.bulkSwitchToManual']! }));
    const checkboxes = await screen.findAllByRole('checkbox');
    fireEvent.click(checkboxes[0]!);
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

  it('NUMBER_EXHAUSTED：顯示「無可用背號，請洽主辦」、送出鈕停用', async () => {
    const port = makeUnits({ members: [bm('u1', '小明')] });
    const { env: e, bulkAddRoster } = setup(port);
    bulkAddRoster.mockRejectedValueOnce(new CpCallError('NUMBER_EXHAUSTED', {}));
    mount(e);
    await openSheet();
    await waitFor(() => expect(port.members).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(sheet().textContent).toContain(dict['competitions.bulkNumberExhausted']!));
    const submitBtn = screen.getByRole('button', { name: '送出報名' }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);
  });

  it('MAIN_DB_UNAVAILABLE：重試只呼叫 bulk、取消呼叫 withdraw 後關閉', async () => {
    const port = makeUnits({ members: [bm('u1', '小明')] });
    const { env: e, registerEntry, bulkAddRoster, withdrawEntry } = setup(port);
    bulkAddRoster.mockRejectedValueOnce(new CpCallError('MAIN_DB_UNAVAILABLE', {}));
    mount(e);
    await openSheet();
    await waitFor(() => expect(port.members).toHaveBeenCalled());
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
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(sheet().textContent).toContain(dict['competitions.bulkCancelEntry']!));
    fireEvent.click(screen.getByRole('button', { name: dict['competitions.bulkCancelEntry']! }));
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
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(sheet().textContent).toContain(dict['competitions.bulkBackendOffline']!));
    const submitBtn = screen.getByRole('button', { name: '送出報名' }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);
  });

  it('成員讀取失敗：顯示錯誤與重試；重試成功後可送出；失敗期間停用', async () => {
    let calls = 0;
    const port = makeUnits({
      members: () => (++calls === 1
        ? Promise.reject(new Error('offline'))
        : Promise.resolve([bm('u1', '小明')])),
    });
    const { env: e, bulkAddRoster } = setup(port);
    mount(e);
    await openSheet();
    await waitFor(() => expect(sheet().textContent).toContain(dict['competitions.bulkMembersUnavailable']!));
    expect((screen.getByRole('button', { name: '送出報名' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: dict['competitions.bulkRetry']! }));
    await waitFor(() => expect((screen.getByRole('button', { name: '送出報名' }) as HTMLButtonElement).disabled).toBe(false));
    bulkAddRoster.mockResolvedValueOnce({
      cid: 'cup', enId: 'en_AAAAAAAAAAAAAAAAAAAA', mode: 'bulk',
      added: [{ uid: 'u1', plId: 'p1', number: 1 }], skipped: [],
    });
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(bulkAddRoster).toHaveBeenCalledTimes(1));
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
    fireEvent.click(screen.getByRole('button', { name: dict['competitions.bulkManualTitle']! }));
    await screen.findAllByRole('checkbox');
    fireEvent.click(screen.getByText(dict['competitions.bulkSelectAll']!));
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
