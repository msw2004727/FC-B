// FC-B 賽事名單暱稱：斜方身分標籤 B 版、改暱稱面板、登錄頁預設 LINE 暱稱。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import type { ComponentType } from 'preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import coreZh from '@/i18n/messages/zh-TW.json';
import { AppConfirmHost, _resetAppConfirmForTest } from '@/ui/AppConfirm';
import type { CpActions } from '../actions';
import { CpCallError } from '../data/cp-callables';
import type { RosterPublicDoc } from '../data/types';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { loadCompetitionsDict } from '../i18n';
import cpZh from '../locales-lazy/zh-TW.json';
import { memberActor, screenEnv } from '../testing/screen-fixtures';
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
  return {
    ...actual,
    loadMyRosterProfile: () => Promise.resolve({
      birthday: '2000-01-01',
      lineDisplayName: '王示範LINE',
      displayName: null,
      role: 'user',
      stealth: false,
    }),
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

const SAMPLE = screenEnv('roster').bundle!.roster[0]!;

function makeRow(overrides: Partial<RosterPublicDoc> & { id: string; number: number; displayName: string }): RosterPublicDoc {
  return { ...SAMPLE, enId: 'en_a', ...overrides } as RosterPublicDoc;
}

function envWithRows(rows: RosterPublicDoc[], myPlIds: string[] = []): CpInjectedEnv {
  const env = screenEnv('roster');
  env.actor = { ...memberActor };
  env.bundle = { ...env.bundle!, roster: rows, myPlIds };
  return env;
}

describe('名單頁：斜方身分標籤 B 版（暱稱改過才有第二段原始名）', () => {
  it('改過的列一個 data-roster-name、class 含 uc-coach 與 cpn-tag、文字含阿範與 .cpn-seg 王示範；沒改與舊列只有主名', () => {
    const rows = [
      makeRow({ id: 'pl_changed', number: 7, displayName: '阿範', nickname: '阿範', originalName: '王示範', role: 'user', clubRole: 'coach' }),
      makeRow({ id: 'pl_unchanged', number: 10, displayName: '林示範', nickname: null, originalName: '林示範', role: 'user' }),
      makeRow({ id: 'pl_old', number: 11, displayName: '舊名', nickname: null, originalName: null }),
    ];
    const env = envWithRows(rows, []);
    mount(RosterPage, env);
    const tags = document.querySelectorAll<HTMLElement>('[data-roster-name]');
    expect(tags).toHaveLength(3);
    const [changed, unchanged, old] = [tags[0]!, tags[1]!, tags[2]!];
    expect(changed.className).toContain('uc-coach');
    expect(changed.className).toContain('cpn-tag');
    expect(changed.textContent ?? '').toContain('阿範');
    expect(changed.querySelector('.cpn-seg')?.textContent).toBe('王示範');
    expect(unchanged.querySelector('.cpn-seg')).toBeNull();
    expect(unchanged.textContent ?? '').toContain('林示範');
    expect(old.querySelector('.cpn-seg')).toBeNull();
    expect(old.textContent).toBe('舊名');
    expect(old.className).toContain('uc-user');
  });

  it('自己的列（含舊列、未成年）有「編輯」鍵；別人的列沒有（站長 12-09）', () => {
    const rows = [
      makeRow({ id: 'pl_mine', number: 7, displayName: '王示範', nickname: null, originalName: '王示範', role: 'user' }),
      makeRow({ id: 'pl_other', number: 10, displayName: '林示範', nickname: null, originalName: '林示範', role: 'user' }),
      makeRow({ id: 'pl_old', number: 11, displayName: '舊名', nickname: null, originalName: null }),
      makeRow({ id: 'pl_minor', number: 12, displayName: '歐陽O明', nickname: null, originalName: null, role: 'user', isMinor: true }),
    ];
    const env = envWithRows(rows, ['pl_mine', 'pl_old', 'pl_minor']);
    mount(RosterPage, env);
    const buttons = screen.getAllByRole('button', { name: '編輯' });
    expect(buttons).toHaveLength(3);
    const otherRow = [...document.querySelectorAll<HTMLElement>('[data-roster-row]')]
      .find((r) => r.textContent?.includes('林示範'));
    expect(otherRow?.querySelector('.cps-edit')).toBeNull();
    expect(screen.queryByRole('button', { name: '改暱稱' })).toBeNull();
  });

  it('按編輯 → 面板有背號與暱稱；改成 9 與「小黑」→ updateRosterPlayer 收到兩欄、面板關閉', async () => {
    const rows = [makeRow({ id: 'pl_mine', number: 7, displayName: '王示範', nickname: null, originalName: '王示範', role: 'user' })];
    const env = envWithRows(rows, ['pl_mine']);
    const updateRosterPlayer = vi.fn(async () => ({ ok: true as const }));
    const updateRosterNickname = vi.fn();
    env.actions = {
      ...env.actions,
      updateRosterPlayer: updateRosterPlayer as unknown as CpActions['updateRosterPlayer'],
      updateRosterNickname: updateRosterNickname as unknown as CpActions['updateRosterNickname'],
    };
    mount(RosterPage, env);
    fireEvent.click(screen.getByRole('button', { name: '編輯' }));
    expect(screen.getByRole('dialog', { name: '編輯球員' })).toBeTruthy();
    fireEvent.input(screen.getByLabelText('背號'), { target: { value: '9' } });
    fireEvent.input(screen.getByLabelText('暱稱'), { target: { value: '小黑' } });
    const previewTag = document.querySelector('.cpn-preview [data-roster-name]');
    expect(previewTag?.textContent ?? '').toContain('小黑');
    expect(previewTag?.querySelector('.cpn-seg')?.textContent).toBe('王示範');
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    await waitFor(() => {
      expect(updateRosterPlayer).toHaveBeenCalledWith({ cid: 'cup', plId: 'pl_mine', number: 9, nickname: '小黑' });
      expect(screen.queryByRole('button', { name: '儲存' })).toBeNull();
    });
    expect(updateRosterNickname).not.toHaveBeenCalled();
  });

  it('只改背號 → 只送 number；沒改直接儲存 → 不送、面板關閉', async () => {
    const rows = [makeRow({ id: 'pl_mine', number: 7, displayName: '王示範', nickname: null, originalName: '王示範', role: 'user' })];
    const env = envWithRows(rows, ['pl_mine']);
    const updateRosterPlayer = vi.fn(async () => ({ ok: true as const }));
    env.actions = { ...env.actions, updateRosterPlayer: updateRosterPlayer as unknown as CpActions['updateRosterPlayer'] };
    mount(RosterPage, env);
    fireEvent.click(screen.getByRole('button', { name: '編輯' }));
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: '儲存' })).toBeNull());
    expect(updateRosterPlayer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '編輯' }));
    fireEvent.input(screen.getByLabelText('背號'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    await waitFor(() => expect(updateRosterPlayer).toHaveBeenCalledWith({ cid: 'cup', plId: 'pl_mine', number: null }));
  });

  it('輸入「阿(範)」或背號 1000 → 顯示錯誤，updateRosterPlayer 沒被呼叫', async () => {
    const rows = [makeRow({ id: 'pl_mine', number: 7, displayName: '王示範', nickname: null, originalName: '王示範', role: 'user' })];
    const env = envWithRows(rows, ['pl_mine']);
    const updateRosterPlayer = vi.fn();
    env.actions = { ...env.actions, updateRosterPlayer: updateRosterPlayer as unknown as CpActions['updateRosterPlayer'] };
    mount(RosterPage, env);
    fireEvent.click(screen.getByRole('button', { name: '編輯' }));
    fireEvent.input(screen.getByLabelText('暱稱'), { target: { value: '阿(範)' } });
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    expect(await screen.findByText('暱稱不能有括號或換行')).toBeTruthy();
    fireEvent.input(screen.getByLabelText('暱稱'), { target: { value: '' } });
    fireEvent.input(screen.getByLabelText('背號'), { target: { value: '1000' } });
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    expect(await screen.findByText('背號請填 0～999 或留空')).toBeTruthy();
    expect(updateRosterPlayer).not.toHaveBeenCalled();
  });

  it('updateRosterPlayer reject NUMBER_TAKEN → 面板內顯示「這個背號已經有人使用」、面板不關', async () => {
    const rows = [makeRow({ id: 'pl_mine', number: 7, displayName: '王示範', nickname: null, originalName: '王示範', role: 'user' })];
    const env = envWithRows(rows, ['pl_mine']);
    env.actions = {
      ...env.actions,
      updateRosterPlayer: (async () => { throw new CpCallError('NUMBER_TAKEN', {}); }) as unknown as CpActions['updateRosterPlayer'],
    };
    mount(RosterPage, env);
    fireEvent.click(screen.getByRole('button', { name: '編輯' }));
    fireEvent.input(screen.getByLabelText('背號'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    expect(await screen.findByText('這個背號已經有人使用')).toBeTruthy();
    expect(screen.getByRole('button', { name: '儲存' })).toBeTruthy();
  });
});

