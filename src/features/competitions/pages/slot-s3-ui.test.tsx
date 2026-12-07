// 籤位模型 S3 前端（設計書 sched-slot §2.5、§2.8、§3.5；1b 午休／每天場數／逐場清單；站長 12-02 看過預覽定案）：
// 排賽程頁中午休息送出欄位、預覽彈窗每天場數與逐場清單（預設收起）、籤位表與對調、編輯賽事改隊數確認。
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import type { ComponentType } from 'preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { markHistoryRoot } from '@/core/back-guard';
import { _resetOverlayBackForTest } from '@/core/overlay-back';
import { AppConfirmHost, _resetAppConfirmForTest } from '@/ui/AppConfirm';
import type { CpActions } from '../actions';
import { CpCallError, type CpGenerateScheduleInput, type CpGenerateScheduleResult, type CpPreviewRow } from '../data/cp-callables';
import type { DivisionDoc, SummaryEntry } from '../data/types';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { taipeiMs } from '../format';
import { loadCompetitionsDict } from '../i18n';
import { createFakeCpRepo, type FakeCpRepo } from '../testing/fake-cp-repo';
import {
  NOW, adultDivision, editBundle, hostActor, idleActions, manageBundle, screenEnv, youthDivision,
} from '../testing/screen-fixtures';
import HostSchedulePage from './HostSchedulePage';
import NewCompetitionPage from './NewCompetitionPage';

const LOCKED_AT = taipeiMs(2026, 12, 5, 10, 0);
const HOST = { uid: 'uid_host', roles: ['host'] as ('host')[] };
const TEAMS = ['海風隊', '雷霆隊', '北區青年', '山貓隊'];

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

afterEach(() => {
  cleanup();
  _resetAppConfirmForTest();
  _resetOverlayBackForTest();
  vi.restoreAllMocks();
  history.replaceState(null, '', '/');
});

function draw(env: CpInjectedEnv, Page: ComponentType) {
  return render(
    <LocationProvider>
      <CpEnvProvider value={env}>
        <Page />
      </CpEnvProvider>
      <AppConfirmHost />
    </LocationProvider>,
  );
}

const btn = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

/** 4 籤位單循環 6 場、兩天。 */
const ROWS: CpPreviewRow[] = [
  { no: 1, r: 1, at: taipeiMs(2027, 1, 9, 9, 0), vi: 0, h: { sl: 1 }, a: { sl: 2 } },
  { no: 2, r: 1, at: taipeiMs(2027, 1, 9, 9, 0), vi: 1, h: { sl: 3 }, a: { sl: 4 } },
  { no: 3, r: 2, at: taipeiMs(2027, 1, 9, 13, 0), vi: 0, h: { sl: 1 }, a: { sl: 3 } },
  { no: 4, r: 2, at: taipeiMs(2027, 1, 10, 9, 0), vi: 0, h: { sl: 2 }, a: { sl: 4 } },
  { no: 5, r: 3, at: taipeiMs(2027, 1, 10, 10, 0), vi: 0, h: { sl: 1 }, a: { sl: 4 } },
  { no: 6, r: 3, at: taipeiMs(2027, 1, 10, 10, 0), vi: 1, h: { sl: 2 }, a: { sl: 3 } },
];

function genResult(input: CpGenerateScheduleInput, extra: Partial<CpGenerateScheduleResult> = {}): CpGenerateScheduleResult {
  return {
    dvId: input.dvId, seed: 7, matchCount: 6, unplacedCount: 0, daysUsed: ['2027-01-09', '2027-01-10'],
    perTeam: 3, teamCount: 4, approved: 4, dryRun: input.dryRun === true, ...extra,
  };
}

/**
 * 排賽程頁注入環境。locked＝已鎖定且這組已抽籤（draw.slots＝en_1～en_4，報隊在假 repo，摘要片注入）。
 * done＝這些籤位之間的場次已確認。summary 可整個換掉（例如只涵蓋部分籤位、讀滿 14 天）。
 */
