// 俱樂部小組第三段：詳情頁「報隊」彈窗的以小組報名（有小組／沒有小組、教練只看自己的小組、錯誤碼、隊名預覽）。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { beforeEach, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const tallied = vi.hoisted(() => [] as string[]);
vi.mock('@/core/tally', async (original) => ({
  ...(await original<typeof import('@/core/tally')>()),
  tally: (key: string) => { tallied.push(key); },
}));
beforeEach(() => { tallied.length = 0; });
import coreZh from '@/i18n/messages/zh-TW.json';
import { CpCallError } from '../data/cp-callables';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import type { EntryUnitsPort, RegisterSubgroup } from '../data/entry-units';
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

// 教練以小組報名的總開關（顧問 §3.1199）：預設跟正式一樣關閉，教練相關案例自己打開。
const flag = vi.hoisted(() => ({ coach: false }));
vi.mock('../data/entry-units', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/entry-units')>();
  return {
    ...actual,
    get COACH_SUBGROUP_ENTRY_ENABLED() { return flag.coach; },
  };
});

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

afterEach(() => { cleanup(); flag.coach = false; });

const G = (id: string, gen: number, name: string, memberUids: string[] = []): RegisterSubgroup => ({ id, gen, name, memberUids });

function units(groups: Record<string, RegisterSubgroup[] | Error>, coach: { id: string; name: string }[] = []) {
  const port = {
    coachClubs: vi.fn(async () => coach),
    subgroups: vi.fn(async (teamId: string) => {
      const value = groups[teamId] ?? [];
      if (value instanceof Error) throw value;
      return value;
    }),
  } satisfies EntryUnitsPort;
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

function env(port: EntryUnitsPort, actor = repActor, register = vi.fn(async () => ({}))) {
  const actions = { ...idleActions(), registerEntry: register };
  return { env: { ...screenEnv('detail-rep', actions), actor, entryUnits: port } as CpInjectedEnv, register };
}

const sheet = () => document.querySelector('.d2-panel') as HTMLElement;

describe('報隊彈窗：以小組報名', () => {
  it('代表、俱樂部沒有小組：畫面跟原本一樣（沒有方式切換、小組、隊名），送出只有 cid、dvId、teamId', async () => {
    const port = units({ club_a: [] });
    const { env: e, register } = env(port);
    mount(e);
    fireEvent.click(screen.getByRole('button', { name: '報隊' }));
    await waitFor(() => expect(port.subgroups).toHaveBeenCalledWith('club_a'));
    await Promise.resolve();
    expect(sheet().textContent).not.toContain('報名方式');
    expect(sheet().textContent).not.toContain('隊名');
    expect(screen.queryByRole('combobox', { name: '小組' })).toBeNull();
    expect(screen.queryByRole('radio', { name: '以小組報名' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(register).toHaveBeenCalledWith({ cid: 'cup', dvId: 'dv_adult', teamId: 'club_a' }));
    expect(tallied).toEqual(['fl_cp_entry_2', 'fl_cp_entry_3', 'fl_cp_entry_4']);
  });

  it('代表、小組讀取失敗：不擋俱樂部報名，畫面維持原樣', async () => {
    const port = units({ club_a: new Error('denied') });
    const { env: e } = env(port);
    mount(e);
    fireEvent.click(screen.getByRole('button', { name: '報隊' }));
    await waitFor(() => expect(port.subgroups).toHaveBeenCalled());
    expect(screen.queryByRole('radio', { name: '以小組報名' })).toBeNull();
    expect(sheet().textContent).not.toContain('讀取小組失敗');
  });

  it('代表、有小組：可切換方式，選小組後送 subgroupId＋subgroupGen、不送 teamName，隊名預覽是「俱樂部名 小組名」', async () => {
    const port = units({ club_a: [G('sg01', 1700000000001, 'A 隊'), G('sg02', 1700000000002, 'B 隊'), G('sg03', 0, '壞世代')] });
    const { env: e, register } = env(port);
    mount(e);
    fireEvent.click(screen.getByRole('button', { name: '報隊' }));
    const groupRadio = await screen.findByRole('radio', { name: '以小組報名' });
    expect((screen.getByRole('radio', { name: '以俱樂部報名' }) as HTMLInputElement).checked).toBe(true);
    expect(sheet().querySelector('[data-cp-entry-name]')?.textContent).toBe('隊名：示範隊A');
    // 隊名預覽最多兩行（顧問 §3.1197）：-webkit-line-clamp＋max-height 後備
    const clamp = (sheet().querySelector('[data-cp-entry-name]') as HTMLElement).getAttribute('style') ?? '';
    expect(clamp).toMatch(/-webkit-line-clamp: ?2/);
    expect(clamp).toMatch(/max-height: ?40px/);
    fireEvent.click(groupRadio);
    const select = screen.getByRole('combobox', { name: '小組' }) as HTMLSelectElement;
    expect([...select.options].map((o) => o.label)).toEqual(['請選擇小組', 'A 隊', 'B 隊']);
    // 兩個以上不預選：直接送出顯示必填
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    expect(register).not.toHaveBeenCalled();
    expect(sheet().textContent).toContain('還有必填項目沒填');
    // BottomSheet 在 portal 裡，fireEvent.change 會被改送成 input；照 flows.test 的做法直接發原生 change。
    select.value = 'sg02';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => expect(sheet().querySelector('[data-cp-entry-name]')?.textContent).toBe('隊名：示範隊A B 隊'));
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(register).toHaveBeenCalledWith({
      cid: 'cup', dvId: 'dv_adult', teamId: 'club_a', subgroupId: 'sg02', subgroupGen: 1700000000002,
    }));
    const [sent] = register.mock.calls[0] as unknown as [Record<string, unknown>];
    expect('teamName' in sent).toBe(false);
  });

  it('只是教練：沒有方式切換，只列本人所屬的小組，只有一個自動帶入；送出帶小組欄位', async () => {
    flag.coach = true;
    const coachActor = { ...memberActor, uid: 'uid_coach', repClubs: [] };
    const port = units(
      { tm_coach: [G('sg01', 11, 'A 隊', ['uid_coach', 'x']), G('sg02', 22, 'B 隊', ['x'])] },
      [{ id: 'tm_coach', name: '雷霆 FC' }],
    );
    const { env: e, register } = env(port, coachActor);
    mount(e);
    fireEvent.click(await screen.findByRole('button', { name: '報隊' }));
    expect(port.coachClubs).toHaveBeenCalledWith('uid_coach');
    const select = await screen.findByRole('combobox', { name: '小組' }) as HTMLSelectElement;
    await waitFor(() => expect(select.disabled).toBe(false));
    expect([...select.options].map((o) => o.label)).toEqual(['請選擇小組', 'A 隊']);
    expect(select.value).toBe('sg01');
    expect(screen.queryByRole('radio', { name: '以俱樂部報名' })).toBeNull();
    expect(sheet().textContent).not.toContain('只列出你所屬的小組');
    expect(sheet().querySelector('[data-cp-entry-name]')?.textContent).toBe('隊名：雷霆 FC A 隊');
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(register).toHaveBeenCalledWith({
      cid: 'cup', dvId: 'dv_adult', teamId: 'tm_coach', subgroupId: 'sg01', subgroupGen: 11,
    }));
  });

  it('只是教練、不在任何小組：空狀態＋到俱樂部頁的按鈕，不畫空下拉與組別，送出鈕停用', async () => {
    flag.coach = true;
    const coachActor = { ...memberActor, uid: 'uid_coach', repClubs: [] };
    const port = units({ tm_coach: [G('sg01', 11, 'A 隊', ['x'])] }, [{ id: 'tm_coach', name: '雷霆 FC' }]);
    const { env: e, register } = env(port, coachActor);
    mount(e);
    fireEvent.click(await screen.findByRole('button', { name: '報隊' }));
    await waitFor(() => expect(sheet().querySelector('[data-cp-load="coach-no-subgroup"]')?.textContent).toBe('你還不在任何小組'));
    expect(screen.getByRole('button', { name: '到俱樂部頁加入小組' })).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: '小組' })).toBeNull();
    expect(sheet().textContent).not.toContain('選擇組別');
    expect(sheet().querySelector('[data-cp-entry-name]')).toBeNull();
    const submit = screen.getByRole('button', { name: '送出報名' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.click(submit);
    expect(register).not.toHaveBeenCalled();
    expect(tallied).toEqual(['fl_cp_entry_2']);
  });

  it('不是代表也不是教練：沒有報隊鈕；沒有注入 entryUnits 時不查教練俱樂部', async () => {
    flag.coach = true;
    const port = units({}, []);
    const { env: e } = env(port, { ...memberActor, repClubs: [] });
    mount(e);
    await waitFor(() => expect(port.coachClubs).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: '報隊' })).toBeNull();
    cleanup();
    const plain = { ...screenEnv('detail-member'), actor: { ...memberActor, repClubs: [] } } as CpInjectedEnv;
    mount(plain);
    expect(screen.queryByRole('button', { name: '報隊' })).toBeNull();
  });

  it.each([
    ['NOT_SUBGROUP_MEMBER', '你不在這個小組裡'],
    ['NOT_CLUB_STAFF', '只有俱樂部主席、經理或教練可以用小組報名'],
    ['CLUB_SYNC_PENDING', '俱樂部資料同步中'],
    ['MAIN_DB_UNAVAILABLE', '暫時無法確認俱樂部資料，請稍後再試'],
    ['NOT_CLUB_REP', '只有俱樂部代表可以做這個操作'],
  ])('小組報名回 %s：顯示對應提示（小組報名不改寫 NOT_CLUB_REP）', async (reason, text) => {
    const port = units({ club_a: [G('sg01', 5, 'A 隊')] });
    const register = vi.fn(async () => { throw new CpCallError(reason, {}); });
    const { env: e } = env(port, repActor, register);
    mount(e);
    fireEvent.click(screen.getByRole('button', { name: '報隊' }));
    fireEvent.click(await screen.findByRole('radio', { name: '以小組報名' }));
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(sheet().textContent).toContain(text));
  });

  it('SUBGROUP_NOT_FOUND：顯示提示並重讀小組', async () => {
    const port = units({ club_a: [G('sg01', 5, 'A 隊')] });
    const register = vi.fn(async () => { throw new CpCallError('SUBGROUP_NOT_FOUND', {}); });
    const { env: e } = env(port, repActor, register);
    mount(e);
    fireEvent.click(screen.getByRole('button', { name: '報隊' }));
    fireEvent.click(await screen.findByRole('radio', { name: '以小組報名' }));
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(sheet().textContent).toContain('這個小組已不存在，請重新選擇'));
    expect(port.subgroups).toHaveBeenCalledTimes(2);
  });
});

