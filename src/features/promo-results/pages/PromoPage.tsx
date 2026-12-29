// 廣告成效（/admin/ads）：權限與頁首；期間、讀取與畫面在 PromoBoard。
// 檔名與樣式刻意不用 ads，避免被廣告阻擋工具擋掉。路由登記在 usage-dashboard/index.ts。
import type { JSX } from 'preact';

import { useGoBack } from '@/core/back-guard';
import { getLastKnownAuthUid } from '@/data/auth';
import { isViewerPermissionsLoaded } from '@/features/admin-users/data/viewer-ready';
import { useViewer } from '@/features/profile/data/viewer';
import { t as appT } from '@/i18n/i18n';
import { EmptyState } from '@/ui/EmptyState';
import { PageSpinner } from '@/ui/PageSpinner';

import { useUsageT } from '../../usage-dashboard/usage-strings';
import { PromoBoard } from '../PromoBoard';
import { loadPromoFixed, loadPromoRange } from '../promo-data';
import { PROMO_NAMES } from '../promo-names';

export const PROMO_ENTRY_PERMISSION = 'admin.ads.entry';

export default function PromoPage(): JSX.Element {
  const t = useUsageT();
  const goBack = useGoBack('/');
  const viewer = useViewer();
  const waiting = !viewer.uid ? getLastKnownAuthUid() !== null : !isViewerPermissionsLoaded(viewer);
  const allowed = !waiting && viewer.hasPermission(PROMO_ENTRY_PERMISSION);

  let body: JSX.Element;
  if (waiting) body = <PageSpinner />;
  else if (!allowed) body = <EmptyState title={t('noPermission')} />;
  else body = <PromoBoard loadFixed={loadPromoFixed} loadCustom={loadPromoRange} names={PROMO_NAMES} />;
  return (
    <div class="legacy-ui">
      <section class="page active ops-dash" id="page-admin-ads">
        <div class="page-header">
          <button type="button" class="back-btn" aria-label={t('back_btn')} onClick={goBack}>
            <svg class="back-btn-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>
          <h2>{appT('usage-dashboard.adsTitle')}</h2>
        </div>
        {body}
      </section>
    </div>
  );
}
