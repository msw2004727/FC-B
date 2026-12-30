import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { lt } from '@/i18n/i18n';
import { useEventFormT } from '../event-form/form-i18n';
import { getLastKnownAuthUid } from '@/data/auth';
import { readAuthHint } from '@/data/auth-hint';
import { toast } from '@/ui/Toast';
import type { ViewerView } from '@/features/profile/data/viewer';
import { readEventsSnapshot } from '../../data/events-snapshot-cache';
import {
  readEarlyEventPromise,
  readSettledEarlyEvent,
  rememberEarlyEventResult,
  selectEarlyEventShellText,
  type EarlyEventShellText,
} from '../../data/early-event-shell';
import { isEventVisibleToUser } from '../../data/visibility';
import { safeImageUrl } from '../../data/detail-model';
import type { ShareBuilderContext, ShareEvent } from '../../data/event-share-builders';
import { shareEvent } from '../../data/event-share';
import { addEventToCalendar } from '../../data/event-calendar';
import { effectiveEventStatus } from '../../data/my-activities-model';
import { getViewerEventRegState } from '../../data/viewer-reg-state';
import type { EventDoc, RegistrationDoc } from '../../data/types';
import { isIosApp } from '@/core/android-app';

interface ShellProps {
  publicId: string;
  viewer: ViewerView;
  goBack: () => void;
  loading?: boolean;
  children?: ComponentChildren;
}

/** 提早 REST 只填這次渲染的四個字串。Promise 留在 window 上，不刪、不寫進 snapshot。 */
function useEarlyEventShell(publicId: string, viewer: ViewerView): EarlyEventShellText | null {
  const [raw, setRaw] = useState<unknown>(() => {
    const early = readEarlyEventPromise();
    return early ? readSettledEarlyEvent(early)?.value ?? null : null;
  });
  const [ready, setReady] = useState(() => {
    const early = readEarlyEventPromise();
    return early === null || readSettledEarlyEvent(early) !== null;
  });
  useEffect(() => {
    const early = readEarlyEventPromise();
    if (!early) return;
    let alive = true;
    early.then(
      (value) => {
        rememberEarlyEventResult(early, value);
        if (!alive) return;
        setRaw(value);
        setReady(true);
      },
      () => {
        rememberEarlyEventResult(early, null);
        if (!alive) return;
        setRaw(null);
        setReady(true);
      },
    );
    return () => {
      alive = false;
    };
  }, [publicId]);
  if (!ready) return null;
  return selectEarlyEventShellText(raw, publicId, viewer, readAuthHint());
}

// 照 A _renderFastEventDetailShell／_renderEventDetailBelowFoldLoadingHtml。
export function EventDetailLoadingShell({
  publicId,
  viewer,
  goBack,
  loading = true,
  children,
}: ShellProps): JSX.Element {
  const ft = useEventFormT();
  const early = useEarlyEventShell(publicId, viewer);
  const uid = viewer.uid || null;
  const candidate = getLastKnownAuthUid() === uid
    ? readEventsSnapshot(uid)?.find((event) => event.id === publicId)
    : undefined;
  // 快取也先過可見性；無報名證據時不預覽受限活動。REST 不併進這份活動物件。
  const event = candidate && isEventVisibleToUser(candidate, viewer, [])
    ? candidate
    : undefined;
  const title = event?.title || early?.title;
  const image = safeImageUrl(event?.imageVariants?.cover || event?.image) || safeImageUrl(early?.image);
  const location = event?.location || early?.location;
  const date = event?.date || early?.date;

  return (
    <div class="legacy-ui">
      <section
        class="page active"
        id="page-activity-detail"
        aria-busy={loading ? 'true' : undefined}
      >
        <div class="page-header">
          <button
            type="button"
            class="back-btn"
            aria-label={lt('返回', '返回')}
            data-i18n-aria-label="返回"
            onClick={goBack}
          >
            <svg class="back-btn-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path
                d="M15 6l-6 6 6 6"
                fill="none"
                stroke="currentColor"
                stroke-width="2.4"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
          <h2 id="detail-title">{title || ft('detail.shell.title')}</h2>
        </div>
        <div
          class="td-img-placeholder"
          id="detail-img-placeholder"
          data-i18n="活動圖片 800 × 300"
          style={image ? 'border:none' : undefined}
        >
          {/* 照 A navigation.js#_renderShellImage：有圖滿版 img，沒圖顯示標題文字（無快取時「活動封面」）。 */}
          {image ? (
            <img
              src={image}
              alt={title || ft('detail.shell.cover')}
              style="width:100%;height:100%;object-fit:cover;display:block;border-radius:var(--radius)"
            />
          ) : (title || ft('detail.shell.cover'))}
        </div>
        <div class="detail-body" id="detail-body">
          {location && (
            <div class="detail-row detail-row-wide">
              <span class="detail-label">{ft('detail.shell.location')}</span>
              {location}
            </div>
          )}
          {date && (
            <div class="detail-row detail-row-wide">
              <span class="detail-label">{ft('detail.shell.time')}</span>
              {date}
            </div>
          )}
          {loading && (
            <div
              class="event-detail-belowfold-loading activity-list-loading"
              data-detail-info-loading="true"
              aria-live="polite"
              aria-busy="true"
            >
              <div class="activity-list-loading-bar"><span /></div>
              <div class="reg-loading">{ft('detail.shell.loadingInfo')}</div>
              <div class="reg-loading-skeleton" aria-hidden="true">
                <div class="reg-loading-skeleton-row" />
                <div class="reg-loading-skeleton-row" />
                <div class="reg-loading-skeleton-row" />
              </div>
            </div>
          )}
          {children}
        </div>
      </section>
    </div>
  );
}