describe('教練入口總開關（顧問 §3.1199 裁定 C）', () => {
  it('旗標關閉（正式預設）：只是教練看不到「報隊」，也不查教練俱樂部；畫面跟一般成員一樣', async () => {
    flag.coach = false;
    const coachActor = { ...memberActor, uid: 'uid_coach', repClubs: [] };
    const port = units({ tm_coach: [G('sg01', 11, 'A 隊', ['uid_coach'])] }, [{ id: 'tm_coach', name: '雷霆 FC' }]);
    const { env: e } = env(port, coachActor);
    mount(e);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(port.coachClubs).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '報隊' })).toBeNull();
    expect(document.body.textContent).not.toContain('你還不在任何小組');
  });

  it('旗標開啟：只是教練看得到「報隊」（照原本行為）', async () => {
    flag.coach = true;
    const coachActor = { ...memberActor, uid: 'uid_coach', repClubs: [] };
    const port = units({ tm_coach: [G('sg01', 11, 'A 隊', ['uid_coach'])] }, [{ id: 'tm_coach', name: '雷霆 FC' }]);
    const { env: e } = env(port, coachActor);
    mount(e);
    expect(await screen.findByRole('button', { name: '報隊' })).toBeTruthy();
  });

  it('同時是代表的教練照代表處理：有方式切換、看得到全部小組（旗標開關都一樣）', async () => {
    for (const on of [false, true]) {
      flag.coach = on;
      const port = units({ club_a: [G('sg01', 5, 'A 隊', ['x']), G('sg02', 6, 'B 隊', ['x'])] }, [{ id: 'club_a', name: '示範隊A' }]);
      const { env: e } = env(port, repActor);
      mount(e);
      fireEvent.click(screen.getByRole('button', { name: '報隊' }));
      fireEvent.click(await screen.findByRole('radio', { name: '以小組報名' }));
      const select = screen.getByRole('combobox', { name: '小組' }) as HTMLSelectElement;
      expect([...select.options].map((o) => o.label)).toEqual(['請選擇小組', 'A 隊', 'B 隊']);
      cleanup();
    }
  });
});