function schedEnv(opts: { locked?: boolean; drawn?: boolean; done?: number[]; actions?: Partial<CpActions>; summary?: SummaryEntry[]; repo?: FakeCpRepo; youthDrawn?: boolean; brk?: { start: string; end: string } } = {}): CpInjectedEnv {
  const base = screenEnv('host-approved', { ...idleActions(), ...opts.actions });
  const b = manageBundle(HOST, opts.locked === true);
  const comp = b.competition!;
  const venues = [{ ...comp.venues[0]!, name: '河濱 A 場' }, { ...comp.venues[0]!, name: '河濱 B 場' }];
  const dv: DivisionDoc = opts.locked
    ? { ...adultDivision, maxTeams: 4, approvedCount: 4, entryCount: 4, scheduledMatches: 6, slotMode: true, slotDrawn: opts.drawn !== false, schedVersion: 3, drawSlots: opts.drawn === false ? [] : ['en_1', 'en_2', 'en_3', 'en_4'] }
    : { ...adultDivision, maxTeams: 4, approvedCount: 4, entryCount: 4, ...(opts.brk ? { schedBreak: opts.brk } : {}) };
  // 第二組（U12）也已抽籤：同樣 4 個籤位、不同隊伍（y_1～y_4），摘要排在成人組前面
  const youth: DivisionDoc = opts.youthDrawn
    ? { ...youthDivision, maxTeams: 4, approvedCount: 4, entryCount: 4, scheduledMatches: 6, slotMode: true, slotDrawn: true, schedVersion: 1, drawSlots: ['y_1', 'y_2', 'y_3', 'y_4'] }
    : youthDivision;
  const done = opts.done ?? [];
  const youthRows: SummaryEntry[] = opts.youthDrawn ? ROWS.map((r) => ({
    id: `my_${r.no}`, dv: youth.dvId, r: r.r, no: r.no, k: r.at, v: null, vi: r.vi,
    h: { id: `y_${r.h.sl}`, n: `少${r.h.sl}隊`, l: `https://example.test/y${r.h.sl}.png`, sl: r.h.sl },
    a: { id: `y_${r.a.sl}`, n: `少${r.a.sl}隊`, l: `https://example.test/y${r.a.sl}.png`, sl: r.a.sl },
    s: [0, 0], st: 'scheduled', wo: null,
  })) : [];
  const summary: SummaryEntry[] = opts.summary ?? [...youthRows, ...ROWS.map((r): SummaryEntry => ({
    id: `mt_${r.no}`, dv: dv.dvId, r: r.r, no: r.no, k: r.at, v: null, vi: r.vi,
    h: { id: `en_${r.h.sl}`, n: TEAMS[r.h.sl - 1]!, sl: r.h.sl },
    a: { id: `en_${r.a.sl}`, n: TEAMS[r.a.sl - 1]!, sl: r.a.sl },
    s: [0, 0], st: done.includes(r.h.sl) && done.includes(r.a.sl) ? 'confirmed' : 'scheduled', wo: null,
  }))];
  const tmpl = b.entries[0]!;
  const entries = [
    ...TEAMS.map((name, i) => ({ ...tmpl, id: `en_${i + 1}`, dvId: dv.dvId, name, status: 'approved' as const })),
    ...(opts.youthDrawn ? [1, 2, 3, 4].map((n) => ({ ...tmpl, id: `y_${n}`, dvId: youth.dvId, name: `少${n}隊`, status: 'approved' as const })) : []),
  ];
  return {
    ...base,
    actor: hostActor,
    repo: opts.repo ?? createFakeCpRepo({ entries: { [comp.id]: entries } }),
    bundle: { ...b, competition: { ...comp, venues, ...(opts.locked ? { rostersLockedAt: LOCKED_AT } : {}) }, divisions: [dv, youth] },
    ...(opts.locked ? { schedule: { summary, standings: [] } } : {}),
  };
}

