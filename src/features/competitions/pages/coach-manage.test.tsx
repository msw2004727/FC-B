// 教練管理自己報的隊（顧問 §3.1199 新卡）：前端判斷只能比後端 canManageEntry 嚴。
import { cleanup, render, screen, waitFor } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import coreZh from '@/i18n/messages/zh-TW.json';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import type { EntryUnitsPort } from '../data/entry-units';
import type { EntryPrivateDoc } from '../data/types';
import { isCoachManager, pickCoachEntries } from '../coach-manage';
import { idleActions, memberActor, repActor, screenEnv } from '../testing/screen-fixtures';
import { loadCompetitionsDict } from '../i18n';
import cpZh from '../locales-lazy/zh-TW.json';
import RosterPage from './RosterPage';

const flag = vi.hoisted(() => ({ coach: true }));
vi.mock('../data/entry-units', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/entry-units')>();
  return { ...actual, get COACH_SUBGROUP_ENTRY_ENABLED() { return flag.coach; } };
});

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
afterEach(() => { cleanup(); flag.coach = true; });

const COACH = { ...memberActor, uid: 'uid_coach', repClubs: [] };
const priv = (over: Partial<EntryPrivateDoc> = {}): EntryPrivateDoc => ({
  id: 'en_a', teamId: 'club_a', contactName: '陳教練', contactPhone: '0912-000-000', paymentStatus: 'none', reviewNote: null,
  registeredByUid: 'uid_coach', regRole: 'coach', ...over,
});
const units = (clubs = [{ id: 'club_a', name: '示範隊A' }]): EntryUnitsPort => ({ coachClubs: vi.fn(async () => clubs), subgroups: vi.fn(async () => []) });

describe('isCoachManager（純函式，比後端 canManageEntry 嚴）', () => {
  const base = {
    flag: true, uid: 'uid_coach', entry: { id: 'en_a', teamId: 'club_a', regRole: 'coach' as const },
    repClubIds: [] as string[], coachClubIds: ['club_a'], priv: priv(),
  };
  it('報這隊、regRole coach、仍是教練：可以管', () => {
    expect(isCoachManager(base)).toBe(true);
  });
  it.each([
    ['總開關關閉', { flag: false }],
    ['沒登入', { uid: null }],
    ['代表照代表處理（不走教練）', { repClubIds: ['club_a'] }],
    ['代表報的隊（regRole rep）', { entry: { id: 'en_a', teamId: 'club_a', regRole: 'rep' as const } }],
    ['舊報隊（沒有 regRole）', { entry: { id: 'en_a', teamId: 'club_a' } }],
    ['主站已不是教練', { coachClubIds: [] }],
    ['讀不到 entryPrivate（Rules 拒絕＝鏡像已不是教練）', { priv: null }],
    ['別的教練報的', { priv: priv({ registeredByUid: 'uid_other' }) }],
    ['私密文件 regRole 不是 coach', { priv: priv({ regRole: 'rep' }) }],
    ['私密文件不是這一隊', { priv: priv({ id: 'en_b' }) }],
  ])('%s：不能管', (_name, over) => {
    expect(isCoachManager({ ...base, ...over } as typeof base)).toBe(false);
  });
});

function rosterEnv(opts: { actor?: CpInjectedEnv['actor']; priv?: EntryPrivateDoc | null; regRole?: 'rep' | 'coach'; units?: EntryUnitsPort } = {}) {
  const env = screenEnv('roster', idleActions());
  const bundle = env.bundle!;
  const entries = bundle.entries.map((row) => ({ ...row, regRole: opts.regRole ?? 'coach' as const }));
  const getEntryPrivate = vi.fn(async () => (opts.priv === undefined ? priv() : opts.priv));
  // 第二段退修（3c8b8f32c）：教練列 rosterPrivate 必須帶 where enId ==，不帶條件會被 Rules 拒絕。教練路徑一律不呼叫無條件的 listRosterPrivate。
  const listRosterPrivate = vi.fn(env.repo.listRosterPrivate.bind(env.repo));
  return {
    listRosterPrivate,
    env: {
      ...env,
      actor: opts.actor ?? COACH,
      bundle: { ...bundle, entries },
      repo: { ...env.repo, getEntryPrivate, listRosterPrivate },
      entryUnits: opts.units ?? units(),
    } as CpInjectedEnv,
    getEntryPrivate,
  };
}