describe('名單頁：誰有編輯鍵（站長 12-09）', () => {
  const rows = () => [
    makeRow({ id: 'pl_a', number: 7, displayName: '王示範', nickname: null, originalName: '王示範', role: 'user' }),
    makeRow({ id: 'pl_b', number: 10, displayName: '林示範', nickname: null, originalName: '林示範', role: 'user' }),
  ];
  const editCount = () => document.querySelectorAll('[data-roster-row] .cps-edit').length;
  const trashCount = () => document.querySelectorAll('[data-roster-row] button[aria-label^="移除"]').length;

  it('協辦：每列都有編輯鍵、沒有移除鍵', () => {
    const env = envWithRows(rows());
    env.bundle = { ...env.bundle!, staff: { roles: ['coHost'] } as never };
    mount(RosterPage, env);
    expect(editCount()).toBe(2);
    expect(trashCount()).toBe(0);
  });

  it('管理員：每列都有編輯鍵', () => {
    const env = envWithRows(rows());
    env.actor = { ...env.actor, role: 'admin' };
    mount(RosterPage, env);
    expect(editCount()).toBe(2);
  });

  it('裁判、記分員：沒有編輯鍵', () => {
    const env = envWithRows(rows());
    env.bundle = { ...env.bundle!, staff: { roles: ['referee', 'scorer'] } as never };
    mount(RosterPage, env);
    expect(editCount()).toBe(0);
  });

  it('該俱樂部教練（不是報隊人）：每列都有編輯鍵', async () => {
    const env = envWithRows(rows());
    const teamId = env.bundle!.entries.find((e) => e.id === 'en_a')!.teamId;
    env.entryUnits = {
      coachClubs: async () => [{ id: teamId, name: '示範隊A' }],
      subgroups: async () => [],
      members: async () => [],
    } as never;
    mount(RosterPage, env);
    await waitFor(() => expect(editCount()).toBe(2));
  });

  it('別的俱樂部的教練：沒有編輯鍵', async () => {
    const env = envWithRows(rows());
    const coachClubs = vi.fn(async () => [{ id: 'club_other', name: '別隊' }]);
    env.entryUnits = { coachClubs, subgroups: async () => [], members: async () => [] } as never;
    mount(RosterPage, env);
    await waitFor(() => expect(coachClubs).toHaveBeenCalled());
    expect(editCount()).toBe(0);
  });
});

