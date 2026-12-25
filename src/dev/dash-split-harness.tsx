// 後台兩頁拆分截圖台：正式元件＋示意資料（假名）。不登入、不連 Firestore，不參與正式 build。
// ?page=ops|usage、?scene=ok|thin|failed|loading、?tab=notify|fails、?theme=light|dark
import { render } from 'preact';
import '../styles/legacy-vars.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/legacy/base.css';
import '../styles/legacy/layout.css';
import '../styles/legacy-body-state.css';
import '../styles/legacy-line-height.css';
import '@/ui/app-shell.css';
import '@/features/ops-dashboard/ops-dashboard.css';
import catalog from '@/core/usage-catalog.json';
import { boardT } from '@/features/ops-dashboard/board/board-strings';
import type { OpsInsights } from '@/features/ops-dashboard/board/board-types';
import { InsightCards } from '@/features/ops-dashboard/board/InsightCards';
import { RangeBar } from '@/features/ops-dashboard/board/RangeBar';
import { useRangeState } from '@/features/ops-dashboard/board/range';
import { OpsAttention } from '@/features/ops-dashboard/components/OpsAttention';
import { OpsCostCard } from '@/features/ops-dashboard/components/OpsCostCard';
import { OpsKpiGrid } from '@/features/ops-dashboard/components/OpsKpiGrid';
import { OpsRankCard } from '@/features/ops-dashboard/components/OpsRankCard';
import { OpsTrendChart } from '@/features/ops-dashboard/components/OpsTrendChart';
import { costFigures, type KpiCard } from '@/features/ops-dashboard/data/ops-metrics';
import type { TrendDaily } from '@/features/ops-dashboard/data/ops-summary-types';
import { opsT } from '@/features/ops-dashboard/ops-strings';
import type { NotifyStats, TextBlocked } from '@/features/usage-dashboard/NotifyCards';
import { UsageDashboardView, type UsageTab } from '@/features/usage-dashboard/UsageDashboardView';
import type { CatalogEvents, UsageWindow } from '@/features/usage-dashboard/usage-view';
import { setLocale } from '@/i18n/i18n';

const q = new URLSearchParams(location.search);
const scene = q.get('scene') ?? 'ok';
const thin = scene === 'thin';
const LAST = '2026-12-24';
const RANGE = { start: '2026-12-18', end: LAST };
document.documentElement.setAttribute('data-theme', q.get('theme') === 'dark' ? 'dark' : 'light');

const up = (absText: string) => ({ kind: 'up', unit: 'pct', absText, good: true }) as const;
// 資料不足：一週只有 2 場，報名 11＋16＝27 人次，簽到 10＋14＝24 人次，其中 1 人兩場都來＝23 人。
const KPIS: KpiCard[] = thin ? [
  { id: 'active', value: '23', delta: { kind: 'na' }, sub: null },
  { id: 'new', value: '6', delta: { kind: 'na' }, sub: { kind: 'total', count: 642 } },
  { id: 'held', value: '2', delta: { kind: 'na' }, sub: { kind: 'open', count: 5 } },
  { id: 'regs', value: '27', delta: { kind: 'na' }, sub: { kind: 'perEvent', count: '13.5' } },
  { id: 'attend', value: '—', delta: { kind: 'na' }, sub: { kind: 'counted', count: 2 } },
  { id: 'noshow', value: '—', delta: { kind: 'na' }, sub: { kind: 'noshowN', count: 3 } },
] : [
  { id: 'active', value: '186', delta: up('9'), sub: { kind: 'share', pct: 29 } },
  { id: 'new', value: '48', delta: { kind: 'down', unit: 'pct', absText: '6', good: false }, sub: { kind: 'total', count: 642 } },
  { id: 'held', value: '92', delta: up('14'), sub: { kind: 'open', count: 14 } },
  { id: 'regs', value: '1,168', delta: up('9'), sub: { kind: 'perEvent', count: '12.7' } },
  { id: 'attend', value: '88%', delta: { kind: 'up', unit: 'pt', absText: '2.1', good: true }, sub: { kind: 'counted', count: 86 } },
  { id: 'noshow', value: '3%', delta: { kind: 'down', unit: 'pt', absText: '1.3', good: true }, sub: { kind: 'noshowN', count: 34 } },
];

