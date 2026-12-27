// 「全部賽程」回前景後要跟著重讀的摘要一起更新；沒展開不多讀。
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { loadCompetitionsDict } from '../i18n';
import type { SummaryEntry } from '../data/types';
import { createFakeCpRepo } from '../testing/fake-cp-repo';
import { competition, idleActions, memberActor } from '../testing/screen-fixtures';
import CompetitionDetailPage, { FOREGROUND_RELOAD_MIN_MS } from './CompetitionDetailPage';

const WARM = Date.parse('2026-12-03T12:00:00+08:00');
const TIMES = {
  regOpenAt: Date.parse('2026-12-01T08:00:00+08:00'),
  regCloseAt: Date.parse('2026-12-02T18:00:00+08:00'),
  firstMatchAt: Date.parse('2026-12-05T09:00:00+08:00'),
  lastMatchAt: Date.parse('2026-12-06T18:00:00+08:00'),
};

function rows(team: string): SummaryEntry[] {
  return [{
    id: 'mt_1', dv: 'dv_1', r: 1, no: 1, k: Date.parse('2026-12-06T10:00:00+08:00'), v: null,
    h: { id: 'en_h', n: team }, a: { id: 'en_a', n: '客隊' }, s: [0, 0], st: 'scheduled', wo: null,
  }];
}

interface Pending {
  cid: string;
  resolve: (value: SummaryEntry[]) => void;
  reject: (error: unknown) => void;
}

let clock = 1_700_000_000_000;
let pending: Pending[] = [];

function makeEnv(cid = 'cup'): CpInjectedEnv {
  const base = createFakeCpRepo({
    competitions: [
      competition({ id: 'cup', name: '示範盃', ...TIMES }),
      competition({ id: 'cup2', name: '第二盃', ...TIMES }),
    ],
  });
  const repo = {
    ...base,
    listSummary: (id: string) => new Promise<SummaryEntry[]>((resolve, reject) => {
      pending.push({ cid: id, resolve, reject });
    }),
  };
  return { actor: memberActor, repo, actions: idleActions(), now: WARM, route: { cid } };
}

function node(env: CpInjectedEnv) {
  return (
    <LocationProvider>
      <CpEnvProvider value={env}>
        <CompetitionDetailPage />
      </CpEnvProvider>
    </LocationProvider>
  );
}

async function flush(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function foreground(): Promise<void> {
  clock += FOREGROUND_RELOAD_MIN_MS;
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await flush();
}

async function press(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: '全部賽程' }));
  await flush();
}

async function settle(run: () => void): Promise<void> {
  await act(async () => {
    run();
  });
  await flush();
}

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

beforeEach(() => {
  pending = [];
  clock = 1_700_000_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('全部賽程回前景', () => {
  it('展開後回前景會重抓並更新', async () => {
    const view = render(node(makeEnv()));
    await press();
    await settle(() => pending[0]!.resolve(rows('舊版隊')));
    expect(view.container.textContent).toContain('舊版隊');

    await foreground();
    expect(pending).toHaveLength(2);
    await settle(() => pending[1]!.resolve(rows('新版隊')));
    expect(view.container.textContent).toContain('新版隊');
    expect(view.container.textContent).not.toContain('舊版隊');
  });

  it('舊請求比新請求晚回來，不蓋掉新結果', async () => {
    const view = render(node(makeEnv()));
    await press();
    await foreground();
    expect(pending).toHaveLength(2);
    await settle(() => pending[1]!.resolve(rows('新版隊')));
    await settle(() => pending[0]!.resolve(rows('舊版隊')));
    expect(view.container.textContent).toContain('新版隊');
    expect(view.container.textContent).not.toContain('舊版隊');
    // 再按一次拿的是快取，也要是新的。
    await press();
    expect(pending).toHaveLength(2);
    expect(view.container.textContent).not.toContain('舊版隊');
  });

  it('重抓失敗保留原畫面，下次回前景再抓', async () => {
    const view = render(node(makeEnv()));
    await press();
    await settle(() => pending[0]!.resolve(rows('舊版隊')));
    await foreground();
    expect(pending).toHaveLength(2);
    await settle(() => pending[1]!.reject(new Error('offline')));
    expect(view.container.textContent).toContain('舊版隊');

    await foreground();
    expect(pending).toHaveLength(3);
    await settle(() => pending[2]!.resolve(rows('新版隊')));
    expect(view.container.textContent).toContain('新版隊');
  });

  it('換賽事不受上一場晚到的結果影響', async () => {
    const env = makeEnv();
    const view = render(node(env));
    await press();
    await foreground();
    view.rerender(node({ ...env, route: { cid: 'cup2' } }));
    await screen.findByRole('heading', { level: 1, name: '第二盃' });
    await press();
    expect(pending.map((item) => item.cid)).toEqual(['cup', 'cup', 'cup2']);
    await settle(() => pending[2]!.resolve(rows('第二盃隊')));
    await settle(() => {
      pending[1]!.resolve(rows('新版隊'));
      pending[0]!.resolve(rows('舊版隊'));
    });
    expect(view.container.textContent).toContain('第二盃隊');
    expect(view.container.textContent).not.toContain('舊版隊');
    expect(view.container.textContent).not.toContain('新版隊');
  });

  it('沒展開時回前景不多讀全部賽程', async () => {
    render(node(makeEnv()));
    await screen.findByRole('button', { name: '全部賽程' });
    await foreground();
    expect(pending).toHaveLength(0);
  });
});
