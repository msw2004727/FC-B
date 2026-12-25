import { describe, expect, it } from 'vitest';

import { OPS_LATEST, OPS_NOSHOW, OPS_RANGE } from '../board/contract-fixtures';
import { parseInsights } from './ops-insights';
import { noShowPeriod, parseOpsSummaryLatest, parseOpsSummaryNoShow, periodBlock } from './ops-data';

const latest = parseOpsSummaryLatest(OPS_LATEST);
const insights = (OPS_LATEST.periods as Record<string, { insights: Record<string, unknown> }>).d60!.insights;

describe('契約範例', () => {
  it('60 天：五組都讀得到，少於 5 維持 -1', () => {
    const block = latest.periods.d60!;
    expect(block.insights).toEqual(insights);
    expect(block.insights!.cancel!.buckets[3]).toBe(-1);
    expect(block.insights!.supply!.short[1]).toEqual({ sport: 'badminton', region: '', slot: 'we.am', events: 8, waiting: -1 });
    expect(block.trend).toBeUndefined();
    expect(block.kpi.joined).toBeUndefined();
  });

  it('全部：沒有上一期、還沒有的那組是 null、趨勢按月 11 點', () => {
    const block = latest.periods.all!;
    expect(block.insights!.newcomer).toBeNull();
    expect(block.insights!.hosts).toEqual({ matured: 61, again: 33 });
    expect(block.kpi.joined).toEqual({ cur: 980, prev: null });
    expect(block.trend!.unit).toBe('month');
    expect(block.trend!.points).toHaveLength(11);
  });

  it('放鴿子與自訂用同一個形狀', () => {
    expect(parseOpsSummaryNoShow(OPS_NOSHOW).periods.all!.trend!.points).toHaveLength(2);
    expect(periodBlock(OPS_RANGE.block).kpi.joined).toEqual({ cur: 38, prev: -1 });
    expect(noShowPeriod(OPS_RANGE.noshow)).toEqual(OPS_RANGE.noshow);
  });
});

describe('壞資料只影響自己那組', () => {
  it('沒有 insights 是 undefined（舊後端），和有欄位但沒資料不同', () => {
    expect(parseInsights(undefined)).toBeUndefined();
    expect(parseInsights('x')).toBeUndefined();
    expect(parseInsights({})).toEqual({ newcomer: null, hosts: null, supply: null, capacity: null, cancel: null });
  });

  it.each([
    ['newcomer', { matured: 20, first: 10 }],
    ['newcomer', { matured: 20, first: 10, second: 1.5 }],
    ['hosts', { matured: -2, again: 0 }],
    ['capacity', { capped: '3', full: 0, waited: 0, promoted: 0 }],
    ['cancel', { buckets: [1, 2, 3], refilledPct: 1 }],
    ['supply', { cells: 3, short: {}, loose: [] }],
  ])('%s 不合格 → null，其他四組照常 %#', (key, bad) => {
    const parsed = parseInsights({ ...insights, [key]: bad })!;
    expect(parsed[key as keyof typeof parsed]).toBeNull();
    expect(Object.values(parsed).filter((v) => v === null)).toHaveLength(1);
  });

  it('名單最多 5 列；時段不認得的那列丟掉', () => {
    const row = { sport: 'football', region: '北部', slot: 'wd.am', events: 6, waiting: 9 };
    const supply = parseInsights({ supply: { cells: 9, short: [{ ...row, slot: 'wd.dawn' }, ...Array.from({ length: 7 }, () => row)], loose: [] } })!.supply!;
    expect(supply.short).toHaveLength(5);
    expect(supply.short.every((cell) => cell.slot === 'wd.am')).toBe(true);
  });

  it('趨勢：不認得的分段整條不收；日期壞掉的點不收；人數以外出現負數當作沒資料', () => {
    const point = { d: '2026-12-01', end: '2026-12-24', newUsers: -1, eventsHeld: 1, registrations: 1, completed: 1, counted: 1, countedEvents: 1, joined: -1 };
    expect(periodBlock({ trend: { unit: 'year', points: [point] } }).trend).toBeUndefined();
    const points = periodBlock({ trend: { unit: 'month', points: [point, { ...point, d: 'x' }] } }).trend!.points;
    expect(points).toHaveLength(1);
    expect(points[0]).toMatchObject({ newUsers: null, joined: -1 });
  });
});