const dayKey = (back: number): string => new Date(Date.UTC(2026, 11, 24) - back * 86_400_000).toISOString().slice(0, 10);
const WEEK_REGS = [11, 0, 0, 0, 0, 16, 0];
const JOINED = [10, 0, 0, 0, 0, 14, 0].map((users, i) => ({ d: dayKey(6 - i), users }));
const daily: TrendDaily[] = Array.from({ length: thin ? 7 : 90 }, (_, i) => {
  const wave = Math.round(Math.sin(i / 4) * 7);
  return thin
    ? { d: dayKey(6 - i), active7: null, active30: null, newUsers: [1, 0, 2, 1, 0, 1, 1][i], eventsHeld: WEEK_REGS[i] ? 1 : 0, registrations: WEEK_REGS[i], completed: JOINED[i]!.users, counted: WEEK_REGS[i], countedEvents: WEEK_REGS[i] ? 1 : 0 } as TrendDaily
    : { d: dayKey(89 - i), active7: 78 + wave + Math.round(i * 0.3), active30: 170 + wave, newUsers: (i * 7) % 4, eventsHeld: 2 + (i % 3), registrations: 39 + wave, completed: 34, counted: 39, countedEvents: 3 } as TrendDaily;
});

const INSIGHTS: OpsInsights = thin ? {
  newcomer: { matured: 12, first: 7, second: -1 },
  hosts: null,
  supply: { cells: 0, short: [], loose: [] },
  capacity: { capped: 2, full: 0, waited: 0, promoted: 0 },
  cancel: { buckets: [6, -1, -1, 0], refilledPct: null },
} : {
  newcomer: { matured: 51, first: 31, second: 13 },
  hosts: { matured: 24, again: 15 },
  // 候補 128 人次補上 82，剩 46 人次還在候補，下面三格加起來不超過它。
  supply: {
    cells: 11,
    short: [
      { sport: 'badminton', region: '北部', slot: 'wd.night', events: 18, waiting: 21 },
      { sport: 'football', region: '北部', slot: 'we.am', events: 12, waiting: 14 },
      { sport: 'volleyball', region: '中部', slot: 'wd.night', events: 7, waiting: 6 },
    ],
    loose: [
      { sport: 'dodgeball', region: '東部&外島', slot: 'we.pm', events: 5, fillPct: 24 },
      { sport: 'running', region: '南部', slot: 'wd.am', events: 6, fillPct: 31 },
      { sport: 'basketball', region: '', slot: 'we.night', events: 9, fillPct: 42 },
    ],
  },
  capacity: { capped: 80, full: 34, waited: 128, promoted: 82 },
  cancel: { buckets: [58, 31, 22, 9], refilledPct: 61 },
};

const load = (): Promise<string> => (scene === 'failed' ? Promise.reject(new Error('demo')) : scene === 'loading' ? new Promise(() => undefined) : Promise.resolve('ok'));
function useRange() {
  const state = useRangeState(load, 'd30');
  // 資料不足這張示範自訂 7 天已查到的樣子。
  const value = scene === 'thin' && state.value === 'd30' ? 'custom' : state.value;
  return <RangeBar value={value} status={state.status} lastDay={LAST} initial={RANGE} onPick={state.pick} onSubmit={(r) => void state.submit(r)} />;
}

