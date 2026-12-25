// 後台兩頁拆分截圖台：正式元件＋示意資料（假名）。不登入、不連 Firestore，不參與正式 build。
// ?page=ops|usage、?scene=ok|failed|loading（自訂查詢的結果）、?tab=使用分析的頁籤、?lang=、?theme=light|dark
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
import type { DateRange, FixedRange } from '@/features/ops-dashboard/board/board-types';
import { useRangeState } from '@/features/ops-dashboard/board/range';
import { OpsDashboardView, parseOpsCustom, type OpsCustom } from '@/features/ops-dashboard/components/OpsDashboardView';
import { parseOpsSummaryLatest, parseOpsSummaryNoShow, type DashboardLoad } from '@/features/ops-dashboard/data/ops-data';
import { opsT } from '@/features/ops-dashboard/ops-strings';
import { UsageBoard } from '@/features/usage-dashboard/UsageBoard';
import type { UsageTab } from '@/features/usage-dashboard/UsageDashboardView';
import { usageT } from '@/features/usage-dashboard/usage-strings';
import { setLocale } from '@/i18n/i18n';
import type { Locale } from '@/i18n/locales';

import { back, LAST, latestDoc, noshowDoc, NOW, period } from './dash-split-data';
import { build, events, FIRST_DAY, usageHealth } from './dash-split-usage';

const q = new URLSearchParams(location.search);
const scene = q.get('scene') ?? 'ok';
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

const DAYS = { d7: 7, d30: 30, d60: 60, d90: 90 } as const;
const loadWindow = (key: FixedRange) => Promise.resolve(build(key === 'all' ? { start: FIRST_DAY, end: LAST } : back(DAYS[key]), key === 'd30'));
const loadCustom = (requested: DateRange) => answer({ requested, clamped: false, window: build(requested) });
const loadHealth = () => Promise.resolve(usageHealth);
const healthLine = () => ({ when: usageT('today', { time: '03:20' }), batches: 1284, stale: false });

const Usage = (): preact.JSX.Element => (
  <UsageBoard loadHealth={loadHealth} loadWindow={loadWindow} loadCustom={loadCustom} events={events} healthView={healthLine} initialTab={(q.get('tab') ?? 'home') as UsageTab} />
);

await setLocale((q.get('lang') ?? 'zh-TW') as Locale);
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