/** 原生 change：fireEvent.change 在這頁不會觸發 Select 的 onChange（原因未明）。 */
function pickOption(select: HTMLSelectElement, value: string): void {
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

const slotButtons = () => [...document.querySelectorAll<HTMLButtonElement>('[data-slot-table] button')];

describe('排賽程：中午休息', () => {
  it('預設關閉、送出不帶午休；打開後出現開始／結束各「時＋分」兩個下拉，預覽與產生都帶 breakStart／breakEnd', async () => {
    const gen = vi.fn(async (input: CpGenerateScheduleInput) => genResult(input));
    draw(schedEnv({ actions: { generateSchedule: gen } }), HostSchedulePage);
    const box = document.querySelector('[data-sched-break]') as HTMLElement;
    expect(box.querySelectorAll('.cps-grid2')).toHaveLength(0);
    fireEvent.click(btn('預覽'));
    await waitFor(() => expect(gen).toHaveBeenCalledTimes(1));
    expect(gen.mock.calls[0]![0]).not.toHaveProperty('breakStart');
    fireEvent.click(btn('關閉'));

    fireEvent.click(within(box).getByRole('switch'));
    await waitFor(() => expect(box.querySelectorAll('.cps-grid2 select')).toHaveLength(4));
    fireEvent.click(btn('預覽'));
    await waitFor(() => expect(gen).toHaveBeenCalledTimes(2));
    expect(gen.mock.calls[1]![0]).toMatchObject({ breakStart: '12:00', breakEnd: '13:00', dryRun: true });
    fireEvent.click(await screen.findByRole('button', { name: '產生這份賽程' }));
    await waitFor(() => expect(gen).toHaveBeenCalledTimes(3));
    expect(gen.mock.calls[2]![0]).toMatchObject({ breakStart: '12:00', breakEnd: '13:00', dryRun: false, seed: 7 });
  });

  it('休息開始不早於結束：不送出、顯示格式錯誤', async () => {
    const gen = vi.fn(async (input: CpGenerateScheduleInput) => genResult(input));
    draw(schedEnv({ actions: { generateSchedule: gen } }), HostSchedulePage);
    const box = document.querySelector('[data-sched-break]') as HTMLElement;
    fireEvent.click(within(box).getByRole('switch'));
    const selects = await waitFor(() => {
      const list = box.querySelectorAll('select');
      if (list.length < 4) throw new Error('no selects');
      return list;
    });
    expect(selects).toHaveLength(4);
    const sel = screen.getByRole('combobox', { name: '休息開始 時' }) as HTMLSelectElement;
    // fireEvent.change 在這頁不會觸發 Select 的 onChange（原因未明），改用原生 change 事件
    sel.value = '14';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
    fireEvent.click(btn('預覽'));
    await waitFor(() => expect(document.querySelector('[role="alert"]')).not.toBeNull());
    expect(gen).not.toHaveBeenCalled();
  });
});

describe('排賽程：中午休息帶入（三方審 F2）', () => {
  it('組別上次存了午休：開關打開並帶入時間；切到沒存的組就關閉、回到 12:00～13:00', async () => {
    draw(schedEnv({ brk: { start: '12:30', end: '13:45' } }), HostSchedulePage);
    const box = document.querySelector('[data-sched-break]') as HTMLElement;
    await waitFor(() => expect(within(box).getByRole('switch').getAttribute('aria-checked')).toBe('true'));
    const val = (name: string) => (screen.getByRole('combobox', { name }) as HTMLSelectElement).value;
    expect(`${val('休息開始 時')}:${val('休息開始 分')}`).toBe('12:30');
    expect(`${val('休息結束 時')}:${val('休息結束 分')}`).toBe('13:45');
    pickOption(screen.getByRole('combobox', { name: '組別' }) as HTMLSelectElement, 'dv_u12');
    await waitFor(() => expect(within(box).getByRole('switch').getAttribute('aria-checked')).toBe('false'));
    expect(box.querySelectorAll('select')).toHaveLength(0);
  });
});

describe('排賽程：午休每 5 分一格（站長 12-08）', () => {
  it('分只有 00～55 每 5 分；改到 12:05～13:40 送出就是這個值', async () => {
    const gen = vi.fn(async (input: CpGenerateScheduleInput) => genResult(input));
    draw(schedEnv({ actions: { generateSchedule: gen } }), HostSchedulePage);
    const box = document.querySelector('[data-sched-break]') as HTMLElement;
    fireEvent.click(within(box).getByRole('switch'));
    await waitFor(() => expect(box.querySelectorAll('select')).toHaveLength(4));
    const cb = (name: string) => screen.getByRole('combobox', { name }) as HTMLSelectElement;
    expect([...cb('休息開始 時').options].map((o) => o.value)).toEqual(['10', '11', '12', '13', '14', '15']);
    expect([...cb('休息開始 分').options].map((o) => o.value)).toEqual(
      ['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55']);
    cb('休息開始 分').value = '05';
    cb('休息開始 分').dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => expect(cb('休息開始 分').value).toBe('05'));
    cb('休息結束 分').value = '40';
    cb('休息結束 分').dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => expect(cb('休息結束 分').value).toBe('40'));
    fireEvent.click(btn('預覽'));
    await waitFor(() => expect(gen).toHaveBeenCalledTimes(1));
    expect(gen.mock.calls[0]![0]).toMatchObject({ breakStart: '12:05', breakEnd: '13:40', dryRun: true });
  });

  it('選 15 點時分只剩 00，原本的分改成 00', async () => {
    draw(schedEnv({ brk: { start: '12:00', end: '13:45' } }), HostSchedulePage);
    const box = document.querySelector('[data-sched-break]') as HTMLElement;
    await waitFor(() => expect(within(box).getByRole('switch').getAttribute('aria-checked')).toBe('true'));
    const cb = (name: string) => screen.getByRole('combobox', { name }) as HTMLSelectElement;
    cb('休息結束 時').value = '15';
    cb('休息結束 時').dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => expect(cb('休息結束 時').value).toBe('15'));
    expect(cb('休息結束 分').value).toBe('00');
    expect([...cb('休息結束 分').options].map((o) => o.value)).toEqual(['00']);
  });

  it('上次存的值不在 5 分刻度上（12:07）：保留原值並列出來', async () => {
    draw(schedEnv({ brk: { start: '12:07', end: '13:00' } }), HostSchedulePage);
    const box = document.querySelector('[data-sched-break]') as HTMLElement;
    await waitFor(() => expect(within(box).getByRole('switch').getAttribute('aria-checked')).toBe('true'));
    const min = screen.getByRole('combobox', { name: '休息開始 分' }) as HTMLSelectElement;
    expect(min.value).toBe('07');
    expect([...min.options].map((o) => o.value)).toContain('07');
  });
});

