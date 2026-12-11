// 組別「允許重複背號」（站長 12-07）：規則頁固定一格、修改規則開關、精靈送出、名單同號標示（只給能管理名單的人）。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import coreZh from '@/i18n/messages/zh-TW.json';
import { installUi4TestLocale } from '@/ui/ui4-test-helpers';
import type { CpActions } from './actions';
import { divisionFromDoc } from './data/cp-repo';
import type { DivisionDoc, RosterPublicDoc } from './data/types';
import { CpEnvProvider } from './env';
import { loadCompetitionsDict } from './i18n';
import cpZh from './locales-lazy/zh-TW.json';
import { divisionDraft } from './pages/edit-competition';
import CompetitionRulesPage from './pages/CompetitionRulesPage';
import RosterPage from './pages/RosterPage';
import { createFakeCpRepo } from './testing/fake-cp-repo';
import { competition, hostActor, idleActions, memberActor, NOW, screenEnv } from './testing/screen-fixtures';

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

vi.mock('./rep-clubs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./rep-clubs')>();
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

installUi4TestLocale();

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function dv(partial: Partial<DivisionDoc> & Pick<DivisionDoc, 'dvId' | 'name'>): DivisionDoc {
  return {
    playersOnField: 5,
    maxTeams: 8,
    rosterMin: 7,
    rosterMax: 12,
    minAge: null,
    maxAge: null,
    requireRealName: false,
    allowDupJersey: false,
    feePerTeam: 0,
    entryCount: 0,
    approvedCount: 0,
    order: 0,
    ranking: null,
    ...partial,
  };
}

function rulesPage(divisions: DivisionDoc[], actions: CpActions = idleActions()) {
  const repo = createFakeCpRepo({
    competitions: [competition({ id: 'cup' })],
    divisions: { cup: divisions },
    staff: { cup: [{ uid: 'uid_host', roles: ['host'] }] },
  });
  return render(
    <LocationProvider>
      <CpEnvProvider value={{ actor: hostActor, repo, actions, route: { cid: 'cup' }, now: NOW }}>
        <CompetitionRulesPage />
      </CpEnvProvider>
    </LocationProvider>,
  );
}

function tileValue(rule: string, root: ParentNode = document): string {
  return (root.querySelector(`[data-cp-rule="${rule}"] [data-v]`)?.textContent ?? '').trim();
}

function button(name: string, root: ParentNode = document): HTMLButtonElement {
  const found = [...root.querySelectorAll('button')].find((node) => (node.textContent ?? '').trim() === name);
  if (!found) throw new Error(`找不到按鈕：${name}`);
  return found as HTMLButtonElement;
}

async function openEditor(dvId: string): Promise<Element> {
  // 補充規則卡在組別卡之前，只點組別卡裡的修改鈕。
  fireEvent.click(document.querySelectorAll('.d2-div .cps-actions button')[0] as HTMLButtonElement);
  return waitFor(() => {
    const el = document.querySelector(`[data-cp-rules-editor="${dvId}"]`);
    if (!el) throw new Error('沒開');
    return el;
  });
}

describe('讀取與送出', () => {
  it('divisionFromDoc：缺值讀成 false，true 照讀', () => {
    const raw = { name: 'A', playersOnField: 5, maxTeams: 8, rosterMin: 7, rosterMax: 12 };
    expect(divisionFromDoc('dv_a', raw)?.allowDupJersey).toBe(false);
    expect(divisionFromDoc('dv_a', { ...raw, allowDupJersey: true })?.allowDupJersey).toBe(true);
  });

  it('編輯賽事草稿帶舊值', () => {
    expect(divisionDraft(dv({ dvId: 'dv_a', name: 'A', allowDupJersey: true })).allowDupJersey).toBe(true);
    expect(divisionDraft(dv({ dvId: 'dv_b', name: 'B' })).allowDupJersey).toBe(false);
  });
});

describe('規則頁：背號重複一格（不論允許與否都顯示）', () => {
  it('不允許顯示「不允許」，允許顯示「允許」，與真名、中午休息同一排', async () => {
    rulesPage([dv({ dvId: 'dv_no', name: '不允許組', order: 0 }), dv({ dvId: 'dv_yes', name: '允許組', order: 1, allowDupJersey: true })]);
    await screen.findByText('允許組');
    const cards = [...document.querySelectorAll('.d2-div')];
    const no = cards.find((c) => (c.textContent ?? '').includes('不允許組')) ?? document;
    const yes = cards.find((c) => (c.textContent ?? '').includes('允許組') && !(c.textContent ?? '').includes('不允許組')) ?? document;
    expect(tileValue('dupJersey', no)).toBe('不允許');
    expect(tileValue('dupJersey', yes)).toBe('允許');
    const row = no.querySelector('[data-cp-rule="dupJersey"]')?.parentElement;
    expect(row?.querySelector('[data-cp-rule="realName"]')).toBeTruthy();
    expect(row?.querySelector('[data-cp-rule="rest"]')).toBeTruthy();
  });
});

