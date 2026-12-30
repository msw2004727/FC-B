// 使用分析（/admin/usage）：權限與頁首；期間、讀取與畫面在 UsageBoard。
import type { JSX } from 'preact';

import { useGoBack } from '@/core/back-guard';
import { formatTaipei, taipeiStartOfDay } from '@/core/taipei-time';
import catalog from '@/core/usage-catalog.json';
import { getLastKnownAuthUid } from '@/data/auth';
import { isViewerPermissionsLoaded } from '@/features/admin-users/data/viewer-ready';
import { useViewer } from '@/features/profile/data/viewer';
import { t as appT } from '@/i18n/i18n';
import { EmptyState } from '@/ui/EmptyState';
import { PageSpinner } from '@/ui/PageSpinner';

import { UsageBoard } from '../UsageBoard';
import type { UsageHealth } from '../UsageDashboardView';
import { loadUsageCustom, loadUsageHealth, loadUsageWindow, type UsageHealthDoc } from '../usage-data';
import { usageT, useUsageT } from '../usage-strings';
import type { CatalogEvents } from '../usage-view';

export const USAGE_ENTRY_PERMISSION = 'admin.usage.entry';
const DAY_MS = 86_400_000;

/** 最後成功彙總的不是昨天＝落後，更新時間改警示色。每天 03:20 才彙總，留到 04:00 再判斷。 */
export function healthView(doc: UsageHealthDoc | null, nowMs: number): UsageHealth | null {
  if (!doc?.ranAt) return null;
  const days = Math.round((taipeiStartOfDay(nowMs) - taipeiStartOfDay(doc.ranAt)) / DAY_MS);
  const time = formatTaipei(doc.ranAt, 'HH:mm');
  const when = days === 0 ? usageT('today', { time }) : days === 1 ? usageT('yesterday', { time }) : formatTaipei(doc.ranAt, 'YYYY/MM/DD HH:mm').slice(5);
  const due = formatTaipei(nowMs - 28 * 3_600_000, 'YYYY/MM/DD HH:mm').slice(0, 10).replace(/\//g, '-');
  return { when, batches: doc.batches, stale: doc.lastDate < due };
}

export default function UsagePage(): JSX.Element {
  const t = useUsageT();
  const goBack = useGoBack('/');
  const viewer = useViewer();
  const waiting = !viewer.uid ? getLastKnownAuthUid() !== null : !isViewerPermissionsLoaded(viewer);
  const allowed = !waiting && viewer.hasPermission(USAGE_ENTRY_PERMISSION);

  let body: JSX.Element;
  if (waiting) body = <PageSpinner />;
  else if (!allowed) body = <EmptyState title={t('noPermission')} />;
  else {
    body = (
      <UsageBoard
        loadHealth={loadUsageHealth}
        loadWindow={loadUsageWindow}
        loadCustom={loadUsageCustom}
        events={catalog.events as CatalogEvents}
        healthView={(doc) => healthView(doc, Date.now())}
      />
    );
  }
  return (
    <div class="legacy-ui">
      <section class="page active ops-dash" id="page-admin-usage">
        <div class="page-header">
          <button type="button" class="back-btn" aria-label={t('back_btn')} onClick={goBack}>
            <svg class="back-btn-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>
          <h2>{appT('usage-dashboard.title')}</h2>
        </div>
        {body}
      </section>
    </div>
  );
}
