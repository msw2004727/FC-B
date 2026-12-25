// 後台兩頁截圖台的示意資料：先造每天的數字，再照後端規則加總成各期間，走正式的解析器。名字都是假的。
import type { DateRange } from '@/features/ops-dashboard/board/board-types';

export const LAST = '2026-12-24';
const FIRST = '2026-02-26';
const NOSHOW_SINCE = '2026-11-07';
const DAY = 86_400_000;
const ms = (d: string): number => Date.parse(`${d}T00:00:00Z`);
const key = (at: number): string => new Date(at).toISOString().slice(0, 10);
export const back = (days: number): DateRange => ({ start: key(ms(LAST) - (days - 1) * DAY), end: LAST });

interface Day { d: string; newUsers: number; eventsHeld: number; registrations: number; completed: number; counted: number; countedEvents: number; noShow: number }
const TOTAL = (ms(LAST) - ms(FIRST)) / DAY + 1;
const DAYS: Day[] = Array.from({ length: TOTAL }, (_, i) => {
  const d = key(ms(FIRST) + i * DAY);
  const weekend = [0, 6].includes(new Date(ms(d)).getUTCDay());
  const grow = 0.35 + 0.65 * (i / TOTAL);
  const eventsHeld = Math.max(0, Math.round((weekend ? 5 : 2.6) * grow + Math.sin(i / 6)));
  const registrations = Math.round(eventsHeld * (12.4 + Math.sin(i / 9) * 1.6));
  const open = d >= NOSHOW_SINCE;
  const counted = open ? Math.round(registrations * 0.96) : 0;
  const noShow = open ? Math.round(counted * 0.03) : 0;
  return { d, newUsers: Math.max(0, Math.round(2.1 + Math.sin(i / 5) * 1.6)), eventsHeld, registrations, completed: Math.round(counted * 0.88), counted, countedEvents: open ? eventsHeld : 0, noShow };
});
const users = DAYS.reduce((n, x) => n + x.newUsers, 0);
export const USERS = users + 12;

const pick = ({ start, end }: DateRange): Day[] => DAYS.filter((x) => x.d >= start && x.d <= end);
const sum = (list: Day[], k: Exclude<keyof Day, 'd'>): number => list.reduce((n, x) => n + x[k], 0);
/** 不重複人數沒辦法用加的，用次數估一個合理的值，不超過總用戶。 */
const unique = (regs: number): number => Math.round(Math.min(regs, USERS * 0.92 * (1 - Math.exp(-regs / 700))));

export function trend(range: DateRange) {
  const len = (ms(range.end) - ms(range.start)) / DAY + 1;
  const unit = len <= 31 ? 'day' : len <= 92 ? 'week' : 'month';
  const groups = new Map<string, Day[]>();
  for (const x of pick(range)) {
    const at = new Date(ms(x.d));
    const g = unit === 'day' ? x.d : unit === 'month' ? x.d.slice(0, 7) : key(ms(x.d) - ((at.getUTCDay() + 6) % 7) * DAY);
    groups.set(g, [...(groups.get(g) ?? []), x]);
  }
  const make = <K extends Exclude<keyof Day, 'd'>>(keys: K[]) => [...groups.values()].map((list) => ({ d: list[0]!.d, end: list[list.length - 1]!.d, ...Object.fromEntries(keys.map((k) => [k, sum(list, k)])) }));
  const main = make(['newUsers', 'eventsHeld', 'registrations', 'completed', 'counted', 'countedEvents']);
  return {
    main: { unit, points: main.map((p) => ({ ...p, joined: unique((p as unknown as Day).registrations) })) },
    noshow: { unit, points: make(['noShow', 'counted', 'countedEvents']) },
  };
}

const HOSTS = ['阿哲', '小安', '大樹'];
const EVENTS: [string, number, number][] = [['週三羽球 中階場', 24, 24], ['週六足球 五人制', 20, 20], ['河堤慢跑 10K', 27, 30]];