function mount(Page: () => preact.JSX.Element, env: CpInjectedEnv) {
  return render(<LocationProvider><CpEnvProvider value={env}><Page /></CpEnvProvider></LocationProvider>);
}

describe('名單頁：教練管理自己報的隊', () => {
  it('旗標開啟、是報名的教練：出現代填、確認名單、撤回報名與聯絡資料', async () => {
    const { env } = rosterEnv();
    mount(RosterPage, env);
    expect(await screen.findByRole('button', { name: '撤回報名' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '代為新增球員' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '確認名單' })).toBeTruthy();
    const contact = document.querySelector('[data-coach-contact]');
    expect(contact?.textContent).toContain('陳教練');
    expect(contact?.textContent).toContain('0912-000-000');
  });

  it('教練路徑不讀 rosterPrivate（不帶 enId 的列表會被 Rules 拒絕）', async () => {
    const { env, listRosterPrivate } = rosterEnv();
    mount(RosterPage, env);
    await screen.findByRole('button', { name: '撤回報名' });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(listRosterPrivate).not.toHaveBeenCalled();
  });

  it('代填球員去識別（後端 removeProxyPlayerData 不開放給教練）：教練的名單頁沒有這個入口', async () => {
    const { env } = rosterEnv();
    mount(RosterPage, env);
    await screen.findByRole('button', { name: '撤回報名' });
    expect(document.querySelector('[data-cp-removal]')).toBeNull();
    expect(screen.queryByRole('button', { name: /去識別|移除個資|清除資料/ })).toBeNull();
    expect(document.body.textContent).not.toMatch(/去識別/);
  });

  it('旗標關閉：不讀 entryPrivate，畫面跟一般成員一樣', async () => {
    flag.coach = false;
    const { env, getEntryPrivate } = rosterEnv();
    mount(RosterPage, env);
    await screen.findByRole('heading', { name: '示範隊A' });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(getEntryPrivate).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '撤回報名' })).toBeNull();
    expect(screen.queryByRole('button', { name: '代為新增球員' })).toBeNull();
    expect(document.querySelector('[data-coach-contact]')).toBeNull();
  });

  it.each([
    ['別的教練報的', { priv: priv({ registeredByUid: 'uid_other' }) }],
    ['讀不到私密文件', { priv: null }],
    ['代表報的隊', { regRole: 'rep' as const }],
    ['主站已不是教練', { units: units([]) }],
  ])('%s：沒有管理按鈕', async (_name, opts) => {
    const { env } = rosterEnv(opts);
    mount(RosterPage, env);
    await screen.findByRole('heading', { name: '示範隊A' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole('button', { name: '撤回報名' })).toBeNull();
    expect(screen.queryByRole('button', { name: '代為新增球員' })).toBeNull();
    expect(document.querySelector('[data-coach-contact]')).toBeNull();
  });

  it('代表照代表處理：不讀 entryPrivate，照樣有管理按鈕、沒有教練聯絡資料卡', async () => {
    const { env, getEntryPrivate } = rosterEnv({ actor: repActor });
    mount(RosterPage, env);
    expect(await screen.findByRole('button', { name: '撤回報名' })).toBeTruthy();
    expect(getEntryPrivate).not.toHaveBeenCalled();
    expect(document.querySelector('[data-coach-contact]')).toBeNull();
  });
});

describe('pickCoachEntries（詳情頁我的報隊裡教練報的隊）', () => {
  const row = (id: string, regRole?: 'rep' | 'coach') => ({
    id, dvId: 'dv_adult', teamId: 'club_a', name: id, status: 'pending' as const, rosterCount: 0, rosterConfirmed: false, teamLogo: null,
    ...(regRole ? { regRole } : {}),
  });
  it('只留本人以 coach 報、公開報隊也是 coach 的', () => {
    const privs = [priv({ id: 'en_1' }), priv({ id: 'en_2', registeredByUid: 'uid_other' }), priv({ id: 'en_3', regRole: 'rep' }), priv({ id: 'en_4' })];
    const rows = [row('en_1', 'coach'), row('en_2', 'coach'), row('en_3', 'coach'), row('en_4', 'rep'), row('en_5', 'coach')];
    expect(pickCoachEntries(privs, rows, 'uid_coach').map((r) => r.id)).toEqual(['en_1']);
  });
});