describe('名單頁：名字補正（只在有 myRosterProfile 且需補時呼叫 syncRosterName）', () => {
  it('自己那列 nameSource=profile、lineDisplayName 有值 → syncRosterName 一次', async () => {
    const rows = [makeRow({ id: 'pl_mine', number: 7, displayName: '王示範', nickname: null, originalName: '王示範', role: 'user', nameSource: 'profile' })];
    const env = envWithRows(rows, ['pl_mine']);
    env.myRosterProfile = vi.fn(async () => ({ birthday: null, lineDisplayName: '王示範LINE', displayName: null, role: 'user', stealth: false }));
    const syncRosterName = vi.fn(async () => ({ cid: 'cup', plId: 'pl_mine', changed: false }));
    env.actions = { ...env.actions, syncRosterName: syncRosterName as unknown as CpActions['syncRosterName'] };
    mount(RosterPage, env);
    await waitFor(() => expect(syncRosterName).toHaveBeenCalledTimes(1));
    expect(syncRosterName).toHaveBeenCalledWith({ cid: 'cup', plId: 'pl_mine' });
  });

  it('自己那列 nameSource=line 且角色相同 → 有讀 myRosterProfile 但不呼叫 syncRosterName', async () => {
    const rows = [makeRow({ id: 'pl_mine', number: 7, displayName: '王示範', nickname: null, originalName: '王示範', role: 'user', nameSource: 'line' })];
    const env = envWithRows(rows, ['pl_mine']);
    const myRosterProfile = vi.fn(async () => ({ birthday: null, lineDisplayName: '王示範LINE', displayName: null, role: 'user', stealth: false }));
    env.myRosterProfile = myRosterProfile;
    const syncRosterName = vi.fn(async () => ({ cid: 'cup', plId: 'pl_mine', changed: false }));
    env.actions = { ...env.actions, syncRosterName: syncRosterName as unknown as CpActions['syncRosterName'] };
    mount(RosterPage, env);
    await waitFor(() => expect(myRosterProfile).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 30));
    expect(syncRosterName).not.toHaveBeenCalled();
  });
});

