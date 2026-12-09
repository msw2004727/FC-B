// 報隊管理預設分頁（站長 12-09）：待審 > 已核准 > 已拒絕，只在第一次載入定一次；之後審核或使用者點的分頁都不被跳回。

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import type { ComponentType } from 'preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import coreZh from '@/i18n/messages/zh-TW.json';
import { AppConfirmHost, _resetAppConfirmForTest } from '@/ui/AppConfirm';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { loadCompetitionsDict } from '../i18n';
import cpZh from '../locales-lazy/zh-TW.json';
import { idleActions, screenEnv } from '../testing/screen-fixtures';
import CompetitionManagePage from './CompetitionManagePage';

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

type Status = 'pending' | 'approved' | 'rejected';

/** host 管理資料只留指定狀態的報名；不帶 preview.manageTab，走真正的預設。async＝不注入 bundle，改從 repo 讀（正式路徑）。 */
function envWith(keep: Status[], opts: { async?: boolean } = {}): CpInjectedEnv {
  const env = screenEnv('host-pending', idleActions());
  const bundle = env.bundle!;
  const entries = bundle.entries.filter((row) => (keep as string[]).includes(row.status));
  if (!opts.async) return { ...env, preview: undefined, bundle: { ...bundle, entries } };
  return {
    ...env,
    preview: undefined,
    bundle: undefined,
    repo: {
      ...env.repo,
      getCompetition: async () => bundle.competition,
      listDivisions: async () => bundle.divisions,
      listEntries: async () => entries,
      getStaff: async () => bundle.staff,
      listEntryPrivate: async () => bundle.privates,
    },
  };
}

function mount(env: CpInjectedEnv) {
  return render(
    <LocationProvider>
      <CpEnvProvider value={env}>
        <CompetitionManagePage />
        <AppConfirmHost />
      </CpEnvProvider>
    </LocationProvider>,
  );
}

function selectedTab(): string {
  return screen.getAllByRole('tab').find((tab) => tab.getAttribute('aria-selected') === 'true')?.textContent ?? '';
}

describe('報隊管理預設分頁', () => {
  it.each([
    [['pending', 'approved', 'rejected'], '待審'],
    [['pending'], '待審'],
    [['approved', 'rejected'], '已核准'],
    [['approved'], '已核准'],
    [['rejected'], '已拒絕'],
    [[], '待審'],
  ] as [Status[], string][])('有 %j → 停「%s」', async (keep, label) => {
    mount(envWith(keep));
    await waitFor(() => expect(selectedTab()).toContain(label));
  });

  it('正式路徑（從 repo 讀）：沒待審、有已核准 → 停已核准', async () => {
    mount(envWith(['approved', 'rejected'], { async: true }));
    await waitFor(() => expect(selectedTab()).toContain('已核准'));
  });

  it('正式路徑：只有已拒絕 → 停已拒絕', async () => {
    mount(envWith(['rejected'], { async: true }));
    await waitFor(() => expect(selectedTab()).toContain('已拒絕'));
  });

  it('核准掉最後一筆待審後不自動跳到已核准', async () => {
    const env = envWith(['pending', 'approved']);
    env.bundle = { ...env.bundle!, entries: env.bundle!.entries.filter((row) => row.id !== 'en_pb') };
    mount(env);
    await waitFor(() => expect(selectedTab()).toContain('待審 1'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '核准' })); });
    await waitFor(() => expect(selectedTab()).toContain('待審 0'));
  });

  it('使用者自己點的分頁，資料更新後不被跳回', async () => {
    mount(envWith(['pending', 'approved', 'rejected']));
    await waitFor(() => expect(selectedTab()).toContain('待審'));
    fireEvent.click(screen.getByRole('tab', { name: /已核准/ }));
    await waitFor(() => expect(selectedTab()).toContain('已核准'));
    const toggle = screen.getAllByRole('switch', { name: '標示已繳費' })[0]!;
    await act(async () => { fireEvent.click(toggle); });
    await waitFor(() => expect(toggle.getAttribute('aria-busy')).toBeNull());
    expect(selectedTab()).toContain('已核准');
  });
});