describe('預覽彈窗：每天場數、逐場清單', () => {
  it('每天一列，有午休寫上下午；逐場清單預設收起，按了才依日期展開', async () => {
    const gen = vi.fn(async (input: CpGenerateScheduleInput) => genResult(input, {
      perDay: [{ date: '2027-01-09', n: 3, am: 2, pm: 1 }, { date: '2027-01-10', n: 3, am: 3, pm: 0 }],
      rows: ROWS,
    }));
    draw(schedEnv({ actions: { generateSchedule: gen } }), HostSchedulePage);
    fireEvent.click(btn('預覽'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('3 場（上午 2・下午 1）');
    expect(dialog.textContent).toContain('3 場（上午 3・下午 0）');
    expect(dialog.querySelector('.cph-rows__l')).toBeNull();
    const toggle = within(dialog).getByRole('button', { name: /逐場清單（6 場）/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    await waitFor(() => expect(dialog.querySelectorAll('.cph-rows__l li')).toHaveLength(6));
    expect(dialog.querySelectorAll('[data-preview-rows] h4')).toHaveLength(2);
    const first = dialog.querySelector('.cph-rows__l li') as HTMLElement;
    expect(first.textContent).toContain('09:00');
    expect(first.textContent).toContain('河濱 A 場');
    expect(first.textContent).toContain('籤位 1');
    expect(first.textContent).toContain('籤位 2');
  });

  it('沒午休只寫場數；鎖定中已補位的列寫隊名；舊後端沒有 perDay／rows 就不畫', async () => {
    const gen = vi.fn(async (input: CpGenerateScheduleInput) => genResult(input, {
      perDay: [{ date: '2027-01-09', n: 3 }],
      rows: [{ ...ROWS[0]!, h: { sl: 1, n: '海風隊' }, a: { sl: 2, n: '雷霆隊' } }],
    }));
    draw(schedEnv({ actions: { generateSchedule: gen } }), HostSchedulePage);
    fireEvent.click(btn('預覽'));
    const dialog = await screen.findByRole('dialog');
    const perDayRow = [...dialog.querySelectorAll('dd')].find((node) => node.textContent === '3 場');
    expect(perDayRow).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: /逐場清單/ }));
    await waitFor(() => expect(dialog.querySelector('.cph-rows__l li')?.textContent).toContain('海風隊'));
    cleanup();
    _resetAppConfirmForTest();
    _resetOverlayBackForTest();

    const old = vi.fn(async (input: CpGenerateScheduleInput) => genResult(input));
    draw(schedEnv({ actions: { generateSchedule: old } }), HostSchedulePage);
    fireEvent.click(btn('預覽'));
    const d2 = await screen.findByRole('dialog');
    expect(d2.querySelector('[data-preview-rows]')).toBeNull();
    expect(d2.querySelectorAll('dd')).toHaveLength(4);
  });
});

describe('排賽程：籤位表（對調籤位）', () => {
  it('籤位照 draw.slots、隊名讀本組核准報隊（只讀一次）；有結果的籤位停用並寫原因', async () => {
    draw(schedEnv({ locked: true, done: [3, 4] }), HostSchedulePage);
    await waitFor(() => expect(slotButtons()).toHaveLength(4));
    expect(slotButtons().map((node) => node.textContent)).toEqual([
      '籤位 1海風隊', '籤位 2雷霆隊', '籤位 3北區青年已有比賽結果', '籤位 4山貓隊已有比賽結果',
    ]);
    expect(slotButtons().map((node) => node.disabled)).toEqual([false, false, true, true]);
    cleanup();
    _resetAppConfirmForTest();
    draw(schedEnv(), HostSchedulePage);
    expect(document.querySelector('[data-slot-table]')).toBeNull();
    cleanup();
    draw(schedEnv({ locked: true, drawn: false }), HostSchedulePage);
    await waitFor(() => expect(document.querySelector('.cph-split')).not.toBeNull());
    expect(document.querySelector('[data-slot-table]')).toBeNull();
  });

  it('點兩個籤位：跳確認、確認後帶版本呼叫 swapSlots，畫面上兩隊互換、說明回到初始', async () => {
    const swap = vi.fn(async (input: { dvId: string; version: number }) => ({ dvId: input.dvId, version: input.version + 1 }));
    draw(schedEnv({ locked: true, actions: { swapSlots: swap as CpActions['swapSlots'] } }), HostSchedulePage);
    await waitFor(() => expect(slotButtons()).toHaveLength(4));
    fireEvent.click(slotButtons()[0]!);
    expect(slotButtons()[0]!.getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('.cph-slot-hint')?.textContent).toBe('已選籤位 1，再點一個籤位對調');
    fireEvent.click(slotButtons()[2]!);
    const ask = await screen.findByRole('alertdialog');
    expect(ask.textContent).toContain('對調籤位 1（海風隊）');
    expect(ask.textContent).toContain('與籤位 3（北區青年）？');
    fireEvent.click(within(ask).getByRole('button', { name: '確認對調' }));
    await waitFor(() => expect(swap).toHaveBeenCalledWith({ cid: expect.any(String), dvId: 'dv_adult', slotA: 1, slotB: 3, version: 3 }));
    await waitFor(() => expect(slotButtons()[0]!.textContent).toBe('籤位 1北區青年'));
    expect(slotButtons()[2]!.textContent).toBe('籤位 3海風隊');
    expect(document.querySelector('.cph-slot-hint')?.textContent).toBe('點兩個籤位，可以對調兩隊');
  });

  it('摘要讀滿（14 個比賽日、只涵蓋籤位 1、2）：籤位表照 draw 畫出 4 個籤位與隊名，沒涵蓋到的不反灰', async () => {
    const long: SummaryEntry[] = Array.from({ length: 14 }, (_, i) => ({
      id: `mt_l${i}`, dv: 'dv_adult', r: i + 1, no: i + 1, k: taipeiMs(2027, 1, 1 + i, 9, 0), v: null, vi: 0,
      h: { id: 'en_1', n: '海風隊', sl: 1 }, a: { id: 'en_2', n: '雷霆隊', sl: 2 }, s: [0, 0], st: 'scheduled', wo: null,
    }));
    const env = schedEnv({ locked: true, summary: long });
    const repo = env.repo as FakeCpRepo;
    draw(env, HostSchedulePage);
    await waitFor(() => expect(slotButtons()).toHaveLength(4));
    expect(slotButtons().map((node) => node.textContent)).toEqual(['籤位 1海風隊', '籤位 2雷霆隊', '籤位 3北區青年', '籤位 4山貓隊']);
    expect(slotButtons().every((node) => !node.disabled)).toBe(true);
    expect(repo.calls().filter((name) => name === 'listApprovedInDivision')).toHaveLength(1);
  });

  it('沒反灰的籤位其實已有結果：後端 SLOT_HAS_RESULT 擋下時顯示原因並重讀組別', async () => {
    const swap = vi.fn(async () => { throw new CpCallError('SLOT_HAS_RESULT', { mtId: 'mt_x' }); });
    const env = schedEnv({ locked: true, actions: { swapSlots: swap as never }, summary: [] });
    const repo = env.repo as FakeCpRepo;
    draw(env, HostSchedulePage);
    await waitFor(() => expect(slotButtons()).toHaveLength(4));
    const before = repo.calls().filter((name) => name === 'listDivisions').length;
    fireEvent.click(slotButtons()[2]!);
    fireEvent.click(slotButtons()[3]!);
    const ask = await screen.findByRole('alertdialog');
    fireEvent.click(within(ask).getByRole('button', { name: '確認對調' }));
    await waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toBe('這個籤位已有比賽結果，不能對調'));
    await waitFor(() => expect(repo.calls().filter((name) => name === 'listDivisions').length).toBeGreaterThan(before));
  });

  it('兩組都已抽籤、隊名讀不到改用摘要：對調後本組換成本組的隊，不會抓到別組同號籤位（三方審 F1）', async () => {
    const repo = createFakeCpRepo();
    Object.assign(repo, { listApprovedInDivision: async () => { throw new Error('offline'); } });
    const swap = vi.fn(async (input: { dvId: string; version: number }) => ({ dvId: input.dvId, version: input.version + 1 }));
    draw(schedEnv({ locked: true, youthDrawn: true, repo, actions: { swapSlots: swap as CpActions['swapSlots'] } }), HostSchedulePage);
    await waitFor(() => expect(slotButtons()).toHaveLength(4));
    expect(slotButtons()[0]!.textContent).toBe('籤位 1海風隊');
    fireEvent.click(slotButtons()[0]!);
    fireEvent.click(slotButtons()[2]!);
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '確認對調' }));
    await waitFor(() => expect(slotButtons()[0]!.textContent).toBe('籤位 1北區青年'));
    expect(slotButtons()[2]!.textContent).toBe('籤位 3海風隊');
    expect(slotButtons().map((node) => node.textContent).join()).not.toContain('少');
  });

  it('切換組別後，上一組點選的籤位不會留著（三方審 F4）', async () => {
    draw(schedEnv({ locked: true, youthDrawn: true }), HostSchedulePage);
    await waitFor(() => expect(slotButtons()).toHaveLength(4));
    fireEvent.click(slotButtons()[2]!);
    expect(slotButtons()[2]!.getAttribute('aria-pressed')).toBe('true');
    pickOption(screen.getByRole('combobox', { name: '組別' }) as HTMLSelectElement, 'dv_u12');
    await waitFor(() => expect(slotButtons()[0]?.textContent).toBe('籤位 1少1隊'));
    expect(slotButtons().some((node) => node.getAttribute('aria-pressed') === 'true')).toBe(false);
    expect(document.querySelector('.cph-slot-hint')?.textContent).toBe('點兩個籤位，可以對調兩隊');
  });

  it('確認框按取消不送出；同一個籤位點兩次就取消選取', async () => {
    const swap = vi.fn();
    draw(schedEnv({ locked: true, actions: { swapSlots: swap as never } }), HostSchedulePage);
    await waitFor(() => expect(slotButtons()).toHaveLength(4));
    fireEvent.click(slotButtons()[1]!);
    fireEvent.click(slotButtons()[1]!);
    expect(slotButtons()[1]!.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(slotButtons()[0]!);
    fireEvent.click(slotButtons()[1]!);
    const ask = await screen.findByRole('alertdialog');
    fireEvent.click(ask.querySelector('#app-confirm-cancel') as HTMLButtonElement);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(swap).not.toHaveBeenCalled();
  });
});

