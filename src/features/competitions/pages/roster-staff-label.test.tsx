// FC-B 賽事名單職員身份（站長 12-09 方案 B；12-10 加俱樂部職位）：賽事職務 → 俱樂部職位 → 場主；底色以俱樂部職位為主。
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
  it('站上層級只留場主；站上主席／經理／教練與管理員以上不顯示（站長 12-10）；一般用戶、舊資料、白名單外的值沒有', () => {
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
    items.forEach((li, i) => {
      if (roles[i] === 'venue_owner') {
        expect(li.className).toBe('cps-li cps-player crs crs-venue_owner');
        const labels = li.querySelectorAll<HTMLElement>('[data-staff-label]');
        expect(labels).toHaveLength(1);
        expect(labels[0]!.textContent).toBe(dict['ui.userTag.role.venue_owner']);
        expect(labels[0]!.className).toBe('crs-lab crs-venue_owner');
        // 職稱在名字之後、位置之前
        expect(labels[0]!.previousElementSibling?.classList.contains('cps-player__name')).toBe(true);
        expect(labels[0]!.nextElementSibling?.classList.contains('cps-player__pos')).toBe(true);
      } else {
        expect(li.className).toBe('cps-li cps-player');
        expect(li.querySelector('[data-staff-label]')).toBeNull();
      }
    });
  });

  it('俱樂部職位三種：字沿用全域職稱、色系沿用同名職稱，整列底色跟它', () => {
    const club = [['captain', 'captain'], ['leader', 'team_leader'], ['coach', 'coach']] as const;
    mount(RosterPage, envWithRows(club.map(([c], i) => makeRow({ id: `pl_club_${c}`, number: 40 + i, displayName: `俱${i}`, role: 'user', clubRole: c }))));
    const items = [...document.querySelectorAll<HTMLElement>('[data-roster-row]')];
    club.forEach(([, key], i) => {
      expect(items[i]!.className).toBe(`cps-li cps-player crs crs-${key}`);
      const labels = items[i]!.querySelectorAll<HTMLElement>('[data-staff-label]');
      expect(labels).toHaveLength(1);
      expect(labels[0]!.textContent).toBe(dict[`ui.userTag.role.${key}`]);
      expect(labels[0]!.className).toBe(`crs-lab crs-${key}`);
    });
  });

  it('站上身分與俱樂部職位同名、或站上是管理員：只顯示俱樂部那顆', () => {
    mount(RosterPage, envWithRows([
      makeRow({ id: 'pl_dup', number: 50, displayName: '同名', role: 'coach', clubRole: 'coach' }),
      makeRow({ id: 'pl_adm', number: 51, displayName: '管', role: 'admin', clubRole: 'leader' }),
      makeRow({ id: 'pl_vo', number: 52, displayName: '場', role: 'venue_owner', clubRole: 'captain' }),
    ]));
    const items = [...document.querySelectorAll<HTMLElement>('[data-roster-row]')];
    const texts = (li: HTMLElement) => [...li.querySelectorAll<HTMLElement>('[data-staff-label]')].map((el) => el.textContent);
    expect(texts(items[0]!)).toEqual([dict['ui.userTag.role.coach']]);
    expect(texts(items[1]!)).toEqual([dict['ui.userTag.role.team_leader']]);
    // 場主照留在俱樂部職位後面；底色跟俱樂部職位
    expect(texts(items[2]!)).toEqual([dict['ui.userTag.role.captain'], dict['ui.userTag.role.venue_owner']]);
    expect(items[2]!.classList.contains('crs-captain')).toBe(true);
  });

  it('職稱字取自全域字典且非空（不是 key 本身）', () => {
    for (const role of ['coach', 'captain', 'team_leader', 'venue_owner', 'admin', 'super_admin']) {
      const text = dict[`ui.userTag.role.${role}`];
      expect(text && text.length > 0 && !text.startsWith('ui.')).toBe(true);
    }
  });

  it('賽事職務排第一、俱樂部職位第二，整列底色跟俱樂部職位（站長 12-10）', () => {
    mount(RosterPage, envWithRows([
      makeRow({ id: 'pl_cp_mix', number: 30, displayName: '混合', role: 'coach', cpRoles: ['referee', 'host'], clubRole: 'coach' }),
    ]));
    const li = document.querySelector<HTMLElement>('[data-roster-row]')!;
    expect(li.classList.contains('crs')).toBe(true);
    expect(li.classList.contains('crs-m')).toBe(true);
    expect(li.classList.contains('crs-coach')).toBe(true);
    expect(li.classList.contains('crs-host')).toBe(false);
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

  it('沒有俱樂部職位時：底色跟第一顆賽事職務', () => {
    mount(RosterPage, envWithRows([
      makeRow({ id: 'pl_cp_only', number: 32, displayName: '只賽事', role: 'coach', cpRoles: ['referee', 'host'] }),
    ]));
    const li = document.querySelector<HTMLElement>('[data-roster-row]')!;
    expect(li.classList.contains('crs-host')).toBe(true);
    expect([...li.querySelectorAll<HTMLElement>('[data-staff-label]')].map((el) => el.textContent)).toEqual([
      dict['competitions.host']!,
      dict['competitions.roleReferee']!,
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
