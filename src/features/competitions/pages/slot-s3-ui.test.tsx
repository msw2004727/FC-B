// 籤位模型 S3 前端（設計書 sched-slot §2.5、§2.8、§3.5；1b 午休／每天場數／逐場清單；站長 12-02 看過預覽定案）：
// 排賽程頁休息／活動時段（站長 12-08 取代中午休息）送出欄位、預覽彈窗每天場數與逐場清單（預設收起）、籤位表與對調、編輯賽事改隊數確認。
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

const segBoxes = () => [...document.querySelectorAll<HTMLElement>('[data-sched-seg]')];
/** 休息時段一列：開始、結束兩個時刻下拉（重設計第 1 批：一個時刻一個下拉，讀屏名稱帶時段名稱）。 */
const segCb = (box: HTMLElement, which: 'start' | 'end') => box.querySelectorAll('select')[which === 'start' ? 0 : 1] as HTMLSelectElement;
// 讀屏名稱「第 N 天 名稱」
const segName = (box: HTMLElement) => within(box).getByRole('textbox', { name: /^第 \d+ 天 名稱$/ }) as HTMLInputElement;
/** 比賽日：每天一個 role=group（讀屏名稱「第 N 天」），日期欄＋開始、結束下拉。 */
const dayGroups = () => [...document.querySelectorAll<HTMLElement>('[role="group"]')].filter((g) => /^第 \d+ 天$/.test(g.getAttribute('aria-label') ?? ''));
const dayDate = (g: HTMLElement) => (g.querySelector('input[type="date"]') as HTMLInputElement).value;
const firstDayDate = () => dayDate(dayGroups()[0]!);
/** 一次改一個下拉並等畫面更新。 */
async function pickSeg(box: HTMLElement, which: 'start' | 'end', value: string): Promise<void> {
  pickOption(segCb(box, which), value);
  await waitFor(() => expect(segCb(box, which).value).toBe(value));
}
function typeIn(input: HTMLInputElement, value: string): void {
  fireEvent.input(input, { target: { value } });
}