describe('編輯賽事：已排賽程的組改隊數', () => {
  const CID = 'cp_' + 'A'.repeat(20);
  beforeEach(() => {
    history.replaceState(null, '', `/competitions/new?edit=${CID}`);
    markHistoryRoot();
  });

  function editEnv(actions: Partial<CpActions>): CpInjectedEnv {
    const b = editBundle();
    return {
      actor: hostActor,
      repo: createFakeCpRepo(),
      actions: { ...idleActions(), ...actions },
      now: NOW,
      bundle: { ...b, divisions: b.divisions.map((d, i) => (i === 0 ? { ...d, scheduledMatches: 28, slotMode: true } : d)) },
    };
  }

  const next = () => [...document.querySelectorAll('.cph-split button')].find((node) => node.textContent === '下一步') as HTMLButtonElement;

  async function bumpAndSave(): Promise<void> {
    fireEvent.click(next());
    await waitFor(() => expect(document.getElementById('cpf-d0-maxTeams')).not.toBeNull());
    expect(document.querySelector('.cph-resize')).toBeNull();
    const stepper = document.getElementById('cpf-d0-maxTeams')!.closest('.ui-stepper') ?? document.getElementById('cpf-d0-maxTeams')!.parentElement!;
    const plus = [...stepper.querySelectorAll('button')].pop() as HTMLButtonElement;
    expect(plus.disabled).toBe(false);
    fireEvent.click(plus);
    await waitFor(() => expect(document.querySelector('.cph-resize')?.textContent).toBe('改隊數會清空這組賽程'));
    fireEvent.click(next());
    const save = await waitFor(() => {
      const node = [...document.querySelectorAll('.cph-split button')].find((n) => n.textContent === '儲存變更');
      if (!node) throw new Error('no save');
      return node as HTMLButtonElement;
    });
    fireEvent.click(save);
  }

  it('改了隊數才提示；儲存先確認，確認後先 resizeDivision（帶 clearSchedule）再 update', async () => {
    const order: string[] = [];
    const resize = vi.fn(async (input: { dvId: string; maxTeams: number }) => { order.push('resize'); return { dvId: input.dvId, maxTeams: input.maxTeams, cleared: 28 }; });
    const update = vi.fn(async () => { order.push('update'); return { cid: CID }; });
    draw(editEnv({ resizeDivision: resize as CpActions['resizeDivision'], update: update as CpActions['update'] }), NewCompetitionPage);
    await bumpAndSave();
    const ask = await screen.findByRole('alertdialog');
    expect(ask.textContent).toContain('已排 28 場。');
    expect(ask.textContent).toContain('改隊數會清空這組賽程，');
    expect(ask.textContent).toContain('之後要重新預覽並產生。');
    fireEvent.click(within(ask).getByRole('button', { name: '清空並改隊數' }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(resize).toHaveBeenCalledWith({ cid: CID, dvId: expect.any(String), maxTeams: expect.any(Number), clearSchedule: true });
    expect(order).toEqual(['resize', 'update']);
  });

  it('改隊數後 update 失敗：再按儲存不再確認、不再清空，只重送 update（三方審 F3）', async () => {
    const resize = vi.fn(async (input: { dvId: string; maxTeams: number }) => ({ dvId: input.dvId, maxTeams: input.maxTeams, cleared: 28 }));
    const update = vi.fn()
      .mockRejectedValueOnce(new CpCallError('STATUS_NOT_EDITABLE', {}))
      .mockResolvedValueOnce({ cid: CID });
    draw(editEnv({ resizeDivision: resize as CpActions['resizeDivision'], update: update as CpActions['update'] }), NewCompetitionPage);
    await bumpAndSave();
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '清空並改隊數' }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(resize).toHaveBeenCalledTimes(1);
    const save = await waitFor(() => {
      const node = [...document.querySelectorAll('.cph-split button')].find((n) => n.textContent === '儲存變更');
      if (!node || (node as HTMLButtonElement).disabled) throw new Error('no save');
      return node as HTMLButtonElement;
    });
    fireEvent.click(save);
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(resize).toHaveBeenCalledTimes(1);
  });

  it('確認框按取消：什麼都不送，留在原頁', async () => {
    const resize = vi.fn();
    const update = vi.fn();
    draw(editEnv({ resizeDivision: resize as never, update: update as never }), NewCompetitionPage);
    await bumpAndSave();
    const ask = await screen.findByRole('alertdialog');
    fireEvent.click(ask.querySelector('#app-confirm-cancel') as HTMLButtonElement);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(resize).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
});

describe('排賽程：清除這組賽程（站長 12-02 方案甲）', () => {
  const clearBtn = () => screen.queryByRole('button', { name: '清除這組賽程' }) as HTMLButtonElement | null;

  it('目前賽程卡有清除鈕；確認後呼叫 clearSchedule，這組回到尚未排賽程、籤位表拿掉；取消則不送', async () => {
    const clear = vi.fn(async () => ({}));
    const env = schedEnv({ locked: true, actions: { clearSchedule: clear as CpActions['clearSchedule'] } });
    const repo = env.repo as FakeCpRepo;
    draw(env, HostSchedulePage);
    await waitFor(() => expect(slotButtons()).toHaveLength(4));
    const reads = () => repo.calls().filter((name) => name === 'listApprovedInDivision').length;
    expect(reads()).toBe(1);
    fireEvent.click(clearBtn()!);
    let ask = await screen.findByRole('alertdialog');
    expect(ask.textContent).toContain('成人組已排 6 場，');
    expect(ask.textContent).toContain('清除後這組賽程會全部刪掉，');
    expect(ask.textContent).toContain('之後要重新預覽並產生。');
    fireEvent.click(ask.querySelector('#app-confirm-cancel') as HTMLButtonElement);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(clear).not.toHaveBeenCalled();
    fireEvent.click(clearBtn()!);
    ask = await screen.findByRole('alertdialog');
    fireEvent.click(within(ask).getByRole('button', { name: '清除賽程' }));
    await waitFor(() => expect(clear).toHaveBeenCalledWith({ cid: expect.any(String), dvId: 'dv_adult' }));
    await waitFor(() => expect(screen.getByText('尚未排賽程')).toBeTruthy());
    expect(clearBtn()).toBeNull();
    expect(document.querySelector('[data-slot-table]')).toBeNull();
    // 清除後不再讀籤位隊名（組別的籤位欄位已一併清掉），之後也不會冒出籤位表
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(reads()).toBe(1);
    expect(document.querySelector('[data-slot-table]')).toBeNull();
  });

  it('摘要看得到有結果的場次：不顯示清除鈕', async () => {
    draw(schedEnv({ locked: true, done: [3, 4] }), HostSchedulePage);
    await waitFor(() => expect(slotButtons()).toHaveLength(4));
    expect(clearBtn()).toBeNull();
  });

  it('摘要讀不全（沒看到結果）但後端回 RESULTS_EXIST：顯示原因，場數照舊、鈕還在', async () => {
    const clear = vi.fn(async () => { throw new CpCallError('RESULTS_EXIST', {}); });
    draw(schedEnv({ locked: true, summary: [], actions: { clearSchedule: clear as never } }), HostSchedulePage);
    await waitFor(() => expect(clearBtn()).not.toBeNull());
    fireEvent.click(clearBtn()!);
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '清除賽程' }));
    await waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toBe('已有比賽結果，不能重排賽程'));
    expect(screen.queryByText('尚未排賽程')).toBeNull();
    expect(clearBtn()).not.toBeNull();
  });
});
