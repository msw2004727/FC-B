import type { JSX } from 'preact';

import { boardT } from '../board/board-strings';
import type { DateRange, RangeKey } from '../board/board-types';
import { InsightCards } from '../board/InsightCards';
import { Notes } from '../board/Notes';
import { lastDays, type RangeState } from '../board/range';
import { RangeBar } from '../board/RangeBar';
import { noShowPeriod, OPS_PERIODS, periodBlock, type DashboardLoad, type NoShowPeriod, type PeriodBlock } from '../data/ops-data';
import type { RangeResponse } from '../data/dashboard-range';
import { buildAttention, buildKpis, costFigures } from '../data/ops-metrics';
import { rankEvents, rankHosts } from '../data/ops-rank';
import type { OpsT } from '../ops-strings';
import { OpsAttention } from './OpsAttention';
import { OpsCostCard } from './OpsCostCard';
import { OpsKpiGrid } from './OpsKpiGrid';
import { OpsRankCard } from './OpsRankCard';
import { ReadFailed, StatusNote } from './OpsShell';
import { OpsTrendChart } from './OpsTrendChart';

const SEARCH_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.5-3.5" />
  </svg>
);

const CHEVRON = (
  <svg class="od-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M9 18l6-6-6-6" />
  </svg>
);

export interface OpsCustom {
  requested: DateRange;
  clamped: boolean;
  block: PeriodBlock;
  /** 後端沒給（沒有權限）就是 null。 */
  noshow: NoShowPeriod | null;
}

export function parseOpsCustom(res: RangeResponse<'ops'>, requested: DateRange): OpsCustom {
  return { requested, clamped: res.clamped === true, block: periodBlock(res.block), noshow: res.noshow ? noShowPeriod(res.noshow) : null };
}

/** 新增的期間要等後端寫過一次才有；原本就有的三個一直都在。 */
const NEEDS_DATA: readonly RangeKey[] = ['d60', 'all'];

export interface OpsDashboardViewProps {
  load: DashboardLoad;
  range: RangeState<OpsCustom>;
  canViewNoShow: boolean;
  /** 頁首「資料更新於」整句；沒有時間就不顯示。 */
  updated: { text: string; stale: boolean } | null;
  nowMs: number;
  t: OpsT;
  onRetry: () => void;
  onOpen: (href: string) => void;
}

