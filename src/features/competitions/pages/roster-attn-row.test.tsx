// 名單列的補資料提醒：只有一項且說明與標籤同字時回到單行（顧問 §3.1556 F1）。

import { cleanup, render, screen, waitFor } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import coreZh from '@/i18n/messages/zh-TW.json';
import { AppConfirmHost, _resetAppConfirmForTest } from '@/ui/AppConfirm';
import type { RosterPrivateOfEntry, RosterPublicDoc } from '../data/types';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { loadCompetitionsDict } from '../i18n';
import cpZh from '../locales-lazy/zh-TW.json';
import { screenEnv } from '../testing/screen-fixtures';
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

function priv(over: Partial<RosterPrivateOfEntry>): RosterPrivateOfEntry {
  return { id: 'pl', uid: 'u', note: null, isMinor: false, guardianConsent: null, hasRealName: false, ageEligible: null, ageUnknown: false, source: 'bulk-club', ...over };
}

function envWith(): CpInjectedEnv {
  const env = screenEnv('roster-ready');
  const rows: RosterPublicDoc[] = [
    { id: 'r1', enId: 'en_a', displayName: '陳一', number: 1, position: null, positionText: null, isMinor: false },
    { id: 'r2', enId: 'en_a', displayName: '陳二', number: 2, position: null, positionText: null, isMinor: false },
    { id: 'r3', enId: 'en_a', displayName: '陳三', number: 3, position: null, positionText: null, isMinor: false, clubRole: 'coach', cpRoles: ['referee'] },
  ];
  const bundle = env.bundle!;
  return {
    ...env,
    bundle: { ...bundle, roster: rows, myPlIds: [], divisions: bundle.divisions.map((dv) => ({ ...dv, minAge: 8, maxAge: 20, requireRealName: true })) },
    repo: {
      ...env.repo,
      listRosterPrivateOfEntry: vi.fn(async () => [
        priv({ id: 'r1' }),
        priv({ id: 'r2', ageEligible: false, hasRealName: true }),
        priv({ id: 'r3', ageEligible: false }),
      ]),
    },
  };
}

describe('名單列提醒：說明和黃色標籤同字時不寫第二行（顧問 §3.1556 F1）', () => {
  it('只有「待補真名」的列只留標籤；說明不同字或有兩項時照寫說明', async () => {
    render(
      <LocationProvider>
        <CpEnvProvider value={envWith()}>
          <RosterPage />
          <AppConfirmHost />
        </CpEnvProvider>
      </LocationProvider>,
    );
    await waitFor(() => expect(document.querySelectorAll('[data-roster-row] .cps-attn-chip')).toHaveLength(3));
    const rowOf = (name: string) => screen.getByText(name).closest('[data-roster-row]')!;
    expect(rowOf('陳一').textContent).toContain('待補真名');
    expect(rowOf('陳一').querySelector('[data-roster-attn]')).toBeNull();
    expect(rowOf('陳二').querySelector('[data-roster-attn]')?.textContent).toBe('年齡不符，請改組別');
    expect(rowOf('陳三').querySelector('[data-roster-attn]')?.textContent).toBe('年齡不符，請改組別；待補真名');
    // 有提醒又有兩顆職稱的列：照樣全部顯示，但不套多標籤縮排（crs-m），名字那行自然換行
    expect(rowOf('陳三').querySelectorAll('[data-staff-label]')).toHaveLength(2);
    expect(rowOf('陳三').className).toContain('crs crs-coach');
    expect(rowOf('陳三').className).not.toContain('crs-m');
  });
});
