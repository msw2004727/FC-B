// 背號第三階段（設計書 12.1）：登錄頁俱樂部背號提示與「沒動不送」、代填背號 0～999 選填、
// 名單頁編輯鈕（權限與時間閘）、批量新增入口、背號必填警示（只給代表）、編輯成功後重讀名單、批量新增讀已在名單。

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import type { ComponentType } from 'preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import coreZh from '@/i18n/messages/zh-TW.json';
import { AppConfirmHost, _resetAppConfirmForTest } from '@/ui/AppConfirm';
import type { CpActions } from '../actions';
import type { BulkMember } from '../data/bulk-roster';
import type { RosterPrivateOfEntry, RosterPublicDoc } from '../data/types';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { loadCompetitionsDict } from '../i18n';
import cpZh from '../locales-lazy/zh-TW.json';
import { idleActions, screenEnv } from '../testing/screen-fixtures';
import AddRosterPage from './AddRosterPage';
import JoinRosterPage from './JoinRosterPage';
import RosterPage from './RosterPage';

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

vi.mock('../rep-clubs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../rep-clubs')>();
  return { ...actual, loadMyRosterProfile: () => Promise.resolve({ birthday: null, lineDisplayName: null, displayName: null, role: null, stealth: false }) };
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

afterEach(() => {
  _resetAppConfirmForTest();
  cleanup();
});

function mount(Page: ComponentType, env: CpInjectedEnv) {
  return render(
    <LocationProvider>
      <CpEnvProvider value={env}>
        <Page />
        <AppConfirmHost />
      </CpEnvProvider>
    </LocationProvider>,
  );
}

function spy<K extends keyof CpActions>(env: CpInjectedEnv, key: K, impl?: CpActions[K]) {
  const fn = vi.fn(impl ?? env.actions[key]);
  env.actions = { ...env.actions, [key]: fn as unknown as CpActions[K] };
  return fn;
}

function rowOf(name: string): HTMLElement {
  const row = [...document.querySelectorAll<HTMLElement>('[data-roster-row]')]
    .find((node) => node.querySelector('.cps-player__name')?.textContent === name);
  if (!row) throw new Error(`找不到 ${name} 那一列`);
  return row;
}

const numberInput = (root: ParentNode = document) => root.querySelector('input[type="number"]') as HTMLInputElement;

describe('登錄頁（JoinRosterPage）俱樂部背號', () => {
  /** 不預填的登錄頁（preview 非 null：不打個人資料）。 */
  function joinEnv(clubJersey: number | null) {
    const env = screenEnv('form-self-adult', idleActions());
    env.preview = {};
    env.clubJersey = vi.fn(async () => clubJersey);
    const join = spy(env, 'joinRoster');
    return { env, join };
  }

  async function submit(): Promise<void> {
    fireEvent.input(screen.getByRole('textbox', { name: /暱稱/ }), { target: { value: '阿範' } });
    fireEvent.click(screen.getByRole('checkbox', { name: '我了解名單會公開顯示暱稱與背號' }));
    fireEvent.click(screen.getByRole('button', { name: '送出' }));
  }

  it('沒動背號欄：顯示「將帶入俱樂部背號 7」、placeholder 7，送出時不帶 number 鍵', async () => {
    const { env, join } = joinEnv(7);
    const view = mount(JoinRosterPage, env);
    expect(await screen.findByText('將帶入俱樂部背號 7')).toBeTruthy();
    expect(numberInput(view.container).placeholder).toBe('7');
    expect(env.clubJersey).toHaveBeenCalledWith(env.actor.uid, 'club_a');
    await submit();
    await waitFor(() => expect(join).toHaveBeenCalled());
    expect(join.mock.calls[0]?.[0]).not.toHaveProperty('number');
  });

  it('俱樂部沒有背號：不顯示提示，也不帶 number 鍵', async () => {
    const { env, join } = joinEnv(null);
    mount(JoinRosterPage, env);
    await waitFor(() => expect(env.clubJersey).toHaveBeenCalled());
    expect(screen.queryByText(/將帶入俱樂部背號/)).toBeNull();
    await submit();
    await waitFor(() => expect(join).toHaveBeenCalled());
    expect(join.mock.calls[0]?.[0]).not.toHaveProperty('number');
  });

  it('填了數字送整數；打字後提示消失', async () => {
    const { env, join } = joinEnv(7);
    const view = mount(JoinRosterPage, env);
    await screen.findByText('將帶入俱樂部背號 7');
    fireEvent.input(numberInput(view.container), { target: { value: '23' } });
    expect(screen.queryByText('將帶入俱樂部背號 7')).toBeNull();
    await submit();
    await waitFor(() => expect(join).toHaveBeenCalled());
    expect(join.mock.calls[0]?.[0]).toHaveProperty('number', 23);
  });

  it('動過再清空：送 number: null（不帶俱樂部背號）', async () => {
    const { env, join } = joinEnv(7);
    const view = mount(JoinRosterPage, env);
    await screen.findByText('將帶入俱樂部背號 7');
    fireEvent.input(numberInput(view.container), { target: { value: '5' } });
    fireEvent.input(numberInput(view.container), { target: { value: '' } });
    await submit();
    await waitFor(() => expect(join).toHaveBeenCalled());
    expect(join.mock.calls[0]?.[0]).toHaveProperty('number', null);
  });

  it('1000、小數不送，錯誤畫在背號欄', async () => {
    for (const bad of ['1000', '1.5']) {
      const { env, join } = joinEnv(null);
      const view = mount(JoinRosterPage, env);
      fireEvent.input(numberInput(view.container), { target: { value: bad } });
      await submit();
      await waitFor(() => expect(view.container.querySelector('[data-field-error]')?.textContent).toBe('背號請填 0～999 或留空'));
      expect(join).not.toHaveBeenCalled();
      cleanup();
    }
  });
});

