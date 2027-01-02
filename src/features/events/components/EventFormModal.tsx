import type { IntensityChoice } from '../data/activity-categories';
import '../legacy/activity.css';
import '@/styles/legacy/edu-info-btn.css';
import type { JSX } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { tally } from '@/core/tally';
import { findHeldField, isTextCheckActive, type HeldField } from '@/features/text-check/gate';
import { useLegacyT, useT } from '@/i18n/i18n';
import { pushOverlay } from '@/core/overlay-back';
import { lockBody } from '@/ui/Modal';
import { toast } from '@/ui/Toast';
import { ActionRingButton, useActionRingControl } from '@/ui/action-ring';
import type { ViewerView } from '@/features/profile/data/viewer';
import {
  ADDON_UPSELL_MESSAGE,
  CapacityError,
  EventCreateError,
  createEvent,
  newEventId,
  updateEventBasics,
  type EventForEdit,
  type EventStatus,
  createEventsBatch,
} from '../data/event-create';
import { createEventContextFromViewer, operateContextFromViewer } from '../data/event-create-context';
import {
  canManageAllActivities,
  canUseActivityAddons,
  hasActivityManageEntry,
} from '../data/operate-permissions';
import {
  getEventScheduleChanges,
  hasEventChangeNotificationDiff,
  loadEventNotifyRecipientUids,
  notifyEventChanged,
} from '../data/event-change-notify';
import {
  createDefaultFormState,
  formStateFromEvent,
  toCreateEventForm,
  validateEventForm,
  type EventFormState,
  canToggleEventRegion,
  resolveCreatorName,
  EVENT_TITLE_LIMIT,
  buildMultiDateForms,
  releaseHoursBaselineOf,
  isCourseLinkedLifecycleLocked,
  PRESET_OVER_LIMIT_MESSAGE,
  PRESET_TOO_MANY_MESSAGE,
  TOTAL_OVER_LIMIT_MESSAGE,
} from '../data/event-form-model';
import { applyFormPatch, buildAutoTitle, startCreateForm } from '../data/event-form-autofill';
import { NEW_EVENT_COVER_PATH } from '../data/event-cover-upload';
import { applyLastEvent, readLastEventForm, writeLastEventForm, type LastEventForm } from '../data/last-event-form';
import { initialSportTag, writeLastEventSport } from '../data/last-event-sport';
import { getActiveSport } from '@/core/sport-filter';
import { presetCountOf } from '../data/visibility';
import type { EventDoc } from '../data/types';
import { EventFormFields } from './event-form/EventFormFields';
import { useCoverUpload } from './event-form/use-cover-upload';
import { useDelegatePicker } from './event-form/use-delegate-picker';
import { useEventLocation } from './event-form/use-event-location';
import { useMultiDate } from './event-form/use-multi-date';
import { useEventTemplates } from './event-form/use-event-templates';
import { generateId } from '@/data/ids';
import { useTeamOnlyPicker } from './event-form/use-team-only-picker';
import type { EventFormAddonState } from './event-form/form-types';
import { useEventFormT } from './event-form/form-i18n';
import { PRESET_ERROR_TARGET, TEAM_ONLY_ERROR_TARGET, focusFormError, formErrorTarget } from './event-form/form-error-focus';
import { templatePatchWithEarlyBirdLock } from './event-form/template-early-bird';

/** 建立／編輯後交給頁面執行 A 的後續流程。 */
export interface EventFormSavedResult {
  mode: 'create' | 'edit';
  eventId: string;
  title: string;
  count: number;
}

export interface EventFormPreset {
  teamIds: readonly string[];
  teamNames: readonly string[];
  sportTag: string;
}

export interface EventFormModalProps {
  open: boolean;
  mode: 'create' | 'edit';
  existing?: EventDoc;
  preset?: EventFormPreset | null;
  /** 建立彈窗選的分類（只用於 mode=create）。 */
  initialIntensity?: IntensityChoice;
  viewer: ViewerView;
  onClose(): void;
  onSaved(result: EventFormSavedResult): void;
}

const ADDON_TOGGLE_KEYS = [
  'feeEnabled', 'teamOnly', 'genderRestrictionEnabled', 'privateEvent',
  'teamSplitEnabled', 'teamSplitBalanceCap', 'socialLinksEnabled', 'earlyBirdEnabled', 'gpsEnabled', 'appOnly',
] as const;

/**
 * mapLocationUpdatedAt 寫回值：A 建立與選點一律寫 ISO 字串，正常資料都是字串、原樣保留。
 * 例外：快取序列化後的 Timestamp（有 toDate 或只剩 seconds）轉成 ISO 字串，避免寫回物件或把值弄丟。
 */
function toIsoOrNull(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    const record = value as { toDate?: unknown; seconds?: unknown };
    const date = typeof record.toDate === 'function'
      ? (record as { toDate(): Date }).toDate()
      : typeof record.seconds === 'number' ? new Date(record.seconds * 1000) : null;
    return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
  }
  return null;
}

function isoMs(iso: string | null): number | null {
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(ms) ? null : ms;
}