/** kind：fixed＝有活躍用戶；ranged＝參加活動的人數＋趨勢。 */
export function period(range: DateRange, kind: 'fixed' | 'ranged') {
  const len = (ms(range.end) - ms(range.start)) / DAY + 1;
  const before = { start: key(ms(range.start) - len * DAY), end: key(ms(range.start) - DAY) };
  const hasPrev = before.start >= FIRST;
  const cur = pick(range);
  const prev = hasPrev ? pick(before) : [];
  const pair = (k: Exclude<keyof Day, 'd'>) => ({ cur: sum(cur, k), prev: hasPrev ? sum(prev, k) : null });
  const events = sum(cur, 'eventsHeld');
  const regs = sum(cur, 'registrations');
  const capped = Math.round(events * 0.86);
  const waited = Math.round(regs * 0.07);
  const low = (n: number): number => (n > 0 && n < 5 ? -1 : n);
  const matured = Math.round(sum(cur, 'newUsers') * 0.95);
  const hosts = Math.round(len / 9) + 8;
  const cancels = Math.round(regs * 0.1);
  const t = trend(range);
  const nsKeys = { noShow: sum(cur, 'noShow'), counted: sum(cur, 'counted'), countedEvents: sum(cur, 'countedEvents'), prevNoShow: sum(prev, 'noShow'), prevCounted: sum(prev, 'counted'), prevCountedEvents: sum(prev, 'countedEvents') };
  return {
    block: {
      ...range, prevStart: hasPrev ? before.start : '', prevEnd: hasPrev ? before.end : '', complete: true, prevComplete: hasPrev,
      kpi: {
        activeUsers: kind === 'fixed' ? { cur: Math.round(unique(regs) * 1.1), prev: hasPrev ? unique(sum(prev, 'registrations')) : null } : { cur: null, prev: null },
        ...(kind === 'ranged' ? { joined: { cur: low(unique(regs)), prev: hasPrev ? low(unique(sum(prev, 'registrations'))) : null } } : {}),
        newUsers: pair('newUsers'), eventsHeld: pair('eventsHeld'), registrations: pair('registrations'),
        attend: { completed: sum(cur, 'completed'), counted: sum(cur, 'counted'), countedEvents: sum(cur, 'countedEvents'), prevCompleted: sum(prev, 'completed'), prevCounted: sum(prev, 'counted'), prevCountedEvents: sum(prev, 'countedEvents') },
      },
      topEvents: EVENTS.map(([title, occupied, max], i) => ({ docId: `e${i}`, title, dateKey: LAST, occupied, max })),
      topHosts: HOSTS.map((name, i) => ({ uid: `h${i}`, name, events: Math.max(1, Math.round(events * [0.15, 0.1, 0.08][i]!)), registrations: Math.max(1, Math.round(regs * [0.16, 0.1, 0.08][i]!)) })),
      insights: {
        newcomer: { matured, first: low(Math.round(matured * 0.61)), second: low(Math.round(matured * 0.26)) },
        hosts: { matured: hosts, again: low(Math.round(hosts * 0.62)) },
        supply: events < 20 ? { cells: 0, short: [], loose: [] } : {
          cells: 11,
          short: [
            { sport: 'badminton', region: '北部', slot: 'wd.night', events: Math.round(events * 0.2), waiting: Math.round(waited * 0.16) },
            { sport: 'football', region: '北部', slot: 'we.am', events: Math.round(events * 0.13), waiting: Math.round(waited * 0.11) },
            { sport: 'volleyball', region: '中部', slot: 'wd.night', events: Math.max(5, Math.round(events * 0.08)), waiting: low(Math.round(waited * 0.05)) },
          ],
          loose: [
            { sport: 'dodgeball', region: '東部&外島', slot: 'we.pm', events: 5, fillPct: 24 },
            { sport: 'running', region: '南部', slot: 'wd.am', events: 6, fillPct: 31 },
            { sport: 'basketball', region: '', slot: 'we.night', events: 9, fillPct: 42 },
          ],
        },
        capacity: { capped, full: Math.round(capped * 0.42), waited: low(waited), promoted: low(Math.round(waited * 0.64)) },
        cancel: { buckets: [0.48, 0.26, 0.18, 0.08].map((r) => low(Math.round(cancels * r))), refilledPct: cancels >= 20 ? 61 : null },
      },
      ...(kind === 'ranged' ? { trend: t.main } : {}),
    },
    noshow: { ...nsKeys, ...(kind === 'ranged' ? { trend: t.noshow } : {}) },
  };
}

const stamp = { toMillis: (): number => Date.parse(`2026-12-24T19:04:00Z`) };
export const NOW = Date.parse('2026-12-25T02:00:00Z');
const FIXED = { d7: period(back(7), 'fixed'), d30: period(back(30), 'fixed'), d60: period(back(60), 'fixed'), d90: period(back(90), 'fixed'), all: period({ start: FIRST, end: LAST }, 'ranged') };
const each = <K extends 'block' | 'noshow'>(k: K) => Object.fromEntries(Object.entries(FIXED).map(([id, v]) => [id, v[k]]));

export const latestDoc: Record<string, unknown> = {
  schemaVersion: 1, generatedAt: stamp, asOf: LAST, noshowSince: NOSHOW_SINCE, users: { totalUsers: USERS, qaUsers: 0 },
  periods: each('block'),
  trend: { daily: DAYS.slice(-90).map((x, i) => ({ ...x, active7: Math.round(96 + i * 0.4 + Math.sin(i / 4) * 7), active30: null })) },
  upcomingLowFill: [], upcomingLowFillOverflow: 0,
  attention: [{ kind: 'stuck_event', refId: 'e9', title: '河堤慢跑 8K' }],
  cost: { month: '2026-12', currency: 'TWD', monthToDate: 6420, projected: 8150, prevMonthTotal: 7960, sourceDateKey: LAST },
  lineQuota: null, integrity: { lastReconcileAt: stamp, lastMismatchDays: [] },
};
export const noshowDoc: Record<string, unknown> = { schemaVersion: 1, generatedAt: stamp, asOf: LAST, periods: each('noshow'), trend: { daily: DAYS.slice(-90) }, attention: [] };