// 照 A 找不到活動提示；依本單改用 B 共用返回。
export function EventDetailMissing({ goBack }: { goBack: () => void }): null {
  const ft = useEventFormT();
  const handled = useRef(false);
  useEffect(() => {
    if (handled.current) return;
    handled.current = true;
    toast.show({ message: ft('detail.shell.notFound') });
    goBack();
  }, [goBack]);
  return null;
}

interface ToolbarProps extends ShareBuilderContext {
  event: ShareEvent;
  loggedIn: boolean;
  canScan: () => boolean;
  onScan: () => void;
  viewerUid?: string | null;
  /** 本人相關的報名（行事曆備註判斷候補用）。 */
  viewerRegistrations?: readonly RegistrationDoc[];
}

// 本單三鈕的生命週期獨立管理，避免修改其他派工的頁面 hooks。
export function EventDetailToolbarActions({
  event,
  loggedIn,
  registrations,
  canScan,
  onScan,
  viewerUid = null,
  viewerRegistrations = [],
}: ToolbarProps): JSX.Element {
  const ft = useEventFormT();
  const alive = useRef(true);
  const controller = useRef(new AbortController());
  const sharing = useRef(false);
  const calendar = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      controller.current.abort();
    };
  }, []);

  async function share(): Promise<void> {
    if (sharing.current || !alive.current) return;
    sharing.current = true;
    try {
      await shareEvent(event, {
        loggedIn,
        registrations,
        signal: controller.current.signal,
        showToast: (message) => {
          if (alive.current) toast.show({ message });
        },
        ft,
      });
    } catch {
      if (alive.current) toast.show({ message: ft('detail.shell.shareFailed') });
    } finally {
      sharing.current = false;
    }
  }

  // 只限 iPhone App：已取消、已結束（同報名鈕的判定）不顯示加入行事曆；網站維持原樣。
  const status = isIosApp() ? effectiveEventStatus(event as EventDoc) : '';
  const calendarClosed = status === 'ended' || status === 'cancelled';

  async function addCalendar(): Promise<void> {
    if (calendar.current || !alive.current) return;
    calendar.current = true;
    try {
      await addEventToCalendar(event, {
        signal: controller.current.signal,
        waitlisted: getViewerEventRegState(event, viewerUid, viewerRegistrations).onWaitlist,
        showToast: (message) => {
          if (alive.current) toast.show({ message });
        },
      });
    } catch {
      // A 沒有此失敗狀態；沿用 B 既有「操作失敗，請稍後重試。」翻譯。
      if (alive.current) {
        toast.show({ message: lt('events.detailPage.actionError', '操作失敗，請稍後重試。') });
      }
    } finally {
      calendar.current = false;
    }
  }

  return (
    <>
      <button
        type="button"
        class="detail-toolbar-btn"
        onClick={() => { share().catch(() => {}); }}
      >
        {ft('detail.shell.share')}
      </button>
      {!calendarClosed && (
        <button
          type="button"
          class="detail-toolbar-btn"
          data-detail-action="calendar"
          onClick={() => { addCalendar().catch(() => {}); }}
        >
          {ft('detail.shell.addCalendar')}
        </button>
      )}
      {canScan() && (
        <button
          type="button"
          class="detail-toolbar-btn"
          onClick={() => {
            if (alive.current && canScan()) onScan();
          }}
        >
          {ft('detail.shell.checkin')}
        </button>
      )}
    </>
  );
}