function toEventForEdit(doc: EventDoc, fallbackId: string): EventForEdit {
  const ext = doc as EventDoc & {
    max?: unknown;
    current?: unknown;
    waitlist?: unknown;
    intensityLevel?: unknown;
  };
  const validStatuses: readonly EventStatus[] = ['upcoming', 'open', 'full', 'ended', 'cancelled'];
  const status = typeof doc.status === 'string' && (validStatuses as readonly string[]).includes(doc.status)
    ? (doc.status as EventStatus)
    : undefined;
  return {
    id: doc.id ?? doc._docId ?? doc.docId ?? fallbackId,
    docId: doc._docId ?? doc.docId ?? doc.id ?? fallbackId,
    title: doc.title,
    creatorUid: doc.creatorUid,
    ownerUid: doc.ownerUid,
    captainUid: doc.captainUid,
    delegateUids: doc.delegateUids,
    privateEvent: doc.privateEvent,
    appOnly: doc.appOnly === true,
    status,
    current: typeof ext.current === 'number' ? ext.current : 0,
    waitlist: typeof ext.waitlist === 'number' ? ext.waitlist : 0,
    max: typeof ext.max === 'number' ? ext.max : undefined,
    presetCount: presetCountOf(doc),
    // 原值照帶（含垃圾值），編輯時比對要不要寫或刪分類（站長 12-01 方案 B）。
    intensityLevel: ext.intensityLevel,
  };
}

/** 送出前要檢查的公開文字；欄位 id 是 ce- 加欄位名。 */
const HELD_TEXT_FIELDS = ['title', 'location', 'notes'] as const;
type HeldTextField = (typeof HELD_TEXT_FIELDS)[number];

