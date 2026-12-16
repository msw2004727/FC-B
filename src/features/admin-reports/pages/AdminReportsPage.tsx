import '@/styles/legacy/admin-users.css';
import type { JSX } from 'preact';

import { useGoBack } from '@/core/back-guard';
import { drawerSuperOrPermission } from '@/core/drawer-access';
import { getLastKnownAuthUid } from '@/data/auth';
import { isViewerPermissionsLoaded } from '@/features/admin-users/data/viewer-ready';
import { useViewer } from '@/features/profile/data/viewer';
import { EmptyState } from '@/ui/EmptyState';
import { PageSpinner } from '@/ui/PageSpinner';

/** 入口與頁面同一判斷（對齊 Functions listReports：super_admin 或持 admin.reports.entry）。 */
export const canEnterReports = drawerSuperOrPermission('admin.reports.entry');

/** 後台「檢舉處理」（路由 `/admin/reports`）。後台一般風格（.legacy-ui），只做繁中（R-UI-037）。 */
export default function AdminReportsPage(): JSX.Element {
  const viewer = useViewer();
  const goBack = useGoBack('/');
  const waiting = !viewer.uid ? getLastKnownAuthUid() !== null : !isViewerPermissionsLoaded(viewer);
  const canAccess = !waiting && !!viewer.uid && canEnterReports(viewer);

  return (
    <div class="legacy-ui">
      <section class="page active" id="page-admin-reports">
        <div class="page-header admin-user-page-header">
          <button type="button" class="back-btn" aria-label="返回" onClick={goBack}>
            <svg class="back-btn-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>
          <div class="page-search-title-wrap admin-user-page-heading">
            <h2 class="page-header-title">檢舉處理</h2>
          </div>
        </div>
        {waiting ? <PageSpinner /> : !canAccess ? <EmptyState title="權限不足" /> : null}
      </section>
    </div>
  );
}