describe('代填（AddRosterPage）背號 0～999 選填', () => {
  async function addWith(value: string) {
    const env = screenEnv('form-rep', idleActions());
    const add = spy(env, 'addRosterByRep');
    const view = mount(AddRosterPage, env);
    fireEvent.input(numberInput(view.container), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: '新增' }));
    return { add, view };
  }

  it.each([['0', 0], ['999', 999], ['', null]] as const)('填「%s」送 number: %s', async (value, expected) => {
    const { add } = await addWith(value);
    await waitFor(() => expect(add).toHaveBeenCalled());
    expect(add.mock.calls[0]?.[0]).toHaveProperty('number', expected);
  });

  it('1000 擋下不送，錯誤在背號欄', async () => {
    const { add, view } = await addWith('1000');
    await waitFor(() => expect(view.container.querySelector('[data-field-error]')?.textContent).toBe('背號請填 0～999 或留空'));
    expect(add).not.toHaveBeenCalled();
  });
});

describe('名單頁（RosterPage）編輯、批量新增、背號警示', () => {
  const MEMBERS: BulkMember[] = [
    { uid: 'u_new', name: '新成員', role: 'member', joinedAtMs: 1000 },
    { uid: 'u_old', name: '已在名單', role: 'member', joinedAtMs: 2000 },
  ];

  function repEnv(opts: { privates?: RosterPrivateOfEntry[] | 'fail'; members?: boolean; required?: boolean; noNumber?: boolean } = {}) {
    const env = screenEnv('roster', idleActions());
    const base = env.repo;
    const listRoster = vi.fn(async () => env.bundle!.roster);
    const listPriv = vi.fn(async (): Promise<RosterPrivateOfEntry[]> => {
      if (opts.privates === 'fail') throw new Error('offline');
      return opts.privates ?? [{ id: 'pl_2', uid: 'u_lin', note: '左腳' }];
    });
    env.repo = { ...base, listRoster, listRosterPrivateOfEntry: listPriv };
    if (opts.members) {
      env.entryUnits = {
        coachClubs: async () => [],
        subgroups: async () => [],
        members: vi.fn(async () => MEMBERS),
      };
    }
    if (opts.required || opts.noNumber) {
      const b = env.bundle!;
      env.bundle = {
        ...b,
        divisions: opts.required
          ? b.divisions.map((row) => ({ ...row, rulesRaw: { ...(row.rulesRaw ?? {}), equipment: { jerseyNumber: 'required' } } }))
          : b.divisions,
        roster: opts.noNumber
          ? b.roster.map((row, i): RosterPublicDoc => (i < 2 ? { ...row, number: null } : row))
          : b.roster,
      };
    }
    return { env, listRoster, listPriv };
  }

  it('代表：每列編輯鈕在垃圾桶左邊；名單鎖定後沒有編輯鈕', () => {
    const { env } = repEnv();
    mount(RosterPage, env);
    const row = rowOf('林示範');
    const icons = [...row.querySelectorAll('.cps-iconbtn')];
    expect(icons.map((b) => b.getAttribute('aria-label'))).toEqual(['編輯', '移除 林示範']);
    cleanup();
    mount(RosterPage, screenEnv('roster-locked'));
    expect(screen.queryAllByRole('button', { name: '編輯' })).toHaveLength(0);
  });

  it('一般隊員看不到別人的編輯鈕', () => {
    mount(RosterPage, screenEnv('roster-self'));
    expect(rowOf('王示範').querySelector('.cps-edit')).toBeNull();
  });

  it('「批量新增」只在代表且有成員讀取時出現，與「代為新增球員」並排', () => {
    const { env } = repEnv({ members: true });
    mount(RosterPage, env);
    const bulk = screen.getByRole('button', { name: '批量新增' });
    expect(bulk.parentElement?.classList.contains('cps-btn2')).toBe(true);
    expect(within(bulk.parentElement!).getByRole('button', { name: '代為新增球員' })).toBeTruthy();
    cleanup();
    mount(RosterPage, repEnv().env);
    expect(screen.queryByRole('button', { name: '批量新增' })).toBeNull();
  });

  it('背號必填警示：本組要求且有人沒填才出現，只給代表', () => {
    mount(RosterPage, repEnv({ required: true, noNumber: true }).env);
    expect(screen.getByText('本組規則要求球衣號碼，2 人尚未填背號')).toBeTruthy();
    cleanup();
    mount(RosterPage, repEnv({ required: true }).env);
    expect(document.querySelector('[data-jersey-missing]')).toBeNull();
    cleanup();
    mount(RosterPage, repEnv({ noNumber: true }).env);
    expect(document.querySelector('[data-jersey-missing]')).toBeNull();
    cleanup();
    const member = screenEnv('roster-self');
    const b = member.bundle!;
    member.bundle = {
      ...b,
      divisions: b.divisions.map((row) => ({ ...row, rulesRaw: { equipment: { jerseyNumber: 'required' } } })),
      roster: b.roster.map((row): RosterPublicDoc => ({ ...row, number: null })),
    };
    mount(RosterPage, member);
    expect(document.querySelector('[data-jersey-missing]')).toBeNull();
  });

  it('編輯：讀出備註現值；只改背號就只送 number，成功後關閉並重讀名單', async () => {
    const { env, listRoster, listPriv } = repEnv();
    const save = spy(env, 'updateRosterPlayer');
    mount(RosterPage, env);
    fireEvent.click(within(rowOf('林示範')).getByRole('button', { name: '編輯' }));
    const sheet = await screen.findByRole('dialog', { name: '編輯球員' });
    await waitFor(() => expect((within(sheet).getByRole('textbox', { name: /備註/ }) as HTMLTextAreaElement).value).toBe('左腳'));
    expect(listPriv).toHaveBeenCalledWith('cup', 'en_a', 'club_a');
    fireEvent.input(numberInput(sheet), { target: { value: '17' } });
    fireEvent.click(within(sheet).getByRole('button', { name: '儲存' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ cid: 'cup', plId: 'pl_2', number: 17 }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '編輯球員' })).toBeNull());
    expect(listRoster).toHaveBeenCalledWith('cup', 'en_a');
  });

  it('編輯：什麼都沒改就按儲存 → 顯示「沒有修改任何欄位」，不送', async () => {
    const { env } = repEnv();
    const save = spy(env, 'updateRosterPlayer');
    mount(RosterPage, env);
    fireEvent.click(within(rowOf('林示範')).getByRole('button', { name: '編輯' }));
    const sheet = await screen.findByRole('dialog', { name: '編輯球員' });
    await waitFor(() => expect((within(sheet).getByRole('textbox', { name: /備註/ }) as HTMLTextAreaElement).disabled).toBe(false));
    fireEvent.click(within(sheet).getByRole('button', { name: '儲存' }));
    expect(await within(sheet).findByText('沒有修改任何欄位')).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  });

  it('批量新增：按下才讀成員；已在名單與補資料提醒共用同一次私密欄讀取；已在名單的人不算進 N', async () => {
    const { env, listPriv } = repEnv({ members: true, privates: [{ id: 'pl_9', uid: 'u_old', note: null }] });
    mount(RosterPage, env);
    expect(env.entryUnits!.members).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '批量新增' }));
    expect(await screen.findByRole('radio', { name: '全隊 1 人' })).toBeTruthy();
    expect(listPriv).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('radio', { name: '手動勾選' })).toBeTruthy();
    expect(screen.queryByRole('radio', { name: /只報隊/ })).toBeNull();
  });

  it('批量新增：已在名單讀不到 → 不帶數字、不預先停用', async () => {
    const { env } = repEnv({ members: true, privates: 'fail' });
    mount(RosterPage, env);
    fireEvent.click(screen.getByRole('button', { name: '批量新增' }));
    expect(await screen.findByRole('radio', { name: '全隊' })).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: '手動勾選' }));
    fireEvent.click(await screen.findByRole('button', { name: /^勾選成員/ }));
    const boxes = await screen.findAllByRole('checkbox');
    expect(boxes.every((box) => !(box as HTMLInputElement).disabled)).toBe(true);
  });
});