describe('排賽程：休息／活動時段（站長 12-08）', () => {
  it('預設沒有時段、送出不帶；新增一段（預設「休息」12:00～13:00），預覽與產生都帶 breaks，不帶舊午休欄位', async () => {
    const gen = vi.fn(async (input: CpGenerateScheduleInput) => genResult(input));
    draw(schedEnv({ actions: { generateSchedule: gen } }), HostSchedulePage);
    expect(segBoxes()).toHaveLength(0);
    fireEvent.click(btn('預覽'));
    await waitFor(() => expect(gen).toHaveBeenCalledTimes(1));
    expect(gen.mock.calls[0]![0]).not.toHaveProperty('breaks');
    expect(gen.mock.calls[0]![0]).not.toHaveProperty('breakStart');
    fireEvent.click(btn('關閉'));

    fireEvent.click(screen.getAllByRole('button', { name: '新增時段' })[0]!);
    await waitFor(() => expect(segBoxes()).toHaveLength(1));
    const box = segBoxes()[0]!;
    expect(segName(box).value).toBe('休息');
    expect(box.querySelectorAll('select')).toHaveLength(2);
    const date = firstDayDate();
    fireEvent.click(btn('預覽'));
    await waitFor(() => expect(gen).toHaveBeenCalledTimes(2));
    expect(gen.mock.calls[1]![0]).toMatchObject({ breaks: [{ date, start: '12:00', end: '13:00', label: '休息' }], dryRun: true });
    expect(gen.mock.calls[1]![0]).not.toHaveProperty('breakStart');
    fireEvent.click(await screen.findByRole('button', { name: '產生這份賽程' }));
    await waitFor(() => expect(gen).toHaveBeenCalledTimes(3));
    expect(gen.mock.calls[2]![0]).toMatchObject({ breaks: [{ date, start: '12:00', end: '13:00', label: '休息' }], dryRun: false, seed: 7 });
  });

  it('改名稱、改時刻後送出就是新值；名稱前後空白去掉；輸入框上限 10 字', async () => {
    const gen = vi.fn(async (input: CpGenerateScheduleInput) => genResult(input));
    draw(schedEnv({ actions: { generateSchedule: gen } }), HostSchedulePage);
    fireEvent.click(screen.getAllByRole('button', { name: '新增時段' })[0]!);
    await waitFor(() => expect(segBoxes()).toHaveLength(1));
    const box = segBoxes()[0]!;
    expect(segName(box).maxLength).toBe(10);
    typeIn(segName(box), ' 四隊大合照 ');
    await pickSeg(box, 'start', '10:45');
    await pickSeg(box, 'end', '11:05');
    fireEvent.click(btn('預覽'));
    await waitFor(() => expect(gen).toHaveBeenCalledTimes(1));
    expect(gen.mock.calls[0]![0].breaks).toEqual([{ date: firstDayDate(), start: '10:45', end: '11:05', label: '四隊大合照' }]);
  });

  it('名稱空白、開始不早於結束、同日重疊：不送出、顯示錯誤；首尾相接可以', async () => {
    const gen = vi.fn(async (input: CpGenerateScheduleInput) => genResult(input));
    draw(schedEnv({ actions: { generateSchedule: gen } }), HostSchedulePage);
    const add = () => fireEvent.click(screen.getAllByRole('button', { name: '新增時段' })[0]!);
    add();
    await waitFor(() => expect(segBoxes()).toHaveLength(1));
    const a = segBoxes()[0]!;
    typeIn(segName(a), '  ');
    fireEvent.click(btn('預覽'));
    await waitFor(() => expect(document.querySelector('[role="alert"]')).not.toBeNull());
    expect(gen).not.toHaveBeenCalled();

    typeIn(segName(a), '午休');
    await pickSeg(a, 'start', '14:00');
    fireEvent.click(btn('預覽'));
    await new Promise((r) => setTimeout(r, 50));
    expect(gen).not.toHaveBeenCalled();

    await pickSeg(a, 'start', '12:00');
    add();
    await waitFor(() => expect(segBoxes()).toHaveLength(2));
    const b = segBoxes()[1]!;
    // 新增的第二段接在上一段結束後、長 30 分，一新增不重疊
    expect(`${segCb(b, 'start').value}-${segCb(b, 'end').value}`).toBe('13:00-13:30');
    await pickSeg(b, 'start', '12:30');
    await pickSeg(b, 'end', '14:00');
    fireEvent.click(btn('預覽'));
    await new Promise((r) => setTimeout(r, 50));
    expect(gen).not.toHaveBeenCalled();

    await pickSeg(b, 'start', '13:00');
    fireEvent.click(btn('預覽'));
    await waitFor(() => expect(gen).toHaveBeenCalledTimes(1));
    expect(gen.mock.calls[0]![0].breaks!.map((x) => `${x.start}-${x.end}`)).toEqual(['12:00-13:00', '13:00-14:00']);
  });

  it('一天最多 4 段：滿了那天的「新增時段」整列不顯示；✕ 刪掉一段後又出現', async () => {
    draw(schedEnv(), HostSchedulePage);
    const adds = () => screen.queryAllByRole('button', { name: '新增時段' }) as HTMLButtonElement[];
    const days = dayGroups().length;
    expect(adds()).toHaveLength(days);
    for (let i = 0; i < 4; i += 1) fireEvent.click(within(dayGroups()[0]!).getByRole('button', { name: '新增時段' }));
    await waitFor(() => expect(segBoxes()).toHaveLength(4));
    // 每段接在上一段後面：12:00–13:00、13:00–13:30、13:30–14:00、14:00–14:30
    expect(segBoxes().map((b) => `${segCb(b, 'start').value}-${segCb(b, 'end').value}`)).toEqual(['12:00-13:00', '13:00-13:30', '13:30-14:00', '14:00-14:30']);
    expect(within(dayGroups()[0]!).queryByRole('button', { name: '新增時段' })).toBeNull();
    expect(adds()).toHaveLength(days - 1);
    fireEvent.click(within(segBoxes()[1]!).getByRole('button'));
    await waitFor(() => expect(segBoxes()).toHaveLength(3));
    expect(adds()).toHaveLength(days);
  });

  it('時刻下拉：比賽日每 15 分（05:00～23:45，結束另有 23:59）；休息時段每 5 分、只列當天開始～結束；上次存的值不在刻度上（12:07）保留', async () => {
    draw(schedEnv({ brk: { start: '12:07', end: '13:00' } }), HostSchedulePage);
    await waitFor(() => expect(segBoxes().length).toBeGreaterThan(0));
    const day = dayGroups()[0]!;
    const [dayStart, dayEnd] = [...day.querySelectorAll('select')].map((x) => [...(x as HTMLSelectElement).options].map((o) => o.value));
    expect(dayStart).toHaveLength(76);
    expect([dayStart![0], dayStart![1], dayStart![dayStart!.length - 1]]).toEqual(['05:00', '05:15', '23:45']);
    expect(dayEnd).toEqual([...dayStart!, '23:59']);
    const box = segBoxes()[0]!;
    const opts = [...segCb(box, 'start').options].map((o) => o.value);
    // 第 1 天 08:00–18:00：每 5 分 121 格，再加上不在刻度上的 12:07
    expect(opts).toHaveLength(122);
    expect([opts[0], opts[1], opts[opts.length - 1]]).toEqual(['08:00', '08:05', '18:00']);
    expect(segCb(box, 'start').value).toBe('12:07');
    expect(opts).toContain('12:07');
    expect([...segCb(box, 'end').options].map((o) => o.value)).not.toContain('12:07');
  });

  it('刪比賽日（顧問 §3.1460 B1-3）：有時段先確認，取消不刪、確認才刪；沒有時段直接刪', async () => {
    draw(schedEnv({}), HostSchedulePage);
    const days = () => screen.getAllByRole('group', { name: /^第 \d+ 天$/ });
    await waitFor(() => expect(days().length).toBeGreaterThan(0));
    const base = days().length;
    fireEvent.click(btn('新增比賽日'));
    fireEvent.click(btn('新增比賽日'));
    await waitFor(() => expect(days()).toHaveLength(base + 2));
    const last = base + 2;
    // 最後一天加一段休息
    fireEvent.click(within(days()[last - 1]!).getByRole('button', { name: '新增時段' }));
    await waitFor(() => expect(within(days()[last - 1]!).getAllByRole('combobox').length).toBeGreaterThan(2));

    fireEvent.click(screen.getByRole('button', { name: `移除 第 ${last} 天` }));
    const ask = await screen.findByRole('alertdialog');
    expect(ask.textContent ?? '').toContain(`確定要移除 第 ${last} 天？`);
    expect(ask.textContent ?? '').toContain('休息時段');
    expect(ask.textContent ?? '').toContain('休息');
    fireEvent.click(document.getElementById('app-confirm-cancel')!);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(days()).toHaveLength(last);

    fireEvent.click(screen.getByRole('button', { name: `移除 第 ${last} 天` }));
    await screen.findByRole('alertdialog');
    fireEvent.click(document.getElementById('app-confirm-ok')!);
    await waitFor(() => expect(days()).toHaveLength(last - 1));
    expect(screen.queryByRole('alertdialog')).toBeNull();

    // 沒有時段的那天：不跳確認，同步直接刪
    fireEvent.click(screen.getByRole('button', { name: `移除 第 ${last - 1} 天` }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(days()).toHaveLength(last - 2);
  });
});

describe('排賽程：時段帶入', () => {
  it('組別存了 schedule.breaks：依日期帶入名稱與時間；切到沒存的組就沒有時段', async () => {
    const env = schedEnv();
    const dv = env.bundle!.divisions[0]!;
    const dates = (await (async () => {
      draw(env, HostSchedulePage);
      return dayGroups().map(dayDate);
    })());
    cleanup();
    const segs = [
      { date: dates[0]!, start: '10:45', end: '11:05', label: '四隊大合照' },
      { date: dates[0]!, start: '13:30', end: '14:00', label: '頒獎、撤場' },
    ];
    const env2 = { ...env, bundle: { ...env.bundle!, divisions: [{ ...dv, schedBreaks: segs }, env.bundle!.divisions[1]!] } };
    draw(env2, HostSchedulePage);
    await waitFor(() => expect(segBoxes()).toHaveLength(2));
    expect(segBoxes().map((b) => segName(b).value)).toEqual(['四隊大合照', '頒獎、撤場']);
    expect(segCb(segBoxes()[1]!, 'start').value).toBe('13:30');
    pickOption(screen.getByRole('combobox', { name: '組別' }) as HTMLSelectElement, 'dv_u12');
    await waitFor(() => expect(segBoxes()).toHaveLength(0));
  });

  it('只有舊午休（breakStart／breakEnd）：每個比賽日一段「午休」，送出改成 breaks', async () => {
    const gen = vi.fn(async (input: CpGenerateScheduleInput) => genResult(input));
    draw(schedEnv({ brk: { start: '12:30', end: '13:45' }, actions: { generateSchedule: gen } }), HostSchedulePage);
    const days = dayGroups().length;
    await waitFor(() => expect(segBoxes()).toHaveLength(days));
    for (const b of segBoxes()) expect(segName(b).value).toBe('午休');
    fireEvent.click(btn('預覽'));
    await waitFor(() => expect(gen).toHaveBeenCalledTimes(1));
    const sent = gen.mock.calls[0]![0];
    expect(sent).not.toHaveProperty('breakStart');
    expect(sent.breaks).toHaveLength(days);
    for (const x of sent.breaks!) expect(x).toMatchObject({ start: '12:30', end: '13:45', label: '午休' });
  });
});

describe('排賽程：比賽日鐘點帶入', () => {
  // 每天：日期、比賽時間的開始與結束（同一個 group 裡後面還有休息時段的下拉，只取前兩個）
  const dayCells = () => dayGroups().map((g) => [dayDate(g), ...[...g.querySelectorAll('select')].slice(0, 2).map((x) => (x as HTMLSelectElement).value)]);

  it('開始帶建立賽事的首場鐘點（08:00），新增比賽日也一樣；送出照表單值', async () => {
    const gen = vi.fn(async (input: CpGenerateScheduleInput) => genResult(input));
    draw(schedEnv({ actions: { generateSchedule: gen } }), HostSchedulePage);
    // 最後一場 1/10 18:00 不早於 18:00：最後一天結束 23:59（顧問 §3.1452 ①）
    expect(dayCells()).toEqual([['2027-01-09', '08:00', '18:00'], ['2027-01-10', '08:00', '23:59']]);
    fireEvent.click(btn('新增比賽日'));
    // 首末日之間沒有缺口：日期是最後一天的隔天（整合稿 §2.6）；時間用 dayClock
    expect(dayCells()[2]).toEqual(['2027-01-11', '08:00', '18:00']);
    fireEvent.click(btn('移除 第 3 天'));
    fireEvent.click(btn('預覽'));
    await waitFor(() => expect(gen).toHaveBeenCalledTimes(1));
    expect(gen.mock.calls[0]![0].days).toEqual([
      { date: '2027-01-09', start: '08:00', end: '18:00' },
      { date: '2027-01-10', start: '08:00', end: '23:59' },
    ]);
  });

  it('主辦改過的鐘點與已存時段不被蓋掉：切組別後仍保留', async () => {
    const env = schedEnv();
    const dv = env.bundle!.divisions[0]!;
    const segs = [{ date: '2027-01-09', start: '10:45', end: '11:05', label: '四隊大合照' }];
    draw({ ...env, bundle: { ...env.bundle!, divisions: [{ ...dv, schedBreaks: segs }, env.bundle!.divisions[1]!] } }, HostSchedulePage);
    await waitFor(() => expect(segBoxes()).toHaveLength(1));
    expect(dayCells()[0]).toEqual(['2027-01-09', '08:00', '18:00']);
    pickOption(dayGroups()[0]!.querySelector('select') as HTMLSelectElement, '10:15');
    await waitFor(() => expect(dayCells()[0]![1]).toBe('10:15'));
    pickOption(screen.getByRole('combobox', { name: '組別' }) as HTMLSelectElement, 'dv_u12');
    await waitFor(() => expect(segBoxes()).toHaveLength(0));
    expect(dayCells()[0]).toEqual(['2027-01-09', '10:15', '18:00']);
  });
});

describe('排賽程：新增比賽日補缺口、每場分鐘數帶入（整合稿 §2.6）', () => {
  const dates = () => dayGroups().map(dayDate);

  it('組別存過不在刻度上的分鐘數（37）：下拉照樣顯示並保留，送出就是 37', async () => {
    const gen = vi.fn(async (input: CpGenerateScheduleInput) => genResult(input));
    const env = schedEnv({ actions: { generateSchedule: gen } });
    const [adult, youth] = env.bundle!.divisions;
    draw({ ...env, bundle: { ...env.bundle!, divisions: [{ ...adult!, matchMinutes: 37 }, youth!] } }, HostSchedulePage);
    const minutes = () => screen.getByRole('combobox', { name: '每場分鐘數' }) as HTMLSelectElement;
    await waitFor(() => expect(minutes().value).toBe('37'));
    const vals = [...minutes().options].map((o) => o.value);
    expect(vals.indexOf('37')).toBe(vals.indexOf('35') + 1);
    fireEvent.click(btn('預覽'));
    await waitFor(() => expect(gen).toHaveBeenCalledTimes(1));
    expect(gen.mock.calls[0]![0].matchMinutes).toBe(37);
  });

  it('新增比賽日先補首末日之間缺的日期、依日期插入；沒有缺口才用最後一天的隔天；時間一律 dayClock', async () => {
    draw(schedEnv(), HostSchedulePage);
    const second = dayGroups()[1]!.querySelector('input[type="date"]') as HTMLInputElement;
    fireEvent.input(second, { target: { value: '2027-01-12' } });
    await waitFor(() => expect(dates()).toEqual(['2027-01-09', '2027-01-12']));
    fireEvent.click(btn('新增比賽日'));
    expect(dates()).toEqual(['2027-01-09', '2027-01-10', '2027-01-12']);
    fireEvent.click(btn('新增比賽日'));
    expect(dates()).toEqual(['2027-01-09', '2027-01-10', '2027-01-11', '2027-01-12']);
    fireEvent.click(btn('新增比賽日'));
    expect(dates()).toEqual(['2027-01-09', '2027-01-10', '2027-01-11', '2027-01-12', '2027-01-13']);
    // 插進中間的那天用 dayClock（首場 08:00），不沿用最後一天的 23:59
    const mid = [...dayGroups()[1]!.querySelectorAll('select')].slice(0, 2).map((x) => (x as HTMLSelectElement).value);
    expect(mid).toEqual(['08:00', '18:00']);
  });

  it('每場分鐘數：組別存過就帶組別的值，沒存就保留目前欄位的值', async () => {
    const env = schedEnv();
    const [adult, youth] = env.bundle!.divisions;
    draw({ ...env, bundle: { ...env.bundle!, divisions: [{ ...adult!, matchMinutes: null }, { ...youth!, matchMinutes: 25 }] } }, HostSchedulePage);
    const minutes = () => screen.getByRole('combobox', { name: '每場分鐘數' }) as HTMLSelectElement;
    expect(minutes().value).toBe('40');
    // 每場 1～30 每 1 分、之後每 5 分到 180；緩衝 0～15 每 1 分、之後每 5 分到 60（顧問 §3.1458：不丟掉改前數字欄填得到的值）
    const vals = [...minutes().options].map((o) => o.value);
    expect([vals[0], vals[1], vals[29], vals[30], vals[vals.length - 1], vals.length]).toEqual(['1', '2', '30', '35', '180', 60]);
    expect(vals).toEqual(expect.arrayContaining(['8', '12']));
    const buffer = () => screen.getByRole('combobox', { name: '場間緩衝（分鐘）' }) as HTMLSelectElement;
    const bufs = [...buffer().options].map((o) => o.value);
    expect([bufs[0], bufs[15], bufs[16], bufs[bufs.length - 1], bufs.length]).toEqual(['0', '15', '20', '60', 25]);
    pickOption(minutes(), '12');
    await waitFor(() => expect(minutes().value).toBe('12'));
    pickOption(minutes(), '8');
    await waitFor(() => expect(minutes().value).toBe('8'));
    pickOption(buffer(), '3');
    await waitFor(() => expect(buffer().value).toBe('3'));
    pickOption(minutes(), '50');
    await waitFor(() => expect(minutes().value).toBe('50'));
    pickOption(screen.getByRole('combobox', { name: '組別' }) as HTMLSelectElement, 'dv_u12');
    await waitFor(() => expect(minutes().value).toBe('25'));
    pickOption(screen.getByRole('combobox', { name: '組別' }) as HTMLSelectElement, 'dv_adult');
    await waitFor(() => expect((screen.getByRole('combobox', { name: '組別' }) as HTMLSelectElement).value).toBe('dv_adult'));
    expect(minutes().value).toBe('25');
  });
});

describe('排賽程：晚場比賽日、目前賽程入口', () => {
  it('晚場（19:30–23:59）：休息時段只列 19:30～23:55；新增的第一段從當天開始起算（放不下 12:00–13:00）', async () => {
    draw(schedEnv(), HostSchedulePage);
    const [start, end] = [...dayGroups()[0]!.querySelectorAll('select')] as HTMLSelectElement[];
    pickOption(end!, '23:59');
    await waitFor(() => expect((dayGroups()[0]!.querySelectorAll('select')[1] as HTMLSelectElement).value).toBe('23:59'));
    pickOption(start!, '19:30');
    await waitFor(() => expect((dayGroups()[0]!.querySelector('select') as HTMLSelectElement).value).toBe('19:30'));
    fireEvent.click(within(dayGroups()[0]!).getByRole('button', { name: '新增時段' }));
    await waitFor(() => expect(segBoxes()).toHaveLength(1));
    const box = segBoxes()[0]!;
    expect(`${segCb(box, 'start').value}-${segCb(box, 'end').value}`).toBe('19:30-20:00');
    const opts = [...segCb(box, 'start').options].map((o) => o.value);
    expect([opts[0], opts[opts.length - 1], opts.length]).toEqual(['19:30', '23:55', 54]);
  });

  it('目前賽程「N 場 ›」到賽程管理', async () => {
    draw(schedEnv({ locked: true }), HostSchedulePage);
    fireEvent.click(btn('6 場'));
    await waitFor(() => expect(location.pathname).toMatch(/^\/competitions\/[^/]+\/matches$/));
    window.history.replaceState(null, '', '/');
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

  it('逐場清單依時間插入後端回的時段（名稱用後端清理後的值），一列寫開始、名稱與結束', async () => {
    const gen = vi.fn(async (input: CpGenerateScheduleInput) => genResult(input, {
      perDay: [{ date: '2027-01-09', n: 3 }, { date: '2027-01-10', n: 3 }],
      rows: ROWS,
      breaks: [{ date: '2027-01-09', start: '10:45', end: '11:05', label: '四隊 大合照' }, { date: '2027-01-10', start: '13:30', end: '14:00', label: '頒獎' }],
    }));
    draw(schedEnv({ actions: { generateSchedule: gen } }), HostSchedulePage);
    fireEvent.click(btn('預覽'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /逐場清單/ }));
    await waitFor(() => expect(dialog.querySelectorAll('.cph-rows__l li')).toHaveLength(8));
    const text = [...dialog.querySelectorAll('.cph-rows__l li')].map((li) => li.textContent ?? '');
    expect(text[2]).toBe('10:45四隊 大合照　～11:05');
    expect(text[7]).toBe('13:30頒獎　～14:00');
    expect(text[3]).toContain('13:00');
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
  // 重設計第 1 批：清除這組賽程收進頁首 ⋮（取代頂端卡的紅框鈕），選了照舊跳二次確認
  const clearBtn = () => screen.queryByRole('button', { name: '更多' }) as HTMLButtonElement | null;
  const openClear = () => {
    fireEvent.click(clearBtn()!);
    fireEvent.click(screen.getByRole('menuitem', { name: '清除這組賽程' }));
  };

  it('頁首 ⋮ 有清除這組賽程；確認後呼叫 clearSchedule，這組回到尚未排賽程、籤位表拿掉；取消則不送', async () => {
    const clear = vi.fn(async () => ({}));
    const env = schedEnv({ locked: true, actions: { clearSchedule: clear as CpActions['clearSchedule'] } });
    const repo = env.repo as FakeCpRepo;
    draw(env, HostSchedulePage);
    await waitFor(() => expect(slotButtons()).toHaveLength(4));
    const reads = () => repo.calls().filter((name) => name === 'listApprovedInDivision').length;
    expect(reads()).toBe(1);
    openClear();
    let ask = await screen.findByRole('alertdialog');
    expect(ask.textContent).toContain('成人組已排 6 場，');
    expect(ask.textContent).toContain('清除後這組賽程會全部刪掉，');
    expect(ask.textContent).toContain('之後要重新預覽並產生。');
    fireEvent.click(ask.querySelector('#app-confirm-cancel') as HTMLButtonElement);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(clear).not.toHaveBeenCalled();
    openClear();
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
    openClear();
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '清除賽程' }));
    await waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toBe('已有比賽結果，不能重排賽程'));
    expect(screen.queryByText('尚未排賽程')).toBeNull();
    expect(clearBtn()).not.toBeNull();
  });
});
