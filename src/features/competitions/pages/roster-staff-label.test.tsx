// FC-B 賽事名單職員身份（站長 12-09 方案 B）：有站上層級身份的列加 crs 色系與職稱標籤；一般用戶與舊資料沒有。
import { cleanup, render } from '@testing-library/preact';
import type { ComponentType } from 'preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import coreZh from '@/i18n/messages/zh-TW.json';
import { AppConfirmHost, _resetAppConfirmForTest } from '@/ui/AppConfirm';
import type { RosterPublicDoc } from '../data/types';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { loadCompetitionsDict } from '../i18n';
import cpZh from '../locales-lazy/zh-TW.json';
import { memberActor, screenEnv } from '../testing/screen-fixtures';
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

describe('名單頁：職員身份整列色系＋職稱標籤', () => {
  it('六種身份各給 crs-<role> 與對應職稱；一般用戶、舊資料、白名單外的值沒有', () => {
    const roles = ['coach', 'captain', 'team_leader', 'venue_owner', 'admin', 'super_admin'] as const;
    const rows = [
      ...roles.map((role, i) => makeRow({ id: `pl_${role}`, number: i + 1, displayName: `示範${i}`, role })),
      makeRow({ id: 'pl_user', number: 20, displayName: '一般', role: 'user' }),
      makeRow({ id: 'pl_old', number: 21, displayName: '舊列', role: undefined }),
      makeRow({ id: 'pl_bad', number: 22, displayName: '怪值', role: 'hacker' }),
    ];
    mount(RosterPage, envWithRows(rows, []));
    const items = [...document.querySelectorAll<HTMLElement>('[data-roster-row]')];
    expect(items).toHaveLength(9);
    const want: Record<string, string> = {
      coach: dict['ui.userTag.role.coach']!,
      captain: dict['ui.userTag.role.captain']!,
      team_leader: dict['ui.userTag.role.team_leader']!,
      venue_owner: dict['ui.userTag.role.venue_owner']!,
      admin: dict['ui.userTag.role.admin']!,
      super_admin: dict['ui.userTag.role.super_admin']!,
    };
    roles.forEach((role, i) => {
      const li = items[i]!;
      expect(li.classList.contains('crs')).toBe(true);
      expect(li.classList.contains(`crs-${role}`)).toBe(true);
      const labels = li.querySelectorAll<HTMLElement>('[data-staff-label]');
      expect(labels).toHaveLength(1);
      expect(labels[0]!.textContent).toBe(want[role]);
      expect(labels[0]!.className).toBe(`crs-lab crs-${role}`);
      // 職稱在名字之後、位置之前
      expect(labels[0]!.previousElementSibling?.classList.contains('cps-player__name')).toBe(true);
      expect(labels[0]!.nextElementSibling?.classList.contains('cps-player__pos')).toBe(true);
    });
    for (const li of items.slice(6)) {
      expect(li.className).toBe('cps-li cps-player');
      expect(li.querySelector('[data-staff-label]')).toBeNull();
    }
  });

  it('職稱字取自全域字典且非空（不是 key 本身）', () => {
    for (const role of ['coach', 'captain', 'team_leader', 'venue_owner', 'admin', 'super_admin']) {
      const text = dict[`ui.userTag.role.${role}`];
      expect(text && text.length > 0 && !text.startsWith('ui.')).toBe(true);
    }
  });

  it('賽事職務排在站上層級前、全部顯示，列色系跟第一顆', () => {
    mount(RosterPage, envWithRows([
      makeRow({ id: 'pl_cp_mix', number: 30, displayName: '混合', role: 'coach', cpRoles: ['referee', 'host'] }),
    ]));
    const li = document.querySelector<HTMLElement>('[data-roster-row]')!;
    expect(li.classList.contains('crs')).toBe(true);
    expect(li.classList.contains('crs-m')).toBe(true);
    expect(li.classList.contains('crs-host')).toBe(true);
    const labels = [...li.querySelectorAll<HTMLElement>('[data-staff-label]')];
    expect(labels.map((el) => el.textContent)).toEqual([
      dict['competitions.host']!,
      dict['competitions.roleReferee']!,
      dict['ui.userTag.role.coach']!,
    ]);
    expect(labels.map((el) => el.className)).toEqual([
      'crs-lab crs-host',
      'crs-lab crs-referee',
      'crs-lab crs-coach',
    ]);
  });

  it('單一賽事職務列：列色系跟賽事職務，沒有 crs-m', () => {
    mount(RosterPage, envWithRows([
      makeRow({ id: 'pl_cp_scorer', number: 31, displayName: '計分', role: 'user', cpRoles: ['scorer'] }),
    ]));
    const li = document.querySelector<HTMLElement>('[data-roster-row]')!;
    expect(li.className).toBe('cps-li cps-player crs crs-scorer');
    const labels = li.querySelectorAll<HTMLElement>('[data-staff-label]');
    expect(labels).toHaveLength(1);
    expect(labels[0]!.textContent).toBe(dict['competitions.roleScorer']);
  });

  it('只有 coHost 賽事職務、站上層級缺：顯示一顆 coHost', () => {
    mount(RosterPage, envWithRows([
      makeRow({ id: 'pl_cp_cohost', number: 32, displayName: '共同主持', cpRoles: ['coHost'] }),
    ]));
    const li = document.querySelector<HTMLElement>('[data-roster-row]')!;
    const labels = li.querySelectorAll<HTMLElement>('[data-staff-label]');
    expect(labels).toHaveLength(1);
    expect(labels[0]!.textContent).toBe(dict['competitions.roleCoHost']);
    expect(labels[0]!.className).toBe('crs-lab crs-coHost');
  });
});