describe('SUBGROUP_NOT_FOUND 重讀期間不會變成俱樂部報名（Opus 審 P2）', () => {
  it('重讀回來前：維持小組模式、送出鈕停用、按了也不送；重讀後沒有小組才切回俱樂部並提示，要使用者自己再按', async () => {
    let release: (rows: RegisterSubgroup[]) => void = () => undefined;
    let calls = 0;
    const port: EntryUnitsPort = {
      coachClubs: vi.fn(async () => []),
      subgroups: vi.fn(() => {
        calls += 1;
        if (calls === 1) return Promise.resolve([G('sg01', 5, 'A 隊')]);
        return new Promise<RegisterSubgroup[]>((resolve) => { release = resolve; });
      }),
    };
    const register = vi.fn(async (_input: unknown): Promise<unknown> => { throw new CpCallError('SUBGROUP_NOT_FOUND', {}); });
    const { env: e } = env(port, repActor, register as never);
    mount(e);
    fireEvent.click(screen.getByRole('button', { name: '報隊' }));
    fireEvent.click(await screen.findByRole('radio', { name: '以小組報名' }));
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(port.subgroups).toHaveBeenCalledTimes(2));
    expect(register).toHaveBeenCalledTimes(1);
    // 重讀中：仍是小組模式、送出鈕停用、按了也不送
    expect((screen.getByRole('radio', { name: '以小組報名' }) as HTMLInputElement).checked).toBe(true);
    const submit = screen.getByRole('button', { name: '送出報名' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.click(submit);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(register).toHaveBeenCalledTimes(1);
    // 重讀回來：已沒有小組 → 切回俱樂部、明講、不自動送
    release([]);
    await waitFor(() => expect(sheet().querySelector('[data-cp-subgroup-gone]')?.textContent).toBe('這個小組已不存在，請改選報名方式'));
    expect(screen.queryByRole('radio', { name: '以小組報名' })).toBeNull();
    expect(register).toHaveBeenCalledTimes(1);
    // 使用者自己確認後再送：這次才是俱樂部報名
    register.mockResolvedValueOnce({});
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect(register).toHaveBeenCalledTimes(2));
    expect(register.mock.calls[1]?.[0]).toEqual({ cid: 'cup', dvId: 'dv_adult', teamId: 'club_a' });
  });

  it('重讀回來還有小組：留在小組模式，請他重選', async () => {
    let calls = 0;
    const port: EntryUnitsPort = {
      coachClubs: vi.fn(async () => []),
      subgroups: vi.fn(async () => (++calls === 1 ? [G('sg01', 5, 'A 隊')] : [G('sg02', 9, 'B 隊')])),
    };
    const register = vi.fn(async () => { throw new CpCallError('SUBGROUP_NOT_FOUND', {}); });
    const { env: e } = env(port, repActor, register);
    mount(e);
    fireEvent.click(screen.getByRole('button', { name: '報隊' }));
    fireEvent.click(await screen.findByRole('radio', { name: '以小組報名' }));
    fireEvent.click(screen.getByRole('button', { name: '送出報名' }));
    await waitFor(() => expect((screen.getByRole('combobox', { name: '小組' }) as HTMLSelectElement).value).toBe('sg02'));
    expect((screen.getByRole('radio', { name: '以小組報名' }) as HTMLInputElement).checked).toBe(true);
    expect(sheet().textContent).toContain('這個小組已不存在，請重新選擇');
  });
});

describe('教練讀小組失敗（Opus 審 P3-1）', () => {
  it('顯示錯誤卡加重試，不畫停用的空下拉；按重試重讀', async () => {
    flag.coach = true;
    const coachActor = { ...memberActor, uid: 'uid_coach', repClubs: [] };
    let calls = 0;
    const port: EntryUnitsPort = {
      coachClubs: vi.fn(async () => [{ id: 'tm_coach', name: '雷霆 FC' }]),
      subgroups: vi.fn(async () => { if (++calls === 1) throw new Error('offline'); return [G('sg01', 11, 'A 隊', ['uid_coach'])]; }),
    };
    const { env: e } = env(port, coachActor);
    mount(e);
    fireEvent.click(await screen.findByRole('button', { name: '報隊' }));
    await waitFor(() => expect(sheet().querySelector('[data-cp-load="coach-subgroup-failed"]')?.textContent).toBe('讀取小組失敗，請稍後再試'));
    expect(screen.queryByRole('combobox', { name: '小組' })).toBeNull();
    expect((screen.getByRole('button', { name: '送出報名' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '重試' }));
    await waitFor(() => expect((screen.getByRole('combobox', { name: '小組' }) as HTMLSelectElement).value).toBe('sg01'));
  });
});
