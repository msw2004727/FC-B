import type { JSX } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';

import { formatTaipei, taipeiStartOfDay } from '@/core/taipei-time';
import { NO_SHOW_FEATURE_ENABLED } from '@/features/events/data/noshow-roster';
import { useViewer } from '@/features/profile/data/viewer';
import { t as appT } from '@/i18n/i18n';
import { PageSpinner } from '@/ui/PageSpinner';

import type { DateRange } from '../board/board-types';
import { useRangeState } from '../board/range';
import { OpsDashboardView, parseOpsCustom, type OpsCustom } from '../components/OpsDashboardView';
import { OpsShell, useOpsGate } from '../components/OpsShell';
import { fetchDashboardRange } from '../data/dashboard-range';
import { loadDashboard, type DashboardLoad } from '../data/ops-data';
import { useOpsT, type OpsT } from '../ops-strings';

const loadCustom = async (range: DateRange): Promise<OpsCustom> => parseOpsCustom(await fetchDashboardRange('ops', range), range);

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** 字典 §2.2 A6：彙總早於現在 26 小時＝過期，頁首時間改警示色，不另加列。 */
export const SUMMARY_STALE_MS = 26 * HOUR_MS;

/** 頁首「資料更新於 今天 03:00」：台北日界判斷今天／昨天，其他日期顯示 MM/DD HH:mm。 */
export function formatUpdatedAt(ms: number, nowMs: number, t: OpsT): string {
  const days = Math.round((taipeiStartOfDay(nowMs) - taipeiStartOfDay(ms)) / DAY_MS);
  const time = formatTaipei(ms, 'HH:mm');
  if (days === 0) return t('today', { time });
  if (days === 1) return t('yesterday', { time });
  return formatTaipei(ms, 'YYYY/MM/DD HH:mm').slice(5);
}

/**
 * 營運儀表板（路由 `/admin/ops`）。
 * C3a：六個關鍵數字、需要注意、彙總過期（頁首警示色）。
 * C3b：趨勢圖只用這次已讀的資料，切固定期間、切指標不再讀；自訂期間才問後端一次。
 * C3c：排行跟同一個期間鈕（`topEvents`／`topHosts`）；費用卡讀 `cost`。兩者缺資料就整塊不顯示，不當成錯誤。
 * 推播裝置在使用分析的「通知」分頁。
 * 沒有放鴿子權限不讀 `opsSummary/noshow`，版面 5 格、趨勢鈕也少一顆。
 * `opsSummary` 不存在或 `trend` 為空時，相關區塊不顯示；讀取失敗（含權限錯誤）顯示「讀取失敗」。
 */
export default function OpsDashboardPage(): JSX.Element {
  const t = useOpsT();
  const gate = useOpsGate();
  const viewer = useViewer();
  const { route } = useLocation();
  const canViewNoShow = viewer.hasPermission('activity.view_noshow') && NO_SHOW_FEATURE_ENABLED;
  const [load, setLoad] = useState<DashboardLoad | null>(null);
  const range = useRangeState(loadCustom, 'd30');
  const seqRef = useRef(0);

  const reload = useCallback(async (): Promise<void> => {
    const seq = ++seqRef.current;
    setLoad(null);
    const result = await loadDashboard({ canViewNoShow });
    if (seq === seqRef.current) setLoad(result);
  }, [canViewNoShow]);

  useEffect(() => {
    if (gate === 'allowed') void reload();
    return () => {
      seqRef.current += 1;
    };
  }, [gate, reload]);

  const nowMs = Date.now();
  const generatedAtMs = load?.summary.kind === 'ok' ? load.summary.value.generatedAtMs : null;
  const content = load ? (
    <OpsDashboardView
      load={load}
      range={range}
      canViewNoShow={canViewNoShow}
      updated={generatedAtMs === null ? null : {
        text: t('updatedAt', { when: formatUpdatedAt(generatedAtMs, nowMs, t) }),
        stale: nowMs - generatedAtMs > SUMMARY_STALE_MS,
      }}
      nowMs={nowMs}
      t={t}
      onRetry={() => void reload()}
      onOpen={(href) => route(href)}
    />
  ) : <PageSpinner />;

  return (
    <OpsShell id="page-admin-dashboard" title={appT('ops-dashboard.title')} backTo="/" gate={gate}>
      {content}
    </OpsShell>
  );
}
