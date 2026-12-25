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
import type { DateRange } from '@/features/ops-dashboard/board/board-types';
import { RangeBar } from '@/features/ops-dashboard/board/RangeBar';
import { useRangeState } from '@/features/ops-dashboard/board/range';
import { OpsDashboardView, parseOpsCustom, type OpsCustom } from '@/features/ops-dashboard/components/OpsDashboardView';
import { parseOpsSummaryLatest, parseOpsSummaryNoShow, type DashboardLoad } from '@/features/ops-dashboard/data/ops-data';
import { opsT } from '@/features/ops-dashboard/ops-strings';
import type { NotifyStats, TextBlocked } from '@/features/usage-dashboard/NotifyCards';
import { UsageDashboardView, type UsageTab } from '@/features/usage-dashboard/UsageDashboardView';
import type { CatalogEvents, UsageWindow } from '@/features/usage-dashboard/usage-view';
import { setLocale } from '@/i18n/i18n';

import { latestDoc, noshowDoc, NOW, period } from './dash-split-data';

const q = new URLSearchParams(location.search);
const scene = q.get('scene') ?? 'ok';
const thin = scene === 'thin';
const LAST = '2026-12-24';
const RANGE = { start: '2026-12-18', end: LAST };
document.documentElement.setAttribute('data-theme', q.get('theme') === 'dark' ? 'dark' : 'light');

const answer = <T,>(value: T): Promise<T> => (scene === 'failed' ? Promise.reject(new Error('demo')) : scene === 'loading' ? new Promise(() => undefined) : Promise.resolve(value));
const go = (): void => undefined;

const LOAD: DashboardLoad = {
  summary: { kind: 'ok', value: { asOf: LAST, generatedAtMs: NOW } },
  latest: { kind: 'ok', value: parseOpsSummaryLatest(latestDoc) },
  noshow: { kind: 'ok', value: parseOpsSummaryNoShow(noshowDoc) },
  openEvents: { kind: 'ok', value: 14 },
  lowFillEvents: { kind: 'ok', value: [] },
};
const loadOps = (range: DateRange): Promise<OpsCustom> => answer(parseOpsCustom({ v: 1, page: 'ops', clamped: false, ...period(range, 'ranged') } as never, range));

function Ops(): preact.JSX.Element {
  const range = useRangeState(loadOps, 'd30');
  return <OpsDashboardView load={LOAD} range={range} canViewNoShow updated={{ text: opsT('updatedAt', { when: opsT('today', { time: '03:04' }) }), stale: false }} nowMs={NOW} t={opsT} onRetry={go} onOpen={go} />;
}

const loadUsage = (): Promise<string> => answer('ok');
function useRange() {
  const state = useRangeState(loadUsage, 'd30');
  return <RangeBar value={state.value} status={state.status} lastDay={LAST} initial={RANGE} onPick={state.pick} onSubmit={(r) => void state.submit(r)} />;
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