/** 營運儀表板的畫面（資料由外面給）。固定期間都在同一份彙總裡，切換不再讀；自訂才另外問後端。 */
export function OpsDashboardView({ load, range, canViewNoShow, updated, nowMs, t, onRetry, onOpen }: OpsDashboardViewProps): JSX.Element {
  const { summary, openEvents, noshow, lowFillEvents } = load;
  const failed = summary.kind === 'error'
    || openEvents.kind === 'error'
    || noshow.kind === 'error'
    || lowFillEvents.kind === 'error';
  const latest = load.latest.kind === 'ok' ? load.latest.value : null;
  const noshowDoc = noshow.kind === 'ok' ? noshow.value : null;
  const available = OPS_PERIODS.filter((key) => !NEEDS_DATA.includes(key) || latest?.periods[key] !== undefined);
  const custom = range.value === 'custom' ? range.custom : null;
  const period = range.value;
  const ranged = period === 'all' || period === 'custom';
  const block = period === 'custom' ? (custom?.block ?? null) : (latest?.periods[period] ?? null);
  const noshowBlock = period === 'custom' ? (custom?.noshow ?? null) : (noshowDoc?.periods[period] ?? null);
  // 自訂的放鴿子由後端決定給不給；給了也要這個人現在看得到才畫。
  const showNoShow = canViewNoShow && (period === 'custom' ? noshowBlock !== null : noshowDoc !== null);
  const hasAnyPeriod = latest !== null && OPS_PERIODS.some((key) => latest.periods[key] !== undefined);
  const cards = latest && (block !== null || hasAnyPeriod)
    ? buildKpis({
      period: block,
      totalUsers: latest.users.totalUsers,
      openEvents: openEvents.kind === 'ok' ? openEvents.value : null,
      noshow: noshowBlock,
      showNoShow,
    })
    : null;
  const rows = latest
    ? buildAttention({
      nowMs,
      candidates: latest.upcomingLowFill,
      events: lowFillEvents.kind === 'ok' ? lowFillEvents.value : [],
      overflow: latest.upcomingLowFillOverflow,
      attention: latest.attention,
      cost: latest.cost,
      lineQuota: latest.lineQuota,
      mismatchDays: latest.integrity.lastMismatchDays,
      hosts: noshowDoc ? noshowDoc.attention : [],
      showHosts: noshowDoc !== null,
    })
    : [];
  const eventRanks = block ? rankEvents(block.topEvents) : [];
  const hostRanks = block ? rankHosts(block.topHosts) : [];
  const costView = latest ? costFigures(latest.cost) : null;
  const slash = (ymd: string): string => ymd.replace(/-/g, '/');
  const note = !block?.start ? '' : period === 'all' ? boardT('since', { date: slash(block.start) })
    : custom?.clamped ? boardT('fromDay', { date: slash(block.start) }) : '';
  const lastDay = latest?.asOf || lastDays(nowMs, 1).end;

  return (
    <>
      {summary.kind === 'ok' && (
        <>
          {updated && <div class="od-head"><span class={updated.stale ? 'od-updated stale' : 'od-updated'}>{updated.text}</span></div>}
          <RangeBar
            value={range.value}
            status={range.status}
            failure={range.failure}
            available={available}
            lastDay={lastDay}
            initial={custom?.requested ?? lastDays(lastDay, 7)}
            note={note}
            onPick={range.pick}
            onSubmit={(next) => void range.submit(next)}
          />
        </>
      )}
      {failed && <ReadFailed onRetry={onRetry} />}
      {/* 顧問 §3.83②：opsSummary 還沒產生（每日 03:00 首跑前）時要有說明，不是空白頁。 */}
      {!failed && load.latest.kind === 'absent' && <StatusNote text={t('summaryAbsent')} />}
      <div class="od-grid">
        {cards && <OpsKpiGrid cards={cards} t={t} activeLabel={ranged ? boardT('joined') : undefined} />}
        <OpsAttention rows={rows} t={t} onOpen={onOpen} />
        {latest && (
          <OpsTrendChart
            period={period}
            asOf={latest.asOf}
            periodBlock={block}
            daily={latest.trend.daily}
            noshowDaily={noshowDoc ? noshowDoc.trend.daily : []}
            showNoShow={showNoShow}
            t={t}
            range={ranged ? block?.trend : undefined}
            rangeNoShow={ranged ? noshowBlock?.trend : undefined}
          />
        )}
        {block?.insights && <InsightCards data={block.insights} />}
        {eventRanks.length > 0 && <OpsRankCard kind="events" rows={eventRanks} t={t} onOpen={onOpen} />}
        {hostRanks.length > 0 && <OpsRankCard kind="hosts" rows={hostRanks} t={t} onOpen={onOpen} />}
        {costView && <OpsCostCard figures={costView} t={t} />}
        {!cards && openEvents.kind === 'ok' && (
          <section class="od-a-kpi">
            <div class="od-summary">
              <div class="od-kpi" data-kpi="open-events">
                <div class="od-kpi-label">{t('openEvents')}</div>
                <div class="od-kpi-row">
                  <span class="od-num">
                    {openEvents.value.toLocaleString('en-US')}
                    <small>{t('unitEvents')}</small>
                  </span>
                </div>
              </div>
            </div>
          </section>
        )}
        <section class="od-a-query od-card">
          <button type="button" class="od-entry" onClick={() => onOpen('/admin/ops/participants')}>
            <span class="od-entry-icon">{SEARCH_ICON}</span>
            <span class="od-entry-text">{t('queryTitle')}</span>
            {CHEVRON}
          </button>
        </section>
      </div>
      {block?.insights && <Notes title={boardT('how')}><li>{boardT('note.ops.1')}</li><li>{boardT('note.ops.2')}</li></Notes>}
    </>
  );
}
