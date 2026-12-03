// 賽事規則頁（站長 12-03 甲）：唯讀規則、詳情頁資訊卡全階段保留與報名狀態標籤。
import type { JSX } from 'preact';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { LocationProvider } from 'preact-iso';

vi.mock('firebase/functions', () => ({
  httpsCallable: () => async () => ({ data: {} }),
}));
import type { DivisionDoc } from '../data/types';
import { loadCompetitionsDict } from '../i18n';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { createFakeCpRepo } from '../testing/fake-cp-repo';
import { competition, idleActions, memberActor, NOW, REG_CLOSE, screenEnv } from '../testing/screen-fixtures';
import CompetitionDetailPage from './CompetitionDetailPage';
import CompetitionRulesPage from './CompetitionRulesPage';

function dv(partial: Partial<DivisionDoc> & Pick<DivisionDoc, 'dvId' | 'name'>): DivisionDoc {
  return {
    playersOnField: 5,
    maxTeams: 8,
    rosterMin: 7,
    rosterMax: 12,
    minAge: null,
    maxAge: null,
    requireRealName: false,
    feePerTeam: 0,
    entryCount: 0,
    approvedCount: 0,
    order: 0,
    ranking: null,
    ...partial,
  };
}

const PLAIN = dv({ dvId: 'dv_open', name: '公開組', order: 0 });
const CUSTOM = dv({
  dvId: 'dv_u12',
  name: 'U12 組',
  order: 1,
  minAge: 9,
  maxAge: 12,
  requireRealName: true,
  maxTeams: 6,
  rosterMin: 8,
  rosterMax: 14,
  schedBreak: { start: '12:00', end: '13:00' },
  rulesRaw: {
    points: { win: 2, draw: 1, loss: 0, note: null },
    walkover: { scoreFor: 3, scoreAgainst: 0, awardPoints: 2, penaltyPoints: -1, countInGoalStats: false, note: '逾時 10 分鐘判棄權' },
    tieBreak: { preset: 'goalDiffFirst', criteria: ['points', 'goalDiff', 'goalsFor', 'headToHeadPoints', 'manual'], h2hScope: 'miniLeagueThenRestart', note: null },
  },
});

function repo(extra: Partial<Parameters<typeof createFakeCpRepo>[0]> = {}) {
  return createFakeCpRepo({
    competitions: [competition({ id: 'cup' })],
    divisions: { cup: [PLAIN, CUSTOM] },
    staff: { cup: [{ uid: 'uid_host', roles: ['host'] }] },
    ...extra,
  });
}

function draw(env: CpInjectedEnv, node: JSX.Element) {
  return render(
    <LocationProvider>
      <CpEnvProvider value={env}>{node}</CpEnvProvider>
    </LocationProvider>,
  );
}

function rowsOf(card: Element): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of card.querySelectorAll('.cps-row')) {
    out[row.querySelector('dt')?.textContent ?? ''] = (row.querySelector('dd')?.textContent ?? '').trim();
  }
  return out;
}

function button(name: string, root: ParentNode = document): HTMLButtonElement {
  const found = [...root.querySelectorAll('button')].find((node) => (node.textContent ?? '').trim() === name);
  if (!found) throw new Error(`找不到按鈕：${name}`);
  return found as HTMLButtonElement;
}

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('賽事規則頁（唯讀）', () => {
  it('預設組與自訂組逐列顯示；讀取＝賽事、組別', async () => {
    const r = repo();
    const view = draw({ actor: memberActor, repo: r, actions: idleActions(), route: { cid: 'cup' }, now: NOW }, <CompetitionRulesPage />);
    expect(await screen.findByText('公開組')).toBeTruthy();
    const cards = [...view.container.querySelectorAll('.cps-card')];
    expect(cards).toHaveLength(3);
    expect(rowsOf(cards[0] as Element)['報名期間']).toContain('至');
    expect(rowsOf(cards[1] as Element)).toEqual({
      隊數上限: '8 隊',
      名單人數: '7–12 人',
      年齡限制: '不限',
      球員真名: '不必填',
      中午休息: '未安排',
      積分: '勝 3　和 1　負 0',
      同分排序: '先比積分，高者在前積分相同，比直接對戰積分再比直接對戰淨勝再比全組淨勝再比進球同分且條件用盡時由主辦裁定',
      棄權: '判 2：0　計入進失球勝方 3 分　棄權方 0 分',
    });
    expect(rowsOf(cards[2] as Element)).toMatchObject({
      隊數上限: '6 隊',
      名單人數: '8–14 人',
      年齡限制: '9–12 歲',
      球員真名: '必填',
      中午休息: '12:00–13:00',
      積分: '勝 2　和 1　負 0',
      棄權: '判 3：0　不計入進失球勝方 2 分　棄權方扣 1 分逾時 10 分鐘判棄權',
    });
    expect(rowsOf(cards[2] as Element)['同分排序']).toContain('積分相同，比全組淨勝');
    expect(r.calls()).toEqual(['getCompetition', 'listDivisions']);
    // 一般會員沒有修改鈕
    expect(view.container.querySelector('[data-cp-rules-editor]')).toBeNull();
    expect([...view.container.querySelectorAll('button')].some((b) => b.textContent === '修改規則')).toBe(false);
  });

  it('報名截止後報名期間列標「報名已結束」', async () => {
    const view = draw({ actor: memberActor, repo: repo(), actions: idleActions(), route: { cid: 'cup' }, now: REG_CLOSE + 60_000 }, <CompetitionRulesPage />);
    await screen.findByText('公開組');
    const card = view.container.querySelector('.cps-card') as Element;
    expect(card.querySelector('.d2-tag--closed')?.textContent).toBe('報名已結束');
  });
});

describe('詳情頁資訊卡（站長 12-03）', () => {
  it('招募期：資訊卡有「賽事規則」入口，報名中不標狀態', async () => {
    const view = draw(screenEnv('real-recruit'), <CompetitionDetailPage />);
    const entry = await waitFor(() => button('賽事規則', view.container));
    const card = entry.closest('.cps-card') as Element;
    expect(rowsOf(card)['報名期間']).toBeTruthy();
    expect(card.querySelector('.d2-tag--closed, .d2-tag--next')).toBeNull();
  });

  it('預熱中：資訊卡仍在，報名期間標「報名已結束」，沒有報隊鈕', async () => {
    const view = draw(screenEnv('real-warm'), <CompetitionDetailPage />);
    const entry = await waitFor(() => button('賽事規則', view.container));
    const card = entry.closest('.cps-card') as Element;
    expect(card.querySelector('.d2-tag--closed')?.textContent).toBe('報名已結束');
    expect(Object.keys(rowsOf(card))).toEqual(expect.arrayContaining(['報名期間', '比賽期間', '場地']));
    expect([...card.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual(['賽事規則']);
  });
});