function Ops(): preact.JSX.Element {
  const bar = useRange();
  const go = (): void => undefined;
  return (
    <>
      <div class="od-head"><span class="od-updated">{opsT('updatedAt', { when: opsT('today', { time: '03:04' }) })}</span></div>
      {bar}
      <div class="od-grid">
        <OpsKpiGrid cards={KPIS} t={opsT} activeLabel={thin ? boardT('joined') : undefined} />
        {!thin && <OpsAttention t={opsT} onOpen={go} rows={[
          { kind: 'low_fill', key: 'a', title: '週五夜間羽球 新手場', href: '#' },
          { kind: 'stuck', key: 'b', title: '河堤慢跑 8K', href: '#' },
        ]} />}
        <OpsTrendChart period={thin ? 'd7' : 'd30'} asOf={LAST} periodBlock={null} daily={daily} monthly={[]} noshowDaily={[]} noshowMonthly={[]} showNoShow t={opsT} joined={thin ? JOINED : undefined} />
        <InsightCards data={INSIGHTS} />
        <OpsRankCard kind="events" t={opsT} onOpen={go} rows={(thin ? [['週三羽球 中階場', 16, 24], ['週五足球 友誼賽', 11, 20]] : [['週三羽球 中階場', 24, 24], ['週六足球 五人制', 20, 20], ['河堤慢跑 10K', 27, 30]] as const).map(([title, occupied, max], i) => ({ docId: `e${i}`, title, occupied, max, href: '#' }) as never)} />
        <OpsRankCard kind="hosts" t={opsT} onOpen={go} rows={(thin ? [['阿哲', 1, 16], ['小安', 1, 11]] : [['阿哲', 14, 286], ['小安', 9, 171], ['大樹', 7, 96]] as const).map(([name, events, registrations], i) => ({ uid: `h${i}`, name, events, registrations, href: '#' }) as never)} />
        <OpsCostCard t={opsT} figures={costFigures({ month: '2026-12', currency: 'TWD', monthToDate: 6420, projected: 8150, prevMonthTotal: 7960, sourceDateKey: LAST } as never)!} />
        <section class="od-card"><button type="button" class="od-entry"><span class="od-entry-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg></span><span class="od-entry-text">{opsT('queryTitle')}</span><svg class="od-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M9 18l6-6-6-6" /></svg></button></section>
      </div>
    </>
  );
}

const NOTIFY: NotifyStats = thin
  ? { web: { android: 9, desktop: 6, ios_pwa: 5, other: 0 }, iosApp: null, delivery: { web: { sent: 14, accepted: 13 }, iosApp: { sent: 0, accepted: 0 } }, switches: { on: -1, off: 0 } }
  : { web: { android: 156, desktop: 71, ios_pwa: 64, other: 9 }, iosApp: 88, delivery: { web: { sent: 1260, accepted: 1204 }, iosApp: { sent: 312, accepted: 305 } }, switches: { on: 41, off: 9 } };
const TEXT: TextBlocked = thin
  ? { event: 0, team: 0, comment: -1, reply: 0, nickname: 0, message: 0 }
  : { event: 7, team: -1, comment: 18, reply: 6, nickname: 11, message: 24 };
const t = (scale: number) => ({ ac_register_for_event_ok: 2100 * scale, ac_register_for_event_err: 31 * scale, ac_cancel_registration_ok: 260 * scale, ac_cancel_registration_err: 4 * scale });
const reasons = Object.fromEntries(Object.keys(catalog.events).filter((k) => k.startsWith('rs_')).slice(0, thin ? 1 : 4).map((k, i) => [k, thin ? 6 : 42 - i * 9]));
const WINDOW: UsageWindow = { days: 30, asOf: LAST, curDays: 30, prevDays: 30, cur: { p: {}, all: {}, t: { ...(thin ? {} : t(1)), ...reasons } }, prev: { p: {}, all: {}, t: { ...t(0.9), ...reasons } }, series: [] };

function Usage(): preact.JSX.Element {
  const bar = useRange();
  return (
    <UsageDashboardView
      window={WINDOW} failed={false} onRetry={() => undefined} events={catalog.events as CatalogEvents}
      health={{ when: '今天 03:20', batches: 1284, stale: false }} period={28} onPeriod={() => undefined}
      initialTab={(q.get('tab') ?? 'notify') as UsageTab} notify={NOTIFY} textBlocked={TEXT} rangeBar={bar}
    />
  );
}

await setLocale('zh-TW');
const usage = q.get('page') === 'usage';
render(
  <div class="ui-app-shell">
    <main class="app-main" style="padding-top:12px;padding-bottom:24px">
      <div class="legacy-ui">
        <section class="page active ops-dash">
          <div class="page-header">
            <button type="button" class="back-btn" aria-label="返回">
              <svg class="back-btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
            </button>
            <h2>{usage ? '使用分析' : '數據儀表板'}</h2>
            <span style="margin-left:auto;padding:4px 8px;border-radius:4px;background:var(--warning);color:#111;font-size:13px;font-weight:600;white-space:nowrap">示意資料</span>
          </div>
          {usage ? <Usage /> : <Ops />}
        </section>
      </div>
    </main>
  </div>,
  document.getElementById('app')!,
);
(window as unknown as { __READY: boolean }).__READY = true;
