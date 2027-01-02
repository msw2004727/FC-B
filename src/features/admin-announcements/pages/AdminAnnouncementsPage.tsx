import './admin-announcements.css';
import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { useGoBack } from '@/core/back-guard';
import { getLastKnownAuthUid } from '@/data/auth';
import { isViewerPermissionsLoaded } from '@/features/admin-users/data/viewer-ready';
import { useViewer, type ViewerView } from '@/features/profile/data/viewer';
import { siteDisplayPatch, writeSiteDisplayCache, type SiteDisplay, type SiteDisplayField } from '@/data/site-display';
import { applySeasonal } from '@/features/seasonal/seasonal-gate';
import { useT } from '@/i18n/i18n';
import { EmptyState } from '@/ui/EmptyState';
import { PageSpinner } from '@/ui/PageSpinner';
import { toast } from '@/ui/Toast';

import { canEditSiteDisplay, canEnterSiteDisplay, loadSiteDisplay, saveSiteDisplayField } from '../data/site-display-admin';

type LoadState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; value: SiteDisplay };

/** 開關名稱字典 key 與 checkbox id（截圖台與測試用 id 找開關）。 */
const FIELD_KEY: Record<SiteDisplayField, string> = { xmas: 'xmas', snow: 'snow', newYear: 'newYear', fireworks: 'fireworks', contactFab: 'contactFab', pwaFab: 'pwaFab', dailyAppPrompt: 'dailyAppPrompt' };
const FIELD_ID: Record<SiteDisplayField, string> = { xmas: 'ann-xmas-toggle', snow: 'ann-snow-toggle', newYear: 'ann-newyear-toggle', fireworks: 'ann-fireworks-toggle', contactFab: 'ann-contactfab-toggle', pwaFab: 'ann-pwafab-toggle', dailyAppPrompt: 'ann-daily-app-prompt-toggle' };

/** 主題與效果是兩種獨立設定，可交叉使用（站長 2026-12-28）。 */
const GROUPS: readonly { key: string; fields: readonly SiteDisplayField[] }[] = [
  { key: 'groupTheme', fields: ['xmas', 'newYear'] },
  { key: 'groupEffect', fields: ['snow', 'fireworks'] },
  { key: 'groupHome', fields: ['contactFab', 'pwaFab', 'dailyAppPrompt'] },
];

/** 載入完成前不顯示開關；讀取失敗只給「重新載入」，避免把未知狀態當成預設值。切換即儲存，失敗只退回那一個開關。 */
function SiteDisplayPanel({ viewer }: { viewer: ViewerView }): JSX.Element {
  const t = useT();
  const [load, setLoad] = useState<LoadState>({ status: 'loading' });
  const [loadSeq, setLoadSeq] = useState(0);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const mountedRef = useRef(true);
  const canEdit = canEditSiteDisplay(viewer);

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
        const value = await loadSiteDisplay();
        if (!alive) return;
        setLoad({ status: 'ready', value });
        // 本分頁快取可能是舊值（其他管理員改過）：以剛讀到的為準，畫面跟著變（Opus 交叉審 12-09 P3-3）
        writeSiteDisplayCache(value);
        applySeasonal(value).catch(() => {});
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('[SiteDisplay] load failed:', err);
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

  const value = load.value;

  async function handleToggle(field: SiteDisplayField, next: boolean): Promise<void> {
    savingRef.current = true;
    setSaving(true);
    const prev = value;
    const updated = { ...prev, ...siteDisplayPatch(field, next) };
    setLoad({ status: 'ready', value: updated });
    const name = t(`admin-announcements.${FIELD_KEY[field]}`);
    try {
      await saveSiteDisplayField(field, next, viewer);
      writeSiteDisplayCache(updated);
      if (mountedRef.current) {
        toast.show({ message: t(next ? 'admin-announcements.turnedOn' : 'admin-announcements.turnedOff', { name }), tone: 'success' });
      }
      // 節慶風格：站長自己的畫面立刻跟著換；裝飾下載失敗不影響已儲存的設定。光球在首頁，回首頁時讀本分頁快取。
      if (field !== 'contactFab' && field !== 'pwaFab' && field !== 'dailyAppPrompt') await applySeasonal(updated).catch(() => {});
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[SiteDisplay] save failed:', err);
      if (mountedRef.current) {
        setLoad({ status: 'ready', value: prev });
        toast.show({ message: t('admin-announcements.saveFailed'), tone: 'error' });
      }
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  }

  return (
    <>
      {GROUPS.map((group) => (
        <div class="ann-card" role="group" aria-labelledby={`ann-${group.key}`} key={group.key}>
          <h3 class="ann-group" id={`ann-${group.key}`}>{t(`admin-announcements.${group.key}`)}</h3>
          {group.fields.map((field) => {
            const label = t(`admin-announcements.${FIELD_KEY[field]}`);
            const checked = value[field];
            return (
              <div class="ann-row" key={field}>
                <span class="ann-label">{label}</span>
                <label class="toggle-switch">
                  <input
                    type="checkbox"
                    id={FIELD_ID[field]}
                    aria-label={label}
                    checked={checked}
                    disabled={!canEdit || saving}
                    onChange={(e) => {
                      const input = e.currentTarget;
                      // 受控 checkbox 被擋下時 Preact 不會把 DOM 勾選改回來，要手動設回（T-013）。
                      if (!canEdit || savingRef.current) {
                        input.checked = checked;
                        return;
                      }
                      void handleToggle(field, input.checked);
                    }}
                  />
                  <span class="toggle-slider"></span>
                </label>
              </div>
            );
          })}
        </div>
      ))}
    </>
  );
}

/** 後台「站台顯示設定」（原「系統公告管理」，站長 12-09 改名；路由 `/admin/announcements` 與權限碼 `admin.announcements.entry` 沿用）。入口與頁面同一判斷（照 A DRAWER_MENUS）。 */
export default function AdminAnnouncementsPage(): JSX.Element {
  const t = useT();
  const viewer = useViewer();
  const goBack = useGoBack('/');
  const waiting = !viewer.uid ? getLastKnownAuthUid() !== null : !isViewerPermissionsLoaded(viewer);
  const canEnter = !waiting && canEnterSiteDisplay(viewer);

  let body: JSX.Element;
  if (waiting) body = <PageSpinner />;
  else if (!canEnter) body = <EmptyState title={t('admin-announcements.noPermission')} />;
  else body = <SiteDisplayPanel viewer={viewer} />;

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
