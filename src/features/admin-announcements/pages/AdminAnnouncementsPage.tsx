import './admin-announcements.css';
import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { useGoBack } from '@/core/back-guard';
import { getLastKnownAuthUid } from '@/data/auth';
import { isViewerPermissionsLoaded } from '@/features/admin-users/data/viewer-ready';
import { useViewer, type ViewerView } from '@/features/profile/data/viewer';
import { applyXmas, writeSeasonalCache } from '@/features/seasonal/seasonal-gate';
import { useT } from '@/i18n/i18n';
import { EmptyState } from '@/ui/EmptyState';
import { PageSpinner } from '@/ui/PageSpinner';
import { toast } from '@/ui/Toast';

import { canEnterAnnouncements, canToggleXmas, loadXmasEnabled, saveXmasEnabled } from '../data/seasonal-toggle';

type LoadState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; enabled: boolean };

/** 載入完成前不顯示開關；讀取失敗只給「重新載入」，避免把未知狀態當成關。切換即儲存，失敗退回原值。 */
function SeasonalPanel({ viewer }: { viewer: ViewerView }): JSX.Element {
  const t = useT();
  const [load, setLoad] = useState<LoadState>({ status: 'loading' });
  const [loadSeq, setLoadSeq] = useState(0);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const mountedRef = useRef(true);
  const canToggle = canToggleXmas(viewer);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    setLoad({ status: 'loading' });
    void (async () => {
      try {
        const enabled = await loadXmasEnabled();
        if (!alive) return;
        setLoad({ status: 'ready', enabled });
        // 本分頁快取可能是舊值（其他管理員改過）：以剛讀到的為準，畫面跟著變（Opus 交叉審 12-09 P3-3）
        writeSeasonalCache(enabled);
        applyXmas(enabled).catch(() => {});
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('[Announcements] load failed:', err);
        if (alive) setLoad({ status: 'error' });
      }
    })();
    return () => {
      alive = false;
    };
  }, [loadSeq]);

  if (load.status === 'loading') return <PageSpinner />;
  if (load.status === 'error') {
    return (
      <div class="ann-state" role="alert">
        <div>{t('admin-announcements.loadError')}</div>
        <button type="button" class="outline-btn" style="margin-top:.65rem" onClick={() => setLoadSeq((n) => n + 1)}>
          {t('admin-announcements.retry')}
        </button>
      </div>
    );
  }

  const enabled = load.enabled;

  async function handleToggle(next: boolean): Promise<void> {
    savingRef.current = true;
    setSaving(true);
    setLoad({ status: 'ready', enabled: next });
    try {
      await saveXmasEnabled(next, viewer);
      writeSeasonalCache(next);
      if (mountedRef.current) {
        toast.show({ message: t(next ? 'admin-announcements.xmasOn' : 'admin-announcements.xmasOff'), tone: 'success' });
      }
      // 站長自己的畫面立刻跟著換；裝飾下載失敗不影響已儲存的設定。
      await applyXmas(next).catch(() => {});
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[Announcements] save failed:', err);
      if (mountedRef.current) {
        setLoad({ status: 'ready', enabled: !next });
        toast.show({ message: t('admin-announcements.saveFailed'), tone: 'error' });
      }
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  }

  const label = t('admin-announcements.xmas');
  return (
    <div class="ann-card">
      <div class="ann-row">
        <span class="ann-label">{label}</span>
        <label class="toggle-switch">
          <input
            type="checkbox"
            id="ann-xmas-toggle"
            aria-label={label}
            checked={enabled}
            disabled={!canToggle || saving}
            onChange={(e) => {
              const input = e.currentTarget;
              // 受控 checkbox 被擋下時 Preact 不會把 DOM 勾選改回來，要手動設回（T-013）。
              if (!canToggle || savingRef.current) {
                input.checked = enabled;
                return;
              }
              void handleToggle(input.checked);
            }}
          />
          <span class="toggle-slider"></span>
        </label>
      </div>
    </div>
  );
}

/** 後台「系統公告管理」（路由 `/admin/announcements`）。入口與頁面同一判斷：`admin.announcements.entry`（照 A DRAWER_MENUS）。 */
export default function AdminAnnouncementsPage(): JSX.Element {
  const t = useT();
  const viewer = useViewer();
  const goBack = useGoBack('/');
  const waiting = !viewer.uid ? getLastKnownAuthUid() !== null : !isViewerPermissionsLoaded(viewer);
  const canEnter = !waiting && canEnterAnnouncements(viewer);

  let body: JSX.Element;
  if (waiting) body = <PageSpinner />;
  else if (!canEnter) body = <EmptyState title={t('admin-announcements.noPermission')} />;
  else body = <SeasonalPanel viewer={viewer} />;

  return (
    <div class="legacy-ui">
      <section class="page active" id="page-admin-announcements">
        <div class="page-header">
          <button type="button" class="back-btn" aria-label={t('admin-announcements.back')} onClick={goBack}>
            <svg class="back-btn-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>
          <h2>{t('admin-announcements.title')}</h2>
        </div>
        {body}
      </section>
    </div>
  );
}