describe('登錄頁：預設帶 LINE 暱稱、動過才送', () => {
  function setupAdultPreview(): { env: CpInjectedEnv; joinRoster: ReturnType<typeof vi.fn> } {
    const env = screenEnv('form-self-adult');
    env.actor = { ...env.actor, displayName: '王示範' };
    if (env.preview) env.preview = { ...env.preview, prefillForm: false };
    const joinRoster = vi.fn(async () => ({}));
    env.actions = { ...env.actions, joinRoster: joinRoster as unknown as CpActions['joinRoster'] };
    mount(JoinRosterPage, env);
    return { env, joinRoster };
  }

  function fillRequired(): void {
    const numberInput = document.querySelector('input[type="number"]') as HTMLInputElement;
    fireEvent.input(numberInput, { target: { value: '14' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /我了解名單會公開/ }));
  }

  it('預覽模式：暱稱欄 value 是 actor.displayName（王示範）', () => {
    setupAdultPreview();
    const nick = document.querySelector('input[maxlength="20"]') as HTMLInputElement;
    expect(nick.value).toBe('王示範');
  });

  it('不動直接送 → joinRoster 收到的 input 沒有 nickname', async () => {
    const { joinRoster } = setupAdultPreview();
    fillRequired();
    fireEvent.click(screen.getByRole('button', { name: '送出' }));
    await waitFor(() => expect(joinRoster).toHaveBeenCalledTimes(1));
    const input = joinRoster.mock.calls[0]![0] as Record<string, unknown>;
    expect(input.nickname ?? '').toBe('');
  });

  it('改成「阿範」再送 → 有 nickname: 阿範', async () => {
    const { joinRoster } = setupAdultPreview();
    const nick = document.querySelector('input[maxlength="20"]') as HTMLInputElement;
    fireEvent.input(nick, { target: { value: '阿範' } });
    fillRequired();
    fireEvent.click(screen.getByRole('button', { name: '送出' }));
    await waitFor(() => expect(joinRoster).toHaveBeenCalledTimes(1));
    const input = joinRoster.mock.calls[0]![0] as Record<string, unknown>;
    expect(input.nickname).toBe('阿範');
  });

  it('改成「阿(範)」→ 不送、顯示「暱稱不能有括號或換行」', async () => {
    const { joinRoster } = setupAdultPreview();
    const nick = document.querySelector('input[maxlength="20"]') as HTMLInputElement;
    fireEvent.input(nick, { target: { value: '阿(範)' } });
    fillRequired();
    fireEvent.click(screen.getByRole('button', { name: '送出' }));
    expect(await screen.findByText('暱稱不能有括號或換行')).toBeTruthy();
    expect(joinRoster).not.toHaveBeenCalled();
  });
});
