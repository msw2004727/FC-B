// 主辦審核看得到批量加入的提醒（站長 12-09：全部只提醒，主辦看得到）：待審隊卡寫「年齡不符 N 人」「未成年待補同意 N 人」。

import { cleanup, render, screen, waitFor } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import coreZh from '@/i18n/messages/zh-TW.json';
import { AppConfirmHost, _resetAppConfirmForTest } from '@/ui/AppConfirm';
import type { RosterPrivateOfEntry } from '../data/types';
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

function row(over: Partial<RosterPrivateOfEntry>): RosterPrivateOfEntry {
  return { id: 'pl', uid: 'u', note: null, isMinor: false, guardianConsent: null, hasRealName: false, ageEligible: null, ageUnknown: false, source: 'bulk-club', ...over };
}

function envWith(listPriv: (cid: string, enId: string, teamId: string) => Promise<RosterPrivateOfEntry[]>): CpInjectedEnv {
  const env = screenEnv('host-pending', idleActions());
  const bundle = env.bundle!;
  const entries = bundle.entries.map((entry) => ({ ...entry, rosterCount: entry.status === 'pending' ? 3 : entry.rosterCount }));
  return {
    ...env,
    preview: { ...env.preview, manageTab: 'pending' },
    bundle: { ...bundle, entries },
    repo: { ...env.repo, listRosterPrivateOfEntry: vi.fn(listPriv) },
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

describe('主辦審核：批量加入提醒人數', () => {
  it('待審隊卡寫年齡不符與未成年待補同意人數；沒有就不寫', async () => {
    const env = envWith(async () => [
      row({ id: 'a', ageEligible: false }),
      row({ id: 'b', isMinor: true, guardianConsent: false }),
      row({ id: 'c', isMinor: true, guardianConsent: true, hasRealName: true }),
    ]);
    mount(env);
    expect(await screen.findAllByText('年齡不符 1 人')).not.toHaveLength(0);
    expect(screen.getAllByText('未成年待補同意 1 人')).not.toHaveLength(0);
    // 組別沒要求真名：不寫待補真名
    expect(screen.queryByText(/待補真名 \d+ 人/)).toBeNull();
    const read = env.repo.listRosterPrivateOfEntry as ReturnType<typeof vi.fn>;
    const pending = env.bundle!.entries.filter((entry) => entry.status === 'pending');
    expect(read).toHaveBeenCalledTimes(pending.length);
    for (const entry of pending) expect(read).toHaveBeenCalledWith(env.bundle!.competition!.id, entry.id, entry.teamId);
  });

  it('要求真名的組別：同一排另寫待補真名人數（未成年待補同意的人不重算）', async () => {
    const base = envWith(async () => [
      row({ id: 'a', ageEligible: false }),
      row({ id: 'b', isMinor: true, guardianConsent: false }),
      row({ id: 'c', isMinor: true, guardianConsent: true, hasRealName: true }),
    ]);
    const bundle = base.bundle!;
    const env = { ...base, bundle: { ...bundle, divisions: bundle.divisions.map((dv) => ({ ...dv, requireRealName: true })) } };
    mount(env);
    expect(await screen.findAllByText('待補真名 1 人')).not.toHaveLength(0);
    const chip = screen.getAllByText('待補真名 1 人')[0]!;
    expect(chip.closest('[data-host-attn]')?.textContent).toContain('年齡不符 1 人');
  });

  it('讀取失敗或沒有人要留意：不寫任何提醒，不影響審核', async () => {
    const env = envWith(async () => { throw new Error('offline'); });
    mount(env);
    await waitFor(() => expect(env.repo.listRosterPrivateOfEntry).toHaveBeenCalled());
    expect(screen.queryByText(/年齡不符 \d+ 人|未成年待補同意/)).toBeNull();
    expect(screen.getAllByRole('button', { name: '核准' }).length).toBeGreaterThan(0);
  });
});
