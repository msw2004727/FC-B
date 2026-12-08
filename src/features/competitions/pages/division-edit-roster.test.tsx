import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import type { ComponentType } from 'preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import coreZh from '@/i18n/messages/zh-TW.json';
import { CpCallError } from '../data/cp-callables';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { idleActions, screenEnv } from '../testing/screen-fixtures';
import { loadCompetitionsDict } from '../i18n';
import cpZh from '../locales-lazy/zh-TW.json';
import JoinRosterPage from './JoinRosterPage';
import RosterPage from './RosterPage';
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

// 主站生日來源：由每個案例自行決定，預設為 null（沒有生日）。
const birthdayBox = vi.hoisted(() => ({
  load: null as null | ((uid: string) => Promise<string | null>),
}));

vi.mock('../rep-clubs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../rep-clubs')>();
  return {
    ...actual,
    loadMyRosterProfile: (uid: string) => (birthdayBox.load ? birthdayBox.load(uid) : Promise.resolve(null))
      .then((birthday: string | null) => ({ ...({ birthday: null, lineDisplayName: null, displayName: null, role: null, stealth: false }), birthday })),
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

function spyActions() {
  const actions = idleActions();
  return {
    ...actions,
    joinRoster: vi.fn(actions.joinRoster),
    addRosterByRep: vi.fn(actions.addRosterByRep),
    leaveRoster: vi.fn(actions.leaveRoster),
    updateRosterNickname: vi.fn(actions.updateRosterNickname),
    syncRosterName: vi.fn(actions.syncRosterName),
    confirmRoster: vi.fn(actions.confirmRoster),
    unconfirmRoster: vi.fn(actions.unconfirmRoster),
    withdrawEntry: vi.fn(actions.withdrawEntry),
    // 重新核對年齡：預設回 updated:0, needsProxy:[]，各案需要時再 mockResolvedValue 覆寫。
    recheckRosterAge: vi.fn(async (input: { cid: string; enId: string }) => ({ ...input, updated: 0, needsProxy: [] as string[] })),
  };
}

function mount(Component: ComponentType<unknown>, env: CpInjectedEnv, routeUrl: string): ReturnType<typeof render> {
  history.replaceState(null, '', routeUrl);
  return render(
    <LocationProvider>
      <CpEnvProvider value={env}>
        <Component />
      </CpEnvProvider>
    </LocationProvider>,
  );
}

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

afterEach(() => {
  cleanup();
});

describe('division-edit-roster', () => {
  describe('JoinRosterPage：無年齡限制的組別不顯示未成年流程', () => {
    it('主站生日 10 歲也不出現監護同意勾選', async () => {
      birthdayBox.load = async () => '2016-05-20';
      const actions = spyActions();
      const env = screenEnv('form-self-adult', actions);
      const view = mount(JoinRosterPage, env, '/competitions/cup/entries/en_a/join');
      await waitFor(() => { expect(view.container.textContent ?? '').not.toMatch(/監護人同意/); });
      expect(screen.queryByRole('checkbox', { name: /監護人同意/ })).toBeNull();
      expect(view.container.textContent ?? '').not.toContain(dict['competitions.minorPublic']);
    });

    it('有年齡限制的組別維持未成年流程', async () => {
      birthdayBox.load = async () => '2016-05-20';
      const actions = spyActions();
      const env = screenEnv('form-self-minor', actions);
      if (env.bundle) {
        env.bundle = {
          ...env.bundle,
          divisions: env.bundle.divisions.map((row) => ({ ...row, minAge: 10 })),
        };
      }
      const view = mount(JoinRosterPage, env, '/competitions/cup/entries/en_a/join');
      await waitFor(() => { expect(view.container.textContent ?? '').toContain(dict['competitions.guardianConsent']); });
    });
  });

  describe('RosterPage：fixNeeded 顯示需調整與重新核對', () => {
    it('已核准且 fixNeeded 顯示 needsFixBar，按下重新核對顯示結果與球員標籤', async () => {
      const actions = spyActions();
      actions.recheckRosterAge.mockResolvedValue({ cid: 'cup', enId: 'en_a', updated: 2, needsProxy: ['pl_1'] });
      const env = screenEnv('roster-ready', actions);
      if (env.bundle) {
        env.bundle = {
          ...env.bundle,
          entries: env.bundle.entries.map((row) => ({ ...row, status: 'approved', fixNeeded: true })),
          divisions: env.bundle.divisions.map((row) => ({ ...row, minAge: 10 })),
        };
      }
      const view = mount(RosterPage, env, '/competitions/cup/entries/en_a');
      await waitFor(() => { expect(view.container.querySelector('[data-needs-fix]')).not.toBeNull(); });
      expect(view.container.textContent ?? '').toContain(dict['competitions.needsFixBar']);
      const recheckBtn = screen.getByRole('button', { name: dict['competitions.recheckAge'] });
      fireEvent.click(recheckBtn);
      await waitFor(() => { expect(actions.recheckRosterAge).toHaveBeenCalledWith({ cid: 'cup', enId: 'en_a' }); });
      await waitFor(() => {
        expect(view.container.textContent ?? '').toContain(dict['competitions.recheckDone']!.replace('{n}', '2'));
      });
      expect(view.container.textContent ?? '').toContain(dict['competitions.recheckProxy']!.replace('{n}', '1'));
      // 球員列除了 minor 應有額外 needsFix 標籤（以「需調整」檢核；name 對應 StatusTag 內容）。
      expect(view.container.textContent ?? '').toContain(dict['competitions.needsFix']);
    });

    it('組別沒開年齡限制（只收緊真名）：顯示需調整提示，但不給「重新核對年齡」鈕', async () => {
      const actions = spyActions();
      const env = screenEnv('roster-ready', actions);
      if (env.bundle) {
        env.bundle = {
          ...env.bundle,
          entries: env.bundle.entries.map((row) => ({ ...row, status: 'approved', fixNeeded: true })),
        };
      }
      const view = mount(RosterPage, env, '/competitions/cup/entries/en_a');
      await waitFor(() => { expect(view.container.querySelector('[data-needs-fix]')).not.toBeNull(); });
      expect(screen.queryByRole('button', { name: dict['competitions.recheckAge'] })).toBeNull();
    });

    describe('缺真名標示（只收緊 requireRealName）', () => {
      function envFor(opts: { fixNeeded: boolean; requireRealName: boolean; read: (cid: string, enId: string) => Promise<string[]> }) {
        const env = screenEnv('roster-ready', spyActions());
        const read = vi.fn(opts.read);
        env.bundle = {
          ...env.bundle!,
          entries: env.bundle!.entries.map((row) => ({ ...row, status: 'approved' as const, fixNeeded: opts.fixNeeded })),
          divisions: env.bundle!.divisions.map((row) => ({ ...row, requireRealName: opts.requireRealName })),
        };
        env.repo = { ...env.repo, listRosterMissingRealName: read };
        return { env, read };
      }

      it('fixNeeded 且要求真名：讀一次，缺真名的球員列標「需調整」，其他列不標', async () => {
        const { env, read } = envFor({ fixNeeded: true, requireRealName: true, read: async () => ['pl_1'] });
        const view = mount(RosterPage, env, '/competitions/cup/entries/en_a');
        await waitFor(() => { expect(view.container.querySelectorAll('[data-roster-row]').length).toBeGreaterThan(1); });
        await waitFor(() => {
          const tagged = [...view.container.querySelectorAll('[data-roster-row]')].filter((li) => (li.textContent ?? '').includes(dict['competitions.needsFix']!));
          expect(tagged).toHaveLength(1);
        });
        expect(read).toHaveBeenCalledTimes(1);
        expect(read).toHaveBeenCalledWith('cup', 'en_a', 'club_a');
      });

      it('fixNeeded 已是 false，但確認名單被後端回「缺真名」：讀一次並標出缺真名的球員；讀取失敗不擋頁', async () => {
        const { env, read } = envFor({ fixNeeded: false, requireRealName: true, read: async () => ['pl_1'] });
        env.actions = { ...env.actions, confirmRoster: vi.fn(async () => { throw new CpCallError('ROSTER_NEEDS_FIX', { reason: 'realName', players: 1 }); }) };
        const view = mount(RosterPage, env, '/competitions/cup/entries/en_a');
        await waitFor(() => { expect(view.container.textContent ?? '').toContain(dict['competitions.currentCount']); });
        expect(read).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: dict['competitions.confirmRoster'] }));
        await waitFor(() => { expect(read).toHaveBeenCalledTimes(1); });
        await waitFor(() => {
          const tagged = [...view.container.querySelectorAll('[data-roster-row]')].filter((li) => (li.textContent ?? '').includes(dict['competitions.needsFix']!));
          expect(tagged).toHaveLength(1);
        });
        cleanup();
        const bad = envFor({ fixNeeded: false, requireRealName: true, read: async () => { throw new Error('boom'); } });
        bad.env.actions = { ...bad.env.actions, confirmRoster: vi.fn(async () => { throw new CpCallError('ROSTER_NEEDS_FIX', { reason: 'realName', players: 1 }); }) };
        const view2 = mount(RosterPage, bad.env, '/competitions/cup/entries/en_a');
        await waitFor(() => { expect(view2.container.textContent ?? '').toContain(dict['competitions.currentCount']); });
        fireEvent.click(screen.getByRole('button', { name: dict['competitions.confirmRoster'] }));
        await waitFor(() => { expect(view2.container.textContent ?? '').toContain(dict['competitions.loadFailed']); });
        expect(view2.container.textContent ?? '').toContain(dict['competitions.currentCount']);
      });

      it('fixNeeded 沒有、或組別沒要求真名：完全不讀', async () => {
        for (const o of [{ fixNeeded: false, requireRealName: true }, { fixNeeded: true, requireRealName: false }]) {
          const { env, read } = envFor({ ...o, read: async () => ['pl_1'] });
          const view = mount(RosterPage, env, '/competitions/cup/entries/en_a');
          await waitFor(() => { expect(view.container.textContent ?? '').toContain(dict['competitions.currentCount']); });
          expect(read).not.toHaveBeenCalled();
          cleanup();
        }
      });

      it('讀取失敗：不標球員、不擋頁，顯示「讀取失敗」', async () => {
        const { env } = envFor({ fixNeeded: true, requireRealName: true, read: async () => { throw new Error('boom'); } });
        const view = mount(RosterPage, env, '/competitions/cup/entries/en_a');
        await waitFor(() => { expect(view.container.textContent ?? '').toContain(dict['competitions.loadFailed']); });
        expect(view.container.textContent ?? '').toContain(dict['competitions.needsFixBar']);
        expect(view.container.textContent ?? '').not.toContain(dict['competitions.needsFix'] + '</');
        const tagged = [...view.container.querySelectorAll('[data-roster-row]')].filter((li) => (li.textContent ?? '').includes(dict['competitions.needsFix']!));
        expect(tagged).toHaveLength(0);
      });
    });

    it('fixNeeded 沒有時不顯示 needsFixBar', async () => {
      const actions = spyActions();
      const env = screenEnv('roster-ready', actions);
      const view = mount(RosterPage, env, '/competitions/cup/entries/en_a');
      await waitFor(() => { expect(view.container.textContent ?? '').toContain(dict['competitions.currentCount']); });
      expect(view.container.querySelector('[data-needs-fix]')).toBeNull();
      expect(view.container.textContent ?? '').not.toContain(dict['competitions.needsFixBar']);
    });
  });

  describe('CompetitionManagePage：fixNeeded 與 removedDivisions', () => {
    it('已核准面板的 fixNeeded 隊顯示「需調整」標籤', async () => {
      const actions = spyActions();
      const env = screenEnv('host-approved', actions);
      if (env.bundle) {
        env.bundle = {
          ...env.bundle,
          entries: env.bundle.entries.map((row) => ({ ...row, status: 'approved', rosterConfirmed: false, fixNeeded: true })),
        };
      }
      const view = mount(CompetitionManagePage, env, '/competitions/cup/manage');
      await waitFor(() => { expect(view.container.textContent ?? '').toContain(dict['competitions.needsFix']); });
    });

    it('組別不在 divisions 但有 removedDivisions 名稱時顯示該名稱', async () => {
      const actions = spyActions();
      const env = screenEnv('host-approved', actions);
      if (env.bundle) {
        env.bundle = {
          ...env.bundle,
          entries: env.bundle.entries.map((row) => ({ ...row, dvId: 'dv_x' })),
          competition: env.bundle.competition
            ? { ...env.bundle.competition, removedDivisions: [{ dvId: 'dv_x', name: '已移組別X' }] }
            : env.bundle.competition,
        };
      }
      const view = mount(CompetitionManagePage, env, '/competitions/cup/manage');
      await waitFor(() => { expect(view.container.textContent ?? '').toContain('已移組別X'); });
    });

    it('組別不在 divisions 也沒有 removedDivisions 名稱時顯示「已移除的組別」', async () => {
      const actions = spyActions();
      const env = screenEnv('host-approved', actions);
      if (env.bundle) {
        env.bundle = {
          ...env.bundle,
          entries: env.bundle.entries.map((row) => ({ ...row, dvId: 'dv_y' })),
          competition: env.bundle.competition
            ? { ...env.bundle.competition, removedDivisions: [{ dvId: 'dv_x', name: '別組' }] }
            : env.bundle.competition,
        };
      }
      const view = mount(CompetitionManagePage, env, '/competitions/cup/manage');
      await waitFor(() => { expect(view.container.textContent ?? '').toContain(dict['competitions.divRemoved']); });
    });
  });
});