export function EventFormModal({
  open,
  mode,
  existing,
  preset,
  initialIntensity = '',
  viewer,
  onClose,
  onSaved,
}: EventFormModalProps): JSX.Element | null {
  const lt = useLegacyT();
  // 保留既有資料層驗證訊息 key；A 外殼與新增文字使用 lt。
  const t = useT();
  const ft = useEventFormT();
  const [formState, setFormState] = useState<EventFormState>(() => createDefaultFormState());
  const [generatedEventId, setGeneratedEventId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /** 公開文字送出前檢查擋下的欄位；改字或換一張表單就不再顯示。 */
  const [held, setHeld] = useState<(HeldField<HeldTextField> & { session: number }) | null>(null);
  // 建立／儲存鈕的進度環：所有本地檢查通過、真正寫入時才轉，成功打勾後才交給 onSaved 關窗。
  const submitRing = useActionRingControl();
  const [, setSubmitRevision] = useState(0);
  const submitInFlightRef = useRef(false);
  const wasOpenRef = useRef(false);
  const mountedRef = useRef(false);
  const sessionRef = useRef(0);
  const afterRenderRef = useRef<(() => void) | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const canToggleRegion = canToggleEventRegion(viewer.hasPermission);
  const existingForPicker = mode === 'edit' && existing
    ? toEventForEdit(existing, existing.id ?? existing._docId ?? existing.docId ?? '')
    : null;
  const canUseAddons = canUseActivityAddons(operateContextFromViewer(viewer), existingForPicker);
  const cover = useCoverUpload();
  /** 使用次數統計：每次開建立表單，第一次改動欄位或套用範本記一次。 */
  const filledSession = useRef(-1);
  const markFilled = (): void => {
    if (latestRef.current.mode !== 'create' || filledSession.current === sessionRef.current) return;
    filledSession.current = sessionRef.current;
    tally('fl_create_event_3');
  };
  // 建立表單關掉（含換帳號、換頁）：廣告開團的計次到此為止。
  useEffect(() => (open && mode === 'create' ? () => tally('ad_end') : undefined), [open, mode]);
  const delegates = useDelegatePicker({ viewer, existing: existingForPicker });

  function patch(value: Partial<EventFormState>): void {
    // 照 A handleCreateEvent：送出期間固定本次表單，避免非同步驗證與 payload 不一致。
    if (!mountedRef.current || submitInFlightRef.current) return;
    setFormState(previous => applyFormPatch(previous, value));
  }

  // 照 A event-location-draft.js：地點的地圖座標（GPS 開關在進階功能）。
  const location = useEventLocation({ locationText: formState.location, gpsEnabled: formState.gpsEnabled });

  // 編輯期間的名額狀態。saved：伺服器目前的名額與已有人數（打開時的值；重送時依上次結果更新），判斷有沒有改。
  // max／total：打開時的平台名額與總人數；adjusted／promoted：這次編輯已調過名額、累計遞補幾人；
  // unsure：有一次沒收到結果，遞補人數可能漏算（以上決定要不要發異動通知）。current：伺服器最後回傳的占用人數。
  const capacityRef = useRef<{
    saved: { max?: number; presetCount?: number }; max: number; total: number;
    adjusted: boolean; promoted: number; unsure: boolean; current?: number;
  }>({ saved: {}, max: 0, total: 0, adjusted: false, promoted: 0, unsure: false });

  // 照 A event-create-multidate.js：建立模式選 2 個以上日期即一次建立多場。
  const multiDate = useMultiDate({ mode, dateVal: formState.dateVal, onDateValChange: value => patch({ dateVal: value }) });
  // 多日期每個日期的活動 id 與整批 batchGroupId 在本次開表單期間固定（重送時沿用，冪等）。
  const batchIdsRef = useRef(new Map<string, string>());
  const batchGroupIdRef = useRef<string | null>(null);
  // 建立結果未確認（可能已寫入）時記住當次的單日／多日期與日期；重送必須是同一請求（照 A pending marker 的模式檢查）。
  // releaseNowMs：當次計算團隊預留自動釋出階梯用的時間；重送沿用，避免跨級距算出不同值造成內容衝突。
  const unconfirmedCreateRef = useRef<{ kind: 'single' | 'multi'; datesKey: string; releaseNowMs: number } | null>(null);

  // 站長 12-30「沿用上次」：開表單時讀本機紀錄；按過就收起。
  const [lastEvent, setLastEvent] = useState<LastEventForm | null>(null);
  const applyLast = (last: LastEventForm): void => {
    if (!mountedRef.current || submitInFlightRef.current) return;
    markFilled();
    setFormState(previous => applyLastEvent(previous, last, { canUseAddons, keepSport: Boolean(preset?.sportTag) }));
    location.reset({ location: last.location, mapLocationConfirmed: false });
    setLastEvent(null);
    // 只差日期：焦點移到日期欄。
    panelRef.current?.querySelector<HTMLElement>('#ce-date')?.focus();
  };

  // 照 A event-create-template.js：從範本建立／儲存為範本。
  const templates = useEventTemplates({
    viewer,
    mode,
    // 表單元件常駐在活動頁；照 A 只在開表單時載入範本，避免沒開表單也每次查 Firestore。
    loadOnMount: false,
    onApply: (result) => {
      markFilled();
      // 照 A _loadEventTemplate：無加值權限且範本含加值時先提示。
      if (result.upsell) toast.show({ message: ADDON_UPSELL_MESSAGE, tone: 'info' });
      // 站長 11-30 早鳥鎖定：範本完全不動早鳥，開關與積分都用目前值（見 template-early-bird.ts）。
      const templatePatch = templatePatchWithEarlyBirdLock(result.patch, latestRef.current.formState);
      // 範本沒存運動時，保留新建已帶入的運動（站長 12-30）；編輯照舊。
      if (latestRef.current.mode === 'create' && !templatePatch.sportTag) delete templatePatch.sportTag;
      // 編輯既有活動套範本：已有人數是這場真的約好的人，保留目前值。
      if (latestRef.current.mode === 'edit') delete templatePatch.presetCount;
      patch(templatePatch);
      if (result.image) cover.reset({ image: result.image });
      // 照 A _restoreEventLocationTemplateDraft：範本無座標（或無加值權限）時也重置定位草稿。
      const templateLocation = result.patch.location ?? latestRef.current.formState.location;
      location.reset(result.locationTemplate
        ? { ...result.locationTemplate, location: templateLocation }
        : { location: templateLocation, mapLocationConfirmed: false });
    },
    collect: () => ({
      // 與送出一致：無地區開關權限者地區一律視為開啟（A 隱藏 toggle 強制勾選）。
      state: {
        ...latestRef.current.formState,
        // 自動名稱帶著這次的星期，不存進範本；下次套用再依新日期產生。
        ...(latestRef.current.formState.auto?.title ? { title: '' } : {}),
        ...(canToggleEventRegion(latestRef.current.viewer.hasPermission) ? {} : { regionEnabled: true }),
      },
      image: latestRef.current.cover.value.image || null,
      location: latestRef.current.location.buildValue(new Date()),
      canUseAddons,
    }),
  });

  const teamOnly = useTeamOnlyPicker({
    viewer,
    existing: mode === 'edit' ? existing ?? null : null,
    mode,
    enabled: formState.teamOnly,
    selectedIds: formState.teamOnlyTeamIds,
    onChange: ids => patch({ teamOnlyTeamIds: ids }),
  });

  const latestRef = useRef({ open, mode, existing, viewer, formState, cover, delegates, teamOnly, location, multiDate, templates, onSaved });
  latestRef.current = { open, mode, existing, viewer, formState, cover, delegates, teamOnly, location, multiDate, templates, onSaved };

  function guardAddon(): boolean {
    // 照 A _guardActivityAddonToggle：handler 與畫面使用同一個權限 helper。
    const current = latestRef.current;
    const target = current.mode === 'edit' && current.existing
      ? toEventForEdit(current.existing, current.formState.eventId ?? '')
      : null;
    if (canUseActivityAddons(operateContextFromViewer(current.viewer), target)) return true;
    toast.show({ message: lt(ADDON_UPSELL_MESSAGE, ADDON_UPSELL_MESSAGE) });
    return false;
  }

  function patchAddon(value: Partial<EventFormAddonState>): void {
    if (!mountedRef.current || submitInFlightRef.current) return;
    // 照 A _guardActivityAddonToggle：只有把加值開關「打開」才守門（EventFormAddons 已先問過，這裡是後盾）；
    // 關閉、或修改已打開欄位的子值（費用金額、社群網址…）不檢查（Gemini 審 P2：原寫法每次輸入都跳提示）。
    const turningOn = ADDON_TOGGLE_KEYS.some(key => value[key] === true);
    if (turningOn && !guardAddon()) return;
    patch(value);
  }

  function onReservedClick(): void {
    // 照 A _handleReservedActivityAddonClick：只有提示，不修改表單。
    toast.show({ message: lt(ADDON_UPSELL_MESSAGE, ADDON_UPSELL_MESSAGE) });
  }

  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const requestCloseRef = useRef<() => boolean>(() => false);
  requestCloseRef.current = () => {
    if (submitInFlightRef.current || submitting) return false;
    closeRef.current();
    return true;
  };

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionRef.current += 1;
      const resolve = afterRenderRef.current;
      afterRenderRef.current = null;
      resolve?.();
    };
  }, []);

  // 照 A formSession：關閉、換帳號或換活動後，舊送出結果不得更新目前表單。
  useLayoutEffect(() => {
    sessionRef.current += 1;
    submitInFlightRef.current = false;
    setSubmitting(false);
    return () => {
      sessionRef.current += 1;
      const resolve = afterRenderRef.current;
      afterRenderRef.current = null;
      resolve?.();
    };
  }, [open, mode, viewer.uid, existing?.id, existing?._docId, existing?.docId]);

  useLayoutEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    const now = new Date();
    if (mode === 'edit' && existing) {
      const nextState = formStateFromEvent(existing, { canUseAddons });
      setFormState(nextState);
      const { max, presetCount } = toEventForEdit(existing, '');
      capacityRef.current = {
        saved: { max, presetCount }, max: max ?? 0, total: (max ?? 0) + (presetCount ?? 0),
        adjusted: false, promoted: 0, unsure: false,
      };
      setGeneratedEventId(nextState.eventId);
      const teamFields = existing as unknown as Record<string, unknown>;
      const teamNames = Array.isArray(teamFields.creatorTeamNames)
        ? teamFields.creatorTeamNames.filter((name): name is string => typeof name === 'string')
        : [];
      teamOnly.reset(
        nextState.teamOnlyTeamIds,
        teamNames.length
          ? teamNames
          : typeof teamFields.creatorTeamName === 'string' && teamFields.creatorTeamName
            ? [teamFields.creatorTeamName]
            : [],
      );
      cover.reset({ image: existing.image ?? '', imageVariants: existing.imageVariants });
      // 照 A _resetEventLocationDraft('ce', e)。
      location.reset(existing as unknown as Record<string, unknown>);
      // 照 A openEditEvent：既有委託人只取 UID 與名稱。
      delegates.reset(Array.isArray(existing.delegates)
        ? existing.delegates.flatMap((item: unknown) => {
          if (!item || typeof item !== 'object') return [];
          const record = item as Record<string, unknown>;
          const uid = typeof record.uid === 'string' ? record.uid.trim() : '';
          if (!uid) return [];
          return [{
            uid,
            name: typeof record.name === 'string' ? record.name.trim() : '',
          }];
        })
        : []);
    } else {
      const createPreset = mode === 'create' ? preset : null;
      setLastEvent(readLastEventForm(viewer.uid ?? ''));
      setFormState(startCreateForm(createDefaultFormState(now), {
        ...(createPreset ? { teamOnly: true, teamOnlyTeamIds: [...createPreset.teamIds] } : {}),
        // 站長 12-30：運動先帶入（俱樂部入口 → 目前分頁 → 上次開團的），仍可改。
        sportTag: initialSportTag(createPreset?.sportTag ?? '', getActiveSport(), viewer.uid ?? ''),
        intensityLevel: initialIntensity,
      }));
      cover.reset({ image: '' });
      location.reset(null);
      delegates.reset([]);
      if (createPreset) {
        teamOnly.reset([...createPreset.teamIds], [...createPreset.teamNames]);
      } else {
        teamOnly.reset([], []);
      }
      multiDate.reset();
      batchIdsRef.current = new Map();
      batchGroupIdRef.current = null;
      unconfirmedCreateRef.current = null;
      const ctx = createEventContextFromViewer(viewer, now);
      if (ctx) {
        try {
          setGeneratedEventId(newEventId(ctx));
        } catch {
          setGeneratedEventId(null);
        }
      } else {
        setGeneratedEventId(null);
      }
    }
    // 照 A openCreateEventModal／重設表單欄位：清空範本名稱並重新載入範本（編輯也顯示範本列）。
    latestRef.current.templates.reset();
  }, [open, mode, existing, viewer, cover.reset, delegates.reset, teamOnly.reset, location.reset, canUseAddons, preset, initialIntensity]);

  // 照 A 委託人送出驗證：等待重繪後讀取 hook 更新的最新名稱，避免使用舊 render 快照。
  useLayoutEffect(() => {
    const resolve = afterRenderRef.current;
    afterRenderRef.current = null;
    resolve?.();
  });

  useLayoutEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const root = rootRef.current;
    if (!panel || !root) return;

    const previous = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const unlock = lockBody(document.body);
    panel.querySelector<HTMLButtonElement>('.modal-close')?.focus({ preventScroll: true });

    const preventBackgroundTouch = (event: TouchEvent): void => {
      if (!(event.target instanceof Node) || !bodyRef.current?.contains(event.target)) {
        if (event.cancelable) event.preventDefault();
        event.stopPropagation();
      }
    };
    root.addEventListener('touchmove', preventBackgroundTouch, { passive: false });

    // 照 A／CompanionSelectModal：callback 放 ref，送出中返回 false。
    const releaseBack = pushOverlay(() => requestCloseRef.current());

    return () => {
      releaseBack();
      const active = document.activeElement;
      const shouldRestore = active === document.body || active === null || root.contains(active);
      root.removeEventListener('touchmove', preventBackgroundTouch);
      unlock();
      if (shouldRestore && previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open]);

  /** 名額相關的送出前檢查訊息（七語在表單字典）；其他訊息回 null，照舊用 lt。 */
  function capacityMessage(message: string): string | null {
    if (message === PRESET_TOO_MANY_MESSAGE) return ft('form.preset.tooMany1') + ft('form.preset.tooMany2');
    if (message === PRESET_OVER_LIMIT_MESSAGE) return ft('form.preset.over');
    return message === TOTAL_OVER_LIMIT_MESSAGE ? ft('form.max.over') : null;
  }

  /** 調整名額失敗：依伺服器代碼給對應文字；表單內容都保留。 */
  function showCapacityFailure(error: CapacityError, tried: { max: number; presetCount: number }): void {
    const edit = capacityRef.current;
    const details = (error.details ?? {}) as { occupied?: unknown; promoted?: unknown; current?: number };
    const code = (error.callableCode ?? '').replace(/^functions\//, '');
    let message = t('events.form.error.submitFailed');
    if (error.code === 'CAPACITY_SAVED_REST_FAILED') {
      edit.saved = tried;
      edit.adjusted = true;
      edit.promoted += Number(details.promoted) || 0;
      edit.current = details.current;
      // 被權限拒絕時重按也不會成功，改請他找管理員。
      message = ft(code === 'permission-denied' ? 'form.capacity.restDenied' : 'form.capacity.restFailed');
    } else if (error.message === 'CAPACITY_BELOW_OCCUPIED') {
      message = ft('form.capacity.belowOccupied', { n: Number(details.occupied) || 0 });
    } else if (error.message === 'COURSE_LINKED_EVENT_CAPACITY_LOCKED') {
      message = ft('form.capacity.courseLinked');
    } else if (error.message === 'CAPACITY_ADJUST_FAILED') {
      // 伺服器明確回報交易失敗、什麼都沒寫，可以原樣重送。
      message = ft('form.capacity.notSaved');
    } else if (code === 'permission-denied') {
      message = ft('form.capacity.noPermission');
    } else if (code === 'deadline-exceeded' || code === 'unavailable' || code === 'internal') {
      message = ft('form.capacity.noResult');
      edit.unsure = true;
      // 伺服器可能已經改了：下次儲存（就算改回原值）一定再送一次目標值。
      edit.saved = tried.presetCount !== edit.saved.presetCount
        ? { max: undefined, presetCount: -1 }
        : { ...edit.saved, max: undefined };
    }
    toast.show({ message, tone: 'error' });
    if (error.message === 'CAPACITY_BELOW_OCCUPIED') focusFormError(panelRef.current, PRESET_ERROR_TARGET);
  }

  async function handleSubmit(): Promise<void> {
    if (!open || !mountedRef.current || submitInFlightRef.current || submitting) return;

    const submitSession = sessionRef.current;
    const isCurrent = (): boolean =>
      mountedRef.current && latestRef.current.open && sessionRef.current === submitSession;

    // 照 A handleCreateEvent：驗證委託人前即鎖定送出，避免驗證期間重複建立。
    submitInFlightRef.current = true;
    let triedCapacity = { max: 0, presetCount: 0 };
    setSubmitting(true);
    // 名稱或結束時間清空後沒離開欄位就送出：先補回自動值（下面等重畫後才讀表單）。
    setFormState(previous => applyFormPatch(previous, {}));
    try {
      const verification = await delegates.verifyForSubmit();
      if (!isCurrent()) return;
      if (!verification.ok) {
        toast.show({ message: verification.message, tone: 'error' });
        // 聚焦委託人；滿 3 人時搜尋框停用，改聚焦第一位的移除鈕。
        focusFormError(panelRef.current, {
          selector: latestRef.current.delegates.view.inputDisabled ? '.ce-delegate-remove' : '#ce-delegate-search',
          inAddon: false,
        });
        return;
      }

      await new Promise<void>((resolve) => {
        afterRenderRef.current = resolve;
        setSubmitRevision(value => value + 1);
      });
      if (!isCurrent()) return;

      let current = latestRef.current;
      const now = new Date();
      const addonTarget = current.mode === 'edit' && current.existing
        ? toEventForEdit(current.existing, current.formState.eventId ?? '')
        : null;
      const submitCanUseAddons = canUseActivityAddons(
        operateContextFromViewer(current.viewer),
        addonTarget,
      );
      const stateForValidation: EventFormState = {
        ...current.formState,
        regionEnabled: canToggleEventRegion(current.viewer.hasPermission)
          ? current.formState.regionEnabled
          : true,
        eventId: current.mode === 'edit'
          ? (current.formState.eventId ?? current.existing?.id ?? 'edit')
          : null,
      };
      const submitDates = current.mode === 'create' && current.multiDate.view.isMultiDate
        ? current.multiDate.dates
        : undefined;
      const validation = validateEventForm(stateForValidation, now, {
        canUseAddons: submitCanUseAddons,
        ...(submitDates ? { dates: submitDates } : {}),
      });
      if (!validation.ok) {
        toast.show({
          message: 'message' in validation
            ? capacityMessage(validation.message) ?? lt(validation.message, validation.message)
            : t(validation.messageKey, validation.params),
          tone: 'error',
        });
        // 站長 11-30：捲到並聚焦第一個出錯的欄位（錯在收折卡內時自動展開）。
        focusFormError(panelRef.current, formErrorTarget(validation, stateForValidation));
        return;
      }

      // 照 A handleCreateEvent：地區之後才驗證限定俱樂部。
      // 無加值權限時由資料層移除加值 updates，不因既有限定俱樂部阻擋基本編輯。
      if (submitCanUseAddons) {
        // 照 A eventCreateHasOnlyTeamScopedAddon：告知選擇器俱樂部限定以外是否還有其他加值欄位開啟。
        const fs = current.formState;
        const otherAddonsEnabled = fs.feeEnabled || fs.genderRestrictionEnabled || fs.privateEvent
          || fs.teamSplitEnabled || fs.socialLinksEnabled || fs.earlyBirdEnabled || fs.gpsEnabled || fs.appOnly;
        const teamValidation = await current.teamOnly.validateForSubmit({ otherAddonsEnabled });
        if (!isCurrent()) return;
        if (!teamValidation.ok) {
          toast.show({
            message: lt(teamValidation.message, teamValidation.message),
            tone: 'error',
          });
          focusFormError(panelRef.current, TEAM_ONLY_ERROR_TARGET);
          return;
        }

        // 照 A 限定俱樂部驗證：等待 hook 提交最新目錄名稱後才組 payload。
        await new Promise<void>((resolve) => {
          afterRenderRef.current = resolve;
          setSubmitRevision(value => value + 1);
        });
        if (!isCurrent()) return;
        current = latestRef.current;
      }

      const ctx = createEventContextFromViewer(current.viewer, now);
      if (!ctx) {
        toast.show({ message: t('events.form.error.createNotAllowed'), tone: 'error' });
        return;
      }
      const unconfirmed = unconfirmedCreateRef.current;
      const releaseNowMs = unconfirmed?.releaseNowMs ?? now.getTime();
      const createRequest = current.mode === 'create'
        ? {
          kind: submitDates ? 'multi' as const : 'single' as const,
          datesKey: (submitDates ?? []).join(','),
          releaseNowMs,
        }
        : null;
      if (createRequest && unconfirmed) {
        if (createRequest.kind !== unconfirmed.kind) {
          // 照 A handleCreateEvent：待重新送出的請求不得切換模式，否則會用另一組 ID 重複建立。
          toast.show({ message: t('events.formResubmit.modeLocked'), tone: 'error' });
          return;
        }
        if (createRequest.datesKey !== unconfirmed.datesKey) {
          // 刻意比 A 嚴格：多日期改了日期也視為不同請求（已建立的場次不會因刪掉日期而消失）。
          toast.show({ message: t('events.formResubmit.datesLocked'), tone: 'error' });
          return;
        }
      }
      // 資料層進入 transaction 時才標記：之後失敗結果未確認，保留讓重送沿用同一請求；成功才清掉。
      // 權限、圖片上傳等寫入前的失敗不標記，也不清掉先前真正未確認的標記。
      const writeHooks = {
        onWriteStart: () => {
          if (!createRequest) return;
          tally('fl_create_event_4');
          unconfirmedCreateRef.current = createRequest;
        },
      };
      const creatorName = resolveCreatorName(
        current.viewer.displayName,
        current.viewer.role,
        current.viewer.permissionSources?.customRoles ?? [],
      );
      // 照 A bindRegionToggle：沒有地區開關權限時一律開啟。
      const stateForSubmit = canToggleEventRegion(current.viewer.hasPermission)
        ? current.formState
        : { ...current.formState, regionEnabled: true };
      const locationValue = current.location.buildValue(new Date());
      const payloadForm = {
        ...toCreateEventForm(stateForSubmit, creatorName, {
          image: current.cover.value.image,
          imageVariants: current.cover.value.imageVariants,
          delegates: current.delegates.value,
          teamOnlySelection: current.teamOnly.resolveSelection(),
          nowMs: releaseNowMs,
        }),
        // 照 A _buildEventLocationPayload('ce', location)：功能未開時 mapPickerEnabled=false，8 個地圖欄位都不寫。
        ...locationValue,
        // 建立及一般活動沿用缺省欄位；編輯時明確送出關閉動作。
        ...(current.mode === 'edit' && current.existing?.appOnly === true && stateForSubmit.appOnly === false
          ? { appOnly: false } : {}),
        // A 建立時一律寫 ISO 字串；既有資料若是 Timestamp 也轉成 ISO 字串，避免寫回物件改變型別。
        mapLocationUpdatedAt: toIsoOrNull(locationValue.mapLocationUpdatedAt),
      };

      // 公開文字送出前檢查：編輯只問有改的欄位；確定關著時不進來，流程照舊。
      const holdText = async (): Promise<boolean> => {
        const before = current.mode === 'edit' ? current.existing as unknown as Record<string, unknown> | null : null;
        // 自動名稱含地點：先標地點，改了名稱會跟著換，不必改兩次。
        const heldFields = current.formState.auto?.title
          ? [...HELD_TEXT_FIELDS].sort((a, b) => Number(b === 'location') - Number(a === 'location'))
          : HELD_TEXT_FIELDS;
        const checking = findHeldField('event', heldFields
          .map((field) => ({ field, text: payloadForm[field] }))
          .filter(({ field, text }) => !before || text !== String(before[field] ?? '').trim()));
        if (!checking) return false;
        setHeld(null);
        submitRing.start();
        const result = await checking;
        if (!isCurrent()) return true;
        if (!result) return false;
        setHeld({ ...result, text: current.formState[result.field], session: submitSession });
        focusFormError(panelRef.current, { selector: `#ce-${result.field}`, inAddon: false });
        return true;
      };

      if (mode === 'edit' && existing) {
        const targetId = current.formState.eventId ?? existing.id ?? existing._docId ?? existing.docId ?? '';
        const capacityEdit = capacityRef.current;
        const existingForEdit: EventForEdit = { ...toEventForEdit(existing, targetId), opened: capacityEdit.saved, adjustedCurrent: capacityEdit.current };
        const targetCapacity = { max: payloadForm.max, presetCount: payloadForm.presetCount ?? 0 };
        triedCapacity = targetCapacity;
        const opCtx = operateContextFromViewer(current.viewer);
        if (
          !hasActivityManageEntry(opCtx)
          && !canManageAllActivities(opCtx)
          // 已有人數有改：是否低於占用由伺服器用最新名單判斷。
          && targetCapacity.presetCount === capacityEdit.saved.presetCount
          && payloadForm.max > 0
          && payloadForm.max < (existingForEdit.current ?? 0)
        ) {
          toast.show({ message: t('events.form.error.maxBelowConfirmed'), tone: 'error' });
          focusFormError(panelRef.current, formErrorTarget({ messageKey: 'events.form.error.maxBelowConfirmed' }, current.formState));
          return;
        }

        // 照 A handleCreateEvent：加值欄位由表單送出，資料層依權限移除 updates。
        if (isTextCheckActive() && await holdText()) return;
        submitRing.start();
        const result = await updateEventBasics(existingForEdit, payloadForm, ctx);
        if (!isCurrent()) return;
        if (result.addonsStripped) {
          toast.show({ message: ADDON_UPSELL_MESSAGE, tone: 'info' });
        }

        // 照 A：只有通知欄位異動才通知；通知失敗不影響儲存結果。
        const changes: Record<string, unknown> = { ...result.updates };
        if (result.capacityChange !== null) changes.max = result.capacityChange;
        const before = existing as unknown as Record<string, unknown>;
        // 已有人數有改：總人數沒變時，平台名額跟著變不算異動，有人遞補才通知；
        // 曾沒收到結果時遞補可能已在那次發生，名額比打開時多就照發。
        if (result.capacity) {
          capacityEdit.adjusted = true;
          capacityEdit.promoted += result.promoted ?? 0;
        }
        const capacityNotice = capacityEdit.adjusted && (
          targetCapacity.max + targetCapacity.presetCount !== capacityEdit.total || capacityEdit.promoted > 0
          || (capacityEdit.unsure && targetCapacity.max > capacityEdit.max)
        );
        const shouldNotify = capacityNotice || hasEventChangeNotificationDiff(before, changes);
        if (capacityEdit.adjusted) Object.assign(changes, targetCapacity);
        if (shouldNotify) {
          const notify = async (): Promise<void> => {
            const recipientUids = await loadEventNotifyRecipientUids(
              existingForEdit.docId ?? existingForEdit.id,
            );
            if (!isCurrent()) return;
            await notifyEventChanged({
              eventId: existingForEdit.id,
              relationEventId: typeof before.id === 'string' && before.id.trim() ? before.id : undefined,
              title: payloadForm.title,
              date: String(changes.date ?? existing.date ?? ''),
              location: payloadForm.location,
              recipientUids,
              eventData: { ...before, ...changes },
              senderUid: current.viewer.uid,
              scheduleChanges: getEventScheduleChanges(before, changes),
            });
          };
          notify().catch((error: unknown) => {
            console.warn('[EventFormModal] event_changed notify failed', error);
          });
        }
        // 等 ✓ 期間卸載（succeed 回 false）就不再跑後續的關窗、回填、提示。
        if (!(await submitRing.succeed())) return;
        current.onSaved({
          mode: 'edit',
          eventId: existingForEdit.id,
          title: payloadForm.title,
          count: 1,
        });
      } else if (isTextCheckActive() && await holdText()) {
        return;
      } else if (submitDates) {
        // 照 A handleCreateEvent 多日期分支＋addEventsAtomic：一次 transaction 建立多場。
        const ids = submitDates.map((date) => {
          const known = batchIdsRef.current.get(date);
          if (known) return known;
          const id = newEventId(ctx);
          batchIdsRef.current.set(date, id);
          return id;
        });
        batchGroupIdRef.current ??= generateId('batch_');
        const forms = buildMultiDateForms(
          payloadForm, submitDates, stateForSubmit, releaseNowMs,
          stateForSubmit.auto?.title ? dateVal => buildAutoTitle({ ...stateForSubmit, dateVal }) : undefined,
        );
        submitRing.start();
        const result = await createEventsBatch(forms, ctx, ids, batchGroupIdRef.current, writeHooks);
        if (!isCurrent()) return;
        if (result.addonsStripped) {
          toast.show({ message: ADDON_UPSELL_MESSAGE, tone: 'info' });
        }
        unconfirmedCreateRef.current = null;
        writeLastEventSport(current.viewer.uid ?? '', payloadForm.sportTag);
        writeLastEventForm(current.viewer.uid ?? '', stateForSubmit);
        // 照 A：成功提示「已建立 N 場「X」活動！」、分享詢問用第一場。
        // 等 ✓ 期間卸載（succeed 回 false）就不再跑後續的關窗、回填、提示。
        if (!(await submitRing.succeed())) return;
        current.onSaved({
          mode: 'create',
          eventId: result.eventIds[0] ?? ids[0] ?? '',
          title: payloadForm.title,
          count: result.eventIds.length,
        });
      } else {
        let targetEventId = generatedEventId;
        if (!targetEventId) {
          targetEventId = newEventId(ctx);
          setGeneratedEventId(targetEventId);
        }
        submitRing.start();
        const result = await createEvent(payloadForm, ctx, targetEventId, writeHooks);
        if (!isCurrent()) return;
        unconfirmedCreateRef.current = null;
        writeLastEventSport(current.viewer.uid ?? '', payloadForm.sportTag);
        writeLastEventForm(current.viewer.uid ?? '', stateForSubmit);
        if (result.addonsStripped) {
          toast.show({ message: ADDON_UPSELL_MESSAGE, tone: 'info' });
        }
        // 等 ✓ 期間卸載（succeed 回 false）就不再跑後續的關窗、回填、提示。
        if (!(await submitRing.succeed())) return;
        current.onSaved({
          mode: 'create',
          eventId: result.eventId,
          title: payloadForm.title,
          count: 1,
        });
      }
    } catch (error: unknown) {
      if (!isCurrent()) return;
      if (error instanceof EventCreateError && error.code === 'CONTENT_CONFLICT') {
        toast.show({ message: t('events.formResubmit.contentConflict'), tone: 'error' });
      } else if (error instanceof CapacityError) {
        showCapacityFailure(error, triedCapacity);
      } else if (error instanceof EventCreateError) {
        if (error.code === 'BASIC_CREATE_REQUIRED' || error.code === 'CREATE_NOT_ALLOWED') {
          toast.show({ message: t('events.form.error.createNotAllowed'), tone: 'error' });
        } else if (error.code === 'EDIT_NOT_ALLOWED') {
          toast.show({ message: t('events.form.error.editNotAllowed'), tone: 'error' });
        } else {
          toast.show({ message: t('events.form.error.submitFailed'), tone: 'error' });
        }
      } else {
        toast.show({ message: t('events.form.error.submitFailed'), tone: 'error' });
      }
    } finally {
      submitRing.fail();
      if (isCurrent()) {
        submitInFlightRef.current = false;
        setSubmitting(false);
      }
    }
  }

  if (!open || typeof document === 'undefined') return null;

  const modalTitle = mode === 'edit'
    ? lt('編輯活動', '編輯活動')
    : lt('新增活動', '新增活動');
  const submitBusyLabel = mode === 'edit'
    ? lt('儲存中', '儲存中')
    : lt('建立中...', '建立中...');
  const submitLabel = submitting
    ? submitBusyLabel
    : mode === 'edit'
      ? lt('儲存修改', '儲存修改')
      : lt('建立活動', '建立活動');

  return createPortal(
    <div class="legacy-ui create-event-modal-open" ref={rootRef} onInput={markFilled} onChange={markFilled}>
      <div id="modal-overlay" class="modal-overlay open" />
      <div
        class="modal create-event-modal-v2-shell ce-v2-enabled open"
        id="create-event-modal"
        data-no-backdrop-close="1"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ce-modal-title"
        aria-busy={submitting || undefined}
        tabIndex={-1}
        ref={panelRef}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            requestCloseRef.current();
            return;
          }
          if (event.key !== 'Tab') return;
          const panel = panelRef.current;
          if (!panel) return;
          // 照 B Modal：Tab 留在目前表單，隱藏列不列入焦點。
          const elements = Array.from(panel.querySelectorAll<HTMLElement>(
            'a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]',
          )).filter(element =>
            element.tabIndex >= 0
            && !element.matches(':disabled')
            && !element.closest('[hidden], [inert], [aria-hidden="true"]')
            && element.getClientRects().length > 0,
          );
          const first = elements[0];
          const last = elements[elements.length - 1];
          if (!first || !last) {
            event.preventDefault();
            panel.focus();
          } else if (event.shiftKey && (
            document.activeElement === first
            || document.activeElement === panel
            || !panel.contains(document.activeElement)
          )) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && (
            document.activeElement === last
            || document.activeElement === panel
            || !panel.contains(document.activeElement)
          )) {
            event.preventDefault();
            first.focus();
          }
        }}
      >
        <div class="modal-header">
          <h3 id="ce-modal-title">{modalTitle}</h3>
          <button
            type="button"
            class="modal-close"
            onClick={() => { requestCloseRef.current(); }}
          >
            ✕
          </button>
        </div>
        <div class="modal-body ce-modal-body-v2" ref={bodyRef}>
          <EventFormFields
            mode={mode}
            state={formState}
            onPatch={patch}
            heldText={held && held.session === sessionRef.current && held.text === formState[held.field] ? held : null}
            titleLimit={EVENT_TITLE_LIMIT}
            canToggleRegion={canToggleRegion}
            appOnlyReadOnly={mode === 'edit' && (!canUseAddons || isCourseLinkedLifecycleLocked(existing))}
            hidePreset={mode === 'edit' && isCourseLinkedLifecycleLocked(existing)}
            releaseHoursBaseline={mode === 'edit' && existing ? releaseHoursBaselineOf(existing, isoMs(toIsoOrNull(existing.createdAt))) : undefined}
            // 新建沒上傳就先看到預設封面；存檔時由資料層寫入同一張的網址。
            cover={mode === 'create' && !cover.view.previewUrl ? { ...cover.view, previewUrl: NEW_EVENT_COVER_PATH } : cover.view}
            delegates={delegates.view}
            addons={{
              state: formState,
              onPatch: patchAddon,
              guardAddon,
              onReservedClick,
              teamPicker: teamOnly.picker,
              teamOnlyToggleDisabled: teamOnly.toggleDisabled,
              teamOnlyLabel: teamOnly.label,
            }}
            location={location.view}
            multiDate={multiDate.view}
            onApplyDates={multiDate.apply}
            templates={templates.view}
            lastEvent={mode === 'create' && lastEvent ? { location: lastEvent.location, onApply: () => applyLast(lastEvent) } : undefined}
          />
        </div>
        <div class="modal-actions">
          <button
            type="button"
            class="outline-btn"
            onClick={() => { requestCloseRef.current(); }}
          >
            {lt('取消', '取消')}
          </button>
          <ActionRingButton
            control={submitRing}
            busyLabel={submitBusyLabel}
            type="button"
            class="primary-btn"
            id="ce-submit-btn"
            disabled={submitting}
            style={submitting ? 'opacity:.72;cursor:not-allowed' : undefined}
            onClick={() => {
              handleSubmit().catch(() => {
                if (mountedRef.current) {
                  toast.show({ message: t('events.form.error.submitFailed'), tone: 'error' });
                }
              });
            }}
          >
            {submitLabel}
          </ActionRingButton>
        </div>
      </div>
      {cover.cropper}
      {location.picker}
    </div>,
    document.body,
  );
}
