import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OpsKpiGrid } from '../components/OpsKpiGrid';
import { OpsTrendChart } from '../components/OpsTrendChart';
import { buildKpis } from '../data/ops-metrics';
import type { PeriodBlock } from '../data/ops-summary-types';
import { opsT } from '../ops-strings';
import type { DateRange } from './board-types';
import { CancelCard, CapacityCard, HostReturnCard, NewcomerCard, ratio, shown, SupplyCard } from './InsightCards';
import { failureText, RangeBar } from './RangeBar';
import { failureOf, rangeDays, rangeError, useRangeState } from './range';

const LAST = '2026-12-24';
const text = (el: Element): string => el.textContent ?? '';
afterEach(cleanup);

describe('自訂日期', () => {
  it('365 天可以、366 天不行；倒過來、不存在的日期、今天以後都擋', () => {
    expect(rangeDays({ start: '2025-12-25', end: LAST })).toBe(365);
    expect(rangeError({ start: '2025-12-25', end: LAST }, LAST)).toBeNull();
    expect(rangeError({ start: '2025-12-24', end: LAST }, LAST)).toBe('err.range');
    expect(rangeError({ start: '2026-12-02', end: '2026-12-01' }, LAST)).toBe('err.order');
    expect(rangeError({ start: '2026-02-30', end: '2026-03-02' }, LAST)).toBe('err.dates');
    expect(rangeError({ start: '', end: LAST }, LAST)).toBe('err.dates');
    expect(rangeError({ start: '2026-12-01', end: '2026-12-25' }, LAST)).toBe('err.future');
  });

  function Page({ load }: { load: (r: DateRange) => Promise<string> }) {
    const s = useRangeState(load, 'd30');
    return (
      <>
        <RangeBar value={s.value} status={s.status} failure={s.failure} lastDay={LAST} initial={{ start: '2026-12-01', end: LAST }} onPick={s.pick} onSubmit={(r) => void s.submit(r)} />
        <output>{s.value === 'custom' ? s.custom : s.value}</output>
      </>
    );
  }
  const click = (name: string): void => { fireEvent.click(screen.getByRole('button', { name })); };

  it('超過 365 天不送出，寫出原因', () => {
    const load = vi.fn(() => Promise.resolve('x'));
    render(<Page load={load} />);
    click('自訂');
    fireEvent.input(screen.getByLabelText('開始日期'), { target: { value: '2025-01-01' } });
    click('查詢');
    expect(text(screen.getByRole('alert'))).toBe('最多 365 天');
    expect(load).not.toHaveBeenCalled();
  });

  it('自訂失敗只影響自訂：原來的 30 天還在，重試成功才換', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce('自訂的數字');
    render(<Page load={load} />);
    click('自訂');
    click('查詢');
    expect(text(await screen.findByRole('alert'))).toBe('讀取失敗，仍顯示 30 天');
    expect(text(screen.getByRole('status'))).toBe('d30');
    click('重試');
    await waitFor(() => expect(text(screen.getByRole('status'))).toBe('自訂的數字'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    [{ code: 'functions/permission-denied' }, '沒有查看權限'],
    [{ code: 'permission-denied', details: { reason: 'no_permission' } }, '沒有查看權限'],
    [{ code: 'unauthenticated', details: { reason: 'sign_in' } }, '請重新登入'],
    [{ code: 'resource-exhausted', details: { reason: 'rate' } }, '查詢太頻繁，請稍後再試'],
    [{ code: 'invalid-argument', details: { reason: 'bad_request' } }, '讀取失敗，仍顯示 30 天'],
    [{ code: 'invalid-argument', details: { reason: 'bad_date' } }, '請選擇日期'],
    [{ code: 'out-of-range', details: { reason: 'order' } }, '開始不可晚於結束'],
    [{ code: 'out-of-range', details: { reason: 'future', lastDay: '2026-12-23' } }, '最晚到 12/23'],
    [{ code: 'out-of-range', details: { reason: 'too_long' } }, '最多 365 天'],
    [{ code: 'failed-precondition', details: { reason: 'not_ready' } }, '讀取失敗，仍顯示 30 天'],
    [{ code: 'out-of-range', details: { reason: 'before_data', firstDay: '2026-02-26' } }, '資料從 2026/02/26 開始'],
    [{ code: 'out-of-range', details: { reason: 'expired' } }, '這段已超過保存期限，請改選全部'],
    [{ code: 'internal', details: { reason: 'read_failed' } }, '讀取失敗，仍顯示 30 天'],
    [{ code: 'out-of-range', details: { reason: 'future', lastDay: '<b>' } }, '讀取失敗，仍顯示 30 天'],
    [{ code: 'not-found' }, '讀取失敗，仍顯示 30 天'],
    [undefined, '讀取失敗，仍顯示 30 天'],
  ])('失敗原因換成一句話 %#', (err, want) => {
    expect(failureText(failureOf(err), 'd30')).toBe(want);
  });

  it('後端說最晚到哪天：數字不變；改了日期，那句話就收掉', async () => {
    const load = vi.fn().mockRejectedValue({ code: 'out-of-range', details: { reason: 'future', lastDay: '2026-12-23' } });
    render(<Page load={load} />);
    click('自訂');
    click('查詢');
    expect(text(await screen.findByRole('alert'))).toBe('最晚到 12/23');
    expect(text(screen.getByRole('status'))).toBe('d30');
    fireEvent.input(screen.getByLabelText('結束日期'), { target: { value: '2026-12-23' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: '查詢' })).toBeTruthy();
  });

  it('後端還沒有的固定期間不畫，自訂一直在', () => {
    render(<RangeBar value="d7" status="idle" available={['d7', 'd90']} lastDay={LAST} initial={{ start: LAST, end: LAST }} onPick={() => undefined} onSubmit={() => undefined} />);
    expect(screen.getAllByRole('button').map(text)).toEqual(['7 天', '90 天', '自訂']);
  });

  it('查詢中改選 90 天，晚回來的自訂結果不會蓋掉', async () => {
    let done: (v: string) => void = () => undefined;
    render(<Page load={() => new Promise<string>((resolve) => { done = resolve; })} />);
    click('自訂');
    click('查詢');
    expect((screen.getByRole('button', { name: '查詢中' }) as HTMLButtonElement).disabled).toBe(true);
    click('90 天');
    await act(async () => { done('晚到'); await Promise.resolve(); });
    expect(text(screen.getByRole('status'))).toBe('d90');
  });
});

describe('小數字與分母', () => {
  it('-1 寫少於 5；分母 19 不給百分比、20 才給', () => {
    expect(shown(-1)).toBe('少於 5');
    expect(ratio(10, 19)).toBeNull();
    expect(ratio(10, 20)).toBe(50);
    expect(ratio(-1, 100)).toBeNull();
  });

  it('新會員不到 20 人只列人數、不畫長條', () => {
    const { container } = render(<NewcomerCard stats={{ matured: 12, first: 7, second: -1 }} />);
    expect(text(container)).toContain('少於 5');
    expect(text(container)).not.toContain('%');
    expect(container.querySelector('.bd-funnel i')).toBeNull();
  });

  it('漏斗：第二段寫明是「其中」，長度照同一個分母', () => {
    const { container } = render(<NewcomerCard stats={{ matured: 51, first: 31, second: 13 }} />);
    expect(text(container)).toContain('其中兩場以上13 人25%');
    expect([...container.querySelectorAll<HTMLElement>('.bd-funnel i i')].map((i) => i.style.width)).toEqual(['61%', '25%']);
  });

  it('兩場以上被遮住時，長條也不畫那一段', () => {
    const { container } = render(<NewcomerCard stats={{ matured: 40, first: 20, second: -1 }} />);
    expect(container.querySelectorAll('.bd-funnel i i')).toHaveLength(1);
    expect(text(container)).toContain('少於 5');
  });

  it('主辦人 15／24：63%、十個點亮六個；沒資料寫一句', () => {
    const { container, rerender } = render(<HostReturnCard stats={{ matured: 24, again: 15 }} />);
    expect(text(container)).toContain('63%');
    expect(container.querySelectorAll('.bd-dots [data-on="1"]')).toHaveLength(6);
    rerender(<HostReturnCard stats={null} />);
    expect(text(container)).toContain('資料還不夠');
  });

  it('額滿場次不到 20 場不給比例；沒人候補不寫 0%', () => {
    const { container } = render(<CapacityCard stats={{ capped: 9, full: 3, waited: 0, promoted: 0 }} />);
    expect(text(container)).toContain('3／9 場');
    expect(text(container)).not.toContain('%');
  });

  it('取消時點：被遮住的一段沒有直條高度，樣本不夠不下結論', () => {
    const { container, rerender } = render(<CancelCard stats={{ buckets: [6, -1, 0, 0], refilledPct: null }} />);
    const bars = [...container.querySelectorAll<HTMLElement>('.bd-cols i')].map((i) => i.style.height);
    expect(bars).toEqual(['100%', '0%', '0%', '0%']);
    expect(text(container)).not.toContain('最多');
    rerender(<CancelCard stats={{ buckets: [58, 31, 22, 9], refilledPct: 61 }} />);
    expect(text(container)).toContain('3 天前取消最多');
  });

  it('供需：沒有一格達 5 場時兩份名單都寫資料還不夠，不下「沒有」的結論', () => {
    const { container } = render(<SupplyCard stats={{ cells: 0, short: [], loose: [] }} />);
    expect([...container.querySelectorAll('.bd-empty')].map(text)).toEqual(['資料還不夠', '資料還不夠']);
    cleanup();
    const met = render(<SupplyCard stats={{ cells: 3, short: [], loose: [] }} />).container;
    expect([...met.querySelectorAll('.bd-empty')].map(text)).toEqual(['沒有名額不夠的活動', '沒有常開不滿的活動']);
  });

  it('供需：還沒資料與沒有符合的活動是兩句不同的話', () => {
    const { container, rerender } = render(<SupplyCard stats={null} />);
    expect(text(container)).toContain('資料還不夠');
    rerender(<SupplyCard stats={{ cells: 4, short: [], loose: [{ sport: 'badminton', region: '', slot: 'we.am', events: 6, fillPct: 31 }] }} />);
    expect(text(container)).toContain('沒有名額不夠的活動');
    expect(text(container)).toContain('不限地區・週末上午');
  });
});

it('上一期不完整：關鍵數字的變化顯示「—」，第一格換成參加活動的人數', () => {
  const pair = { cur: 30, prev: 20 };
  const period = { prevComplete: false, kpi: { activeUsers: pair, newUsers: pair, eventsHeld: pair, registrations: pair, attend: null } } as unknown as PeriodBlock;
  const cards = buildKpis({ period, totalUsers: null, openEvents: null, noshow: null, showNoShow: false });
  const { container } = render(<OpsKpiGrid cards={cards} t={opsT} activeLabel="參加活動的人數" />);
  expect(text(container.querySelector('[data-kpi="active"]')!)).toBe('參加活動的人數30—');
  expect(text(container)).not.toMatch(/[▲▼]/);
});

it('自訂期間的趨勢和關鍵數字用同一個指標：7 天 7 點，缺的那天斷線', () => {
  const day = (i: number): string => `2026-12-${18 + i}`;
  const daily = Array.from({ length: 7 }, (_, i) => ({ d: day(i), active7: 99, active30: 99, newUsers: 0, eventsHeld: 0, registrations: 0, completed: 0, counted: 0, countedEvents: 0 }));
  const chart = (users: (number | null)[]) => (
    <OpsTrendChart period="d7" asOf={LAST} periodBlock={null} daily={daily} monthly={[]} noshowDaily={[]} noshowMonthly={[]} showNoShow t={opsT} joined={users.map((n, i) => ({ d: day(i), users: n }))} />
  );
  const { container, rerender } = render(chart([10, 0, 0, 0, 0, 14, 0]));
  expect(text(container.querySelector('[data-metric="active"] button, button[data-metric="active"]')!)).toBe('參加活動的人數');
  expect(text(container)).toContain('每日人數');
  expect(text(container)).not.toContain('活躍');
  expect(container.querySelector('svg')!.getAttribute('data-dots')).toBe('7');
  expect([...container.querySelectorAll('.od-trend-axis')].map(text).filter((v) => v.includes('/'))).toEqual(['12/18', '12/20', '12/22', '12/24']);
  rerender(chart([10, 0, 0, null, 0, 14, 0]));
  expect(container.querySelector('svg')!.getAttribute('data-dots')).toBe('6');
  expect(container.querySelector('svg')!.getAttribute('data-lines')).toBe('2');
});