describe('修改規則：背號重複開關', () => {
  it('只改開關也能存，送出帶 allowDupJersey、不帶 reason', async () => {
    const setDivisionRules = vi.fn(async () => ({ dvId: 'dv_no', recomputed: false, warnings: [] }));
    rulesPage([dv({ dvId: 'dv_no', name: '不允許組' })], { ...idleActions(), setDivisionRules });
    await screen.findByText('不允許組');
    const sheet = await openEditor('dv_no');
    expect(button('儲存').disabled).toBe(true);
    const toggle = sheet.querySelector('[role="switch"]') as HTMLElement;
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(toggle);
    expect(button('儲存').disabled).toBe(false);
    fireEvent.click(button('儲存'));
    await waitFor(() => expect(setDivisionRules).toHaveBeenCalledTimes(1));
    const arg = (setDivisionRules.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(arg).toMatchObject({ cid: 'cup', dvId: 'dv_no', allowDupJersey: true, reason: undefined });
  });

  it('只改積分時不帶 allowDupJersey', async () => {
    const setDivisionRules = vi.fn(async () => ({ dvId: 'dv_yes', recomputed: false, warnings: [] }));
    rulesPage([dv({ dvId: 'dv_yes', name: '允許組', allowDupJersey: true })], { ...idleActions(), setDivisionRules });
    await screen.findByText('允許組');
    const sheet = await openEditor('dv_yes');
    expect((sheet.querySelector('[role="switch"]') as HTMLElement).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(sheet.querySelector('.ui-stepper__decrease') as HTMLButtonElement);
    fireEvent.click(button('儲存'));
    await waitFor(() => expect(setDivisionRules).toHaveBeenCalledTimes(1));
    const arg = (setDivisionRules.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(arg.allowDupJersey).toBeUndefined();
  });

  it('捷徑「改隊數、名單、年齡、真名」導到編輯賽事', async () => {
    rulesPage([dv({ dvId: 'dv_no', name: '不允許組' })]);
    await screen.findByText('不允許組');
    const sheet = await openEditor('dv_no');
    fireEvent.click(button('改隊數、名單、年齡、真名', sheet));
    await waitFor(() => expect(`${window.location.pathname}${window.location.search}`).toBe('/competitions/new?edit=cup'));
  });
});

describe('名單頁：同號標示', () => {
  function pl(id: string, number: number | null, displayName: string): RosterPublicDoc {
    return { id, enId: 'en_a', displayName, number, position: 'MF', positionText: null, isMinor: false };
  }
  const DUP: RosterPublicDoc[] = [pl('pl_a', 7, '甲'), pl('pl_b', 7, '乙'), pl('pl_c', 9, '丙')];

  function rosterView(allowDupJersey: boolean, member = false) {
    const env = screenEnv('roster-ready');
    if (!env.bundle) throw new Error('fixture 要有 bundle');
    const bundle = {
      ...env.bundle,
      roster: DUP,
      divisions: env.bundle.divisions.map((d) => ({ ...d, allowDupJersey })),
    };
    return render(
      <LocationProvider>
        <CpEnvProvider value={{ ...env, ...(member ? { actor: memberActor } : {}), bundle }}>
          <RosterPage />
        </CpEnvProvider>
      </LocationProvider>,
    );
  }

  it('不允許組＋能管理：兩位同號都標「背號重複」，並有提示句', async () => {
    const view = rosterView(false);
    await waitFor(() => expect(view.container.querySelectorAll('[data-roster-row]').length).toBe(3));
    const rows = [...view.container.querySelectorAll('[data-roster-row]')];
    expect(rows.map((row) => (row.textContent ?? '').includes('背號重複'))).toEqual([true, true, false]);
    expect(view.container.querySelector('[data-jersey-dup]')?.textContent).toBe('有 2 位背號重複，請自行調整');
  });

  it('允許組：不標示', async () => {
    const view = rosterView(true);
    await waitFor(() => expect(view.container.querySelectorAll('[data-roster-row]').length).toBe(3));
    expect(view.container.textContent ?? '').not.toContain('背號重複');
    expect(view.container.querySelector('[data-jersey-dup]')).toBeNull();
  });

  it('一般成員看不到', async () => {
    const view = rosterView(false, true);
    await waitFor(() => expect(view.container.querySelectorAll('[data-roster-row]').length).toBe(3));
    expect(view.container.textContent ?? '').not.toContain('背號重複');
  });
});
