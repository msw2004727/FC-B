// 賽事規則頁（站長 12-03 甲＋乙）：唯讀規則、主辦改積分與棄權、詳情頁資訊卡全階段保留與報名狀態標籤。
import type { JSX } from 'preact';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { LocationProvider } from 'preact-iso';

vi.mock('firebase/functions', () => ({
  httpsCallable: () => async () => ({ data: {} }),
}));
import type { CpActions } from '../actions';
import { CpCallError } from '../data/cp-callables';
import type { DivisionDoc } from '../data/types';
import { loadCompetitionsDict, makeCompetitionsT } from '../i18n';
import { InfoList } from '../ui/info-list';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { createFakeCpRepo } from '../testing/fake-cp-repo';
import { competition, hostActor, idleActions, memberActor, NOW, REG_CLOSE, REG_OPEN, screenEnv } from '../testing/screen-fixtures';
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
    allowDupJersey: false,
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

/** 規則與資訊項目（站長 12-03 重新設計）：每項 data-cp-rule，標籤 data-k、值 data-v。 */
function rulesIn(card: Element): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of card.querySelectorAll('[data-cp-rule]')) {
    out[(item.querySelector('[data-k]')?.textContent ?? '').trim()] = (item.querySelector('[data-v]')?.textContent ?? '').trim();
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
  it('休息／活動時段（站長 12-08）：一段或每段起訖相同寫起訖、其餘寫段數，格名改「休息時段」', async () => {
    const seg = (start: string, end: string, label: string, date = '2026-12-13') => ({ date, start, end, label });
    const r = repo({ divisions: { cup: [
      { ...PLAIN, schedBreaks: [seg('10:45', '11:05', '四隊大合照'), seg('10:45', '11:05', '四隊大合照', '2026-12-14')] },
      { ...CUSTOM, schedBreak: null, schedBreaks: [seg('10:45', '11:05', '四隊大合照'), seg('13:30', '14:00', '頒獎')] },
    ] } });
    const view = draw({ actor: memberActor, repo: r, actions: idleActions(), route: { cid: 'cup' }, now: NOW }, <CompetitionRulesPage />);
    expect(await screen.findByText('公開組')).toBeTruthy();
    const cards = [...view.container.querySelectorAll('.cps-card')];
    expect(rulesIn(cards[1] as Element)).toMatchObject({ 休息時段: '10:45–11:05' });
    expect(rulesIn(cards[2] as Element)).toMatchObject({ 休息時段: '2 段' });
    expect(rulesIn(cards[2] as Element)).not.toHaveProperty('中午休息');
  });

  it('預設組與自訂組逐列顯示；讀取＝賽事、組別、自己的職員文件', async () => {
    const r = repo();
    const view = draw({ actor: memberActor, repo: r, actions: idleActions(), route: { cid: 'cup' }, now: NOW }, <CompetitionRulesPage />);
    expect(await screen.findByText('公開組')).toBeTruthy();
    const cards = [...view.container.querySelectorAll('.cps-card')];
    expect(cards).toHaveLength(3);
    expect(rulesIn(cards[0] as Element)['報名期間']).toContain('至');
    expect(rulesIn(cards[1] as Element)).toEqual({
      隊數上限: '8 隊',
      名單人數: '7–12 人',
      年齡限制: '不限',
      球員真名: '不必填',
      中午休息: '未安排',
      背號重複: '不允許',
      積分: '勝3和1負0',
      同分排序: '先比積分，高者在前積分相同，比直接對戰積分再比直接對戰淨勝再比全組淨勝再比進球同分且條件用盡時由主辦裁定',
      棄權: '判2:0',
    });
    // 沒設定的是非項：淡字＋斜線圈；同分排序一步一個編號圓點
    const plain = cards[1] as Element;
    expect(plain.querySelector('[data-cp-rule="realName"] .cpr-off svg')).toBeTruthy();
    // 數量與是非六格（站長 12-07 加背號重複，不論允許與否都顯示）；積分、棄權是記分板
    expect(plain.querySelectorAll('.cpr-tile')).toHaveLength(6);
    expect(plain.querySelector('[data-cp-rule="points"] .d2-sb')).toBeTruthy();
    expect(plain.querySelector('[data-cp-rule="walkover"] .d2-sb')).toBeTruthy();
    expect(cards[0]?.querySelectorAll('.cpr-it')).toHaveLength(2);
    expect(plain.querySelectorAll('[data-cp-rule="tie"] li')).toHaveLength(6);
    expect(plain.querySelector('[data-cp-rule="walkover"]')?.textContent).toContain('勝方 3 分　棄權方 0 分計入進失球');
    expect(rulesIn(cards[2] as Element)).toMatchObject({
      隊數上限: '6 隊',
      名單人數: '8–14 人',
      年齡限制: '9–12 歲',
      球員真名: '必填',
      中午休息: '12:00–13:00',
      積分: '勝2和1負0',
      棄權: '判3:0',
    });
    const custom = cards[2] as Element;
    expect(rulesIn(custom)['同分排序']).toContain('積分相同，比全組淨勝');
    expect(custom.querySelector('[data-cp-rule="realName"] .cpr-on svg')).toBeTruthy();
    expect(custom.querySelector('[data-cp-rule="walkover"]')?.textContent).toContain('不計入進失球');
    expect(custom.querySelector('[data-cp-rule="walkover"]')?.textContent).toContain('勝方 2 分　棄權方扣 1 分不計入進失球逾時 10 分鐘判棄權');
    expect(r.calls()).toEqual(['getCompetition', 'listDivisions', 'getStaff']);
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

  it('延期（不能報名）：報名期間內與尚未開放都標「暫停報名」；已截止仍標「報名已結束」（規則頁 P3⑤）', async () => {
    const postponed = (now: number) => {
      cleanup();
      const r = repo({ competitions: [competition({ id: 'cup', status: 'postponed' })] });
      const view = draw({ actor: memberActor, repo: r, actions: idleActions(), route: { cid: 'cup' }, now }, <CompetitionRulesPage />);
      return view;
    };
    for (const now of [NOW, REG_OPEN - 60_000]) {
      const view = postponed(now);
      await screen.findByText('公開組');
      const card = view.container.querySelector('.cps-card') as Element;
      expect(card.querySelector('.d2-tag')?.textContent).toBe('暫停報名');
      expect(card.querySelector('.d2-tag--next, .d2-tag--closed')).toBeNull();
    }
    const view = postponed(REG_CLOSE + 60_000);
    await screen.findByText('公開組');
    expect((view.container.querySelector('.cps-card') as Element).querySelector('.d2-tag')?.textContent).toBe('報名已結束');
  });

  it('0 個組別：組別規則那段寫空狀態（規則頁 P3⑥）', async () => {
    const view = draw({ actor: memberActor, repo: repo({ divisions: { cup: [] } }), actions: idleActions(), route: { cid: 'cup' }, now: NOW }, <CompetitionRulesPage />);
    expect(await screen.findByText('尚未設定組別')).toBeTruthy();
    expect(view.container.querySelectorAll('[data-cp-rules-empty]')).toHaveLength(1);
  });

  it('有組別時不畫空狀態；棄權記分板標「判」，讀屏念整句（規則頁 B P3①）', async () => {
    const view = draw({ actor: memberActor, repo: repo(), actions: idleActions(), route: { cid: 'cup' }, now: NOW }, <CompetitionRulesPage />);
    await screen.findByText('公開組');
    expect(view.container.querySelector('[data-cp-rules-empty]')).toBeNull();
    const board = view.container.querySelector('[data-cp-rule="walkover"] .d2-sb [role="img"]') as Element;
    expect(board.querySelector('.d2-cell__k')?.textContent).toBe('判');
    expect(board.getAttribute('aria-label')).toBe('棄權判定比分：勝方 2 比棄權方 0');
  });

  it('返回：前面有頁就退回上一頁，不再推一筆賽事頁（規則頁 B P3②）', async () => {
    history.pushState({}, '', '/competitions/cup/rules');
    const back = vi.spyOn(history, 'back').mockImplementation(() => undefined);
    const push = vi.spyOn(history, 'pushState');
    const view = draw({ actor: memberActor, repo: repo(), actions: idleActions(), route: { cid: 'cup' }, now: NOW }, <CompetitionRulesPage />);
    await screen.findByText('公開組');
    fireEvent.click(view.container.querySelector('.cps-top button[aria-label="返回"]') as HTMLButtonElement);
    expect(back).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
  });
});

describe('主辦改規則（cpHost setDivisionRules）', () => {
  it('送整份規則，只換改過的積分；成功後重讀', async () => {
    const setDivisionRules = vi.fn(async () => ({ dvId: 'dv_open', recomputed: false, warnings: [] }));
    const actions: CpActions = { ...idleActions(), setDivisionRules };
    const r = repo();
    draw({ actor: hostActor, repo: r, actions, route: { cid: 'cup' }, now: NOW }, <CompetitionRulesPage />);
    await screen.findByText('公開組');
    fireEvent.click(screen.getByRole('button', { name: /：公開組$/ }));
    const sheet = await waitFor(() => {
      const el = document.querySelector('[data-cp-rules-editor="dv_open"]');
      if (!el) throw new Error('沒開');
      return el;
    });
    expect(button('儲存').disabled).toBe(true);
    fireEvent.click(sheet.querySelector('.ui-stepper__decrease') as HTMLButtonElement);
    expect(button('儲存').disabled).toBe(false);
    fireEvent.click(button('儲存'));
    await waitFor(() => expect(setDivisionRules).toHaveBeenCalledTimes(1));
    const arg = (setDivisionRules.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(arg).toMatchObject({ cid: 'cup', dvId: 'dv_open', reason: undefined });
    const rules = arg.rules as Record<string, unknown>;
    expect(rules.points).toEqual({ win: 2, draw: 1, loss: 0, note: null });
    expect(rules.walkover).toEqual({ scoreFor: 2, scoreAgainst: 0, awardPoints: 3, penaltyPoints: 0, countInGoalStats: true, note: null });
    expect(rules.playersOnField).toBe(5);
    expect(Object.keys(rules)).toHaveLength(15);
    // 進頁 1 次＋開編輯卡前重讀 1 次（審查 P2-1）＋儲存後重讀 1 次
    await waitFor(() => expect(r.calls().filter((c) => c === 'listDivisions')).toHaveLength(3));
  });

  it('開編輯卡前重讀組別：別處改過的段落用最新值當基準，不被舊值蓋回（審查 P2-1）', async () => {
    const setDivisionRules = vi.fn(async () => ({ dvId: 'dv_open', recomputed: false, warnings: [] }));
    const actions: CpActions = { ...idleActions(), setDivisionRules };
    const r = repo();
    const fresh = dv({
      dvId: 'dv_open',
      name: '公開組',
      order: 0,
      rulesRaw: {
        points: { win: 4, draw: 1, loss: 0, note: null },
        walkover: { scoreFor: 2, scoreAgainst: 0, awardPoints: 3, penaltyPoints: 0, countInGoalStats: true, note: '共同主辦剛改的說明' },
      },
    });
    const original = r.listDivisions.bind(r);
    let n = 0;
    r.listDivisions = async (cid: string) => {
      n += 1;
      const rows = await original(cid);
      return n === 1 ? rows : rows.map((row) => (row.dvId === 'dv_open' ? fresh : row));
    };
    draw({ actor: hostActor, repo: r, actions, route: { cid: 'cup' }, now: NOW }, <CompetitionRulesPage />);
    await screen.findByText('公開組');
    fireEvent.click(screen.getByRole('button', { name: /：公開組$/ }));
    const sheet = await waitFor(() => {
      const el = document.querySelector('[data-cp-rules-editor="dv_open"]');
      if (!el) throw new Error('沒開');
      return el;
    });
    expect(n).toBe(2);
    fireEvent.click(sheet.querySelector('.ui-stepper__decrease') as HTMLButtonElement);
    fireEvent.click(button('儲存'));
    await waitFor(() => expect(setDivisionRules).toHaveBeenCalledTimes(1));
    const rules = (setDivisionRules.mock.calls[0] as unknown as [Record<string, unknown>])[0].rules as Record<string, Record<string, unknown>>;
    expect(rules.points?.win).toBe(3);
    expect(rules.walkover?.note).toBe('共同主辦剛改的說明');
  });

  it('伺服器要求原因時顯示原因欄，填了再送才帶 reason', async () => {
    const setDivisionRules = vi.fn()
      .mockRejectedValueOnce(new CpCallError('REASON_REQUIRED', { field: 'reason' }))
      .mockResolvedValueOnce({ dvId: 'dv_open', recomputed: true, warnings: [] });
    const actions: CpActions = { ...idleActions(), setDivisionRules };
    draw({ actor: hostActor, repo: repo(), actions, route: { cid: 'cup' }, now: NOW }, <CompetitionRulesPage />);
    await screen.findByText('公開組');
    fireEvent.click(screen.getByRole('button', { name: /：公開組$/ }));
    const sheet = await waitFor(() => {
      const el = document.querySelector('[data-cp-rules-editor="dv_open"]');
      if (!el) throw new Error('沒開');
      return el;
    });
    fireEvent.click(sheet.querySelector('.ui-stepper__decrease') as HTMLButtonElement);
    fireEvent.click(button('儲存'));
    expect(await screen.findByText('這組已有比賽結果，送出後會重算積分並發布公告')).toBeTruthy();
    // 沒填原因：前端先擋，不再呼叫
    fireEvent.click(button('儲存'));
    expect(setDivisionRules).toHaveBeenCalledTimes(1);
    const area = [...sheet.querySelectorAll('textarea')].at(-1) as HTMLTextAreaElement;
    fireEvent.input(area, { target: { value: '更正積分規則' } });
    fireEvent.click(button('儲存'));
    await waitFor(() => expect(setDivisionRules).toHaveBeenCalledTimes(2));
    expect((setDivisionRules.mock.calls[1] as [Record<string, unknown>])[0].reason).toBe('更正積分規則');
  });

  it('已取消的賽事不給主辦改', async () => {
    const r = createFakeCpRepo({
      competitions: [competition({ id: 'cup', status: 'cancelled' })],
      divisions: { cup: [PLAIN] },
      staff: { cup: [{ uid: 'uid_host', roles: ['host'] }] },
    });
    const view = draw({ actor: hostActor, repo: r, actions: idleActions(), route: { cid: 'cup' }, now: NOW }, <CompetitionRulesPage />);
    await screen.findByText('公開組');
    expect([...view.container.querySelectorAll('button')].some((b) => b.textContent === '修改規則')).toBe(false);
  });
});

describe('詳情頁資訊卡（站長 12-03）', () => {
  it('招募期：資訊卡有「賽事規則」入口，報名中不標狀態', async () => {
    const view = draw(screenEnv('real-recruit'), <CompetitionDetailPage />);
    const entry = await waitFor(() => button('賽事規則', view.container));
    const card = entry.closest('.cps-card') as Element;
    expect(rulesIn(card)['報名期間']).toBeTruthy();
    expect(card.querySelector('.d2-tag--closed, .d2-tag--next')).toBeNull();
  });

  it('預熱中：資訊卡仍在，報名期間標「報名已結束」，沒有報隊鈕', async () => {
    const view = draw(screenEnv('real-warm'), <CompetitionDetailPage />);
    const entry = await waitFor(() => button('賽事規則', view.container));
    const card = entry.closest('.cps-card') as Element;
    expect(card.querySelector('.d2-tag--closed')?.textContent).toBe('報名已結束');
    expect(Object.keys(rulesIn(card))).toEqual(expect.arrayContaining(['報名期間', '比賽期間']));
    expect([...card.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual(['賽事規則']);
    // 場地：整塊地圖卡連到 Google 地圖，有「開啟地圖」提示
    const map = card.querySelector('a[data-cp-venue][href^="https://www.google.com/maps/search/?api=1&query="]');
    expect(map?.textContent).toContain('開啟地圖');
  });

  it('場地名稱空白時地圖卡標題顯示地址；有名稱照舊顯示名稱（規則頁 B P3③）', async () => {
    const ct = makeCompetitionsT(await loadCompetitionsDict('zh-TW'));
    const venues = [
      { name: '  ', address: '台北市中正區八德路一段 1 號' },
      { name: '百齡球場', address: '台北市士林區' },
    ];
    const view = render(<InfoList ct={ct} competition={competition({ id: 'cup', venues })} now={NOW} venues />);
    const titles = [...view.container.querySelectorAll('a[data-cp-venue]')].map((a) => a.querySelector('b')?.textContent);
    expect(titles).toEqual(['台北市中正區八德路一段 1 號', '百齡球場']);
  });
});
