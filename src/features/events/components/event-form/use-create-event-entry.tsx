import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useLegacyT } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';
import { tally } from '@/core/tally';
import { emit } from '@/core/events';
import { createLanding, keepCreate } from '@/core/create-landing';
import {
  hasHandoffParam,
  hasLoginCancelParams,
  hasLoginRedirectParams,
  isAutoLoginSuppressedThisPage,
} from '@/data/login-redirect';
import { isViewerPermissionsLoaded } from '@/features/admin-users/data/viewer-ready';
import { isBuiltinRole } from '@/features/profile/data/permissions';
import type { ViewerView } from '@/features/profile/data/viewer';
import { loadEventFormModal } from '@/features/home/data/event-form-loader';
import { canCreateEvent } from '../../data/event-create-guard';
import { createEventContextFromViewer } from '../../data/event-create-context';
import {
  getCreateEventSheets,
  loadCreateEventSheets,
  scheduleCreateEventSheetsPrefetch,
} from './create-event-sheets-loader';
import type { IntensityChoice } from '../../data/activity-categories';
import type { EventFormPreset } from '../EventFormModal';
import {
  invalidateEventFormPostSave,
  useEventFormSession,
} from './use-event-form-post-save';
import type { CreateJob, CreateJobDeps } from './create-resume';
import { loadCreateResume, reloadCancelled } from './create-resume-loader';

// 12-19 站長：個人資料沒填完也能開團。取代原本照 A _isActivityCreateProfileComplete 的「先完成個人資料」鎖
// （開團前讀 users/{uid}、缺性別／生日／地區就跳資料卡）；報名仍要求完整資料（signup.ts，性別與年齡限制要用）。
// 後端 Rules／Functions 本來就不檢查建立者的個人資料。

export interface CreateEventEntry {
  canCreate: boolean;
  /** 恆為 false（不再有個人資料鎖）；保留欄位，呼叫端不必改。 */
  profileLocked: boolean;
  /** 按下後到開出下一步之前為 true（按鈕顯示轉圈、aria-busy）。首頁、活動頁、我的活動頁、俱樂部詳情都顯示轉圈；連點由 clickBusy 擋。 */
  busy: boolean;
  buttonProps: {
    lockedClass: string;
    'aria-disabled'?: 'true' | 'false';
    'data-profile-incomplete'?: '1';
    title?: string;
  };
  /** 回傳是否已開出下一步（類型選擇或表單）；首頁／活動頁拿來在下一步開出後才開始下載表單。 */
  onClick(): Promise<boolean>;
  /** 俱樂部詳情用：略過類型選擇，直接開自訂表單並套 preset（A: openCreateEventModal({ directCustom: true }) ＋ _applyTeamDetailEventPreset）。 */
  onClickCustom(preset: EventFormPreset): void;
  /** 目前表單要套用的 preset；一般入口（onClick）開啟時為 null。 */
  preset: EventFormPreset | null;
  /** 建立彈窗選的分類；俱樂部詳情直接開表單時為 ''（一般）。 */
  intensity: IntensityChoice;
  formOpen: boolean;
  closeForm(): void;
  overlays: JSX.Element | null;
}

/** 只有首頁帶 resume：訪客按下後，登入完成自動開一次。 */
export function useCreateEventEntry(viewer: ViewerView, options?: { resume?: boolean }): CreateEventEntry {
  const resume = options?.resume === true;
  const lt = useLegacyT();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [preset, setPreset] = useState<EventFormPreset | null>(null);
  const [intensitySheetOpen, setIntensitySheetOpen] = useState(false);
  const [intensity, setIntensity] = useState<IntensityChoice>('');
  const [busy, setBusy] = useState(false);
  // 從專用網址進站、接續程式還沒接手：也算開團中。
  const [landing, setLanding] = useState(resume && createLanding.waiting);

  const mounted = useRef(false);
  const generation = useRef(0);
  const clickBusy = useRef(false);
  const currentViewer = useRef(viewer);
  currentViewer.current = viewer;
  const job = useRef<CreateJob | null>(null);
  // 按下後等資料中：換成登入者時不可把轉圈與連點保護清掉。
  const waiting = useRef(false);
  /** 使用者自己按過：開頁時的那一次作廢。 */
  const pressed = useRef(false);

  const ctx = createEventContextFromViewer(viewer);
  const canCreate = ctx !== null && canCreateEvent(ctx);

  useEventFormSession(formOpen);

  useEffect(() => (canCreate ? scheduleCreateEventSheetsPrefetch() : undefined), [canCreate]);

  useLayoutEffect(() => {
    mounted.current = true;
    generation.current += 1;
    setSheetOpen(false);
    setIntensitySheetOpen(false);
    setIntensity('');
    setFormOpen(false);
    setPreset(null);
    if (!waiting.current) {
      clickBusy.current = false;
      setBusy(false);
    }

    return () => {
      mounted.current = false;
      generation.current += 1;
      clickBusy.current = false;
      setPreset(null);
      setIntensitySheetOpen(false);
      setIntensity('');
      // 登出或換帳號：放棄後保留的開團記號作廢。
      if (viewer.uid && currentViewer.current.uid !== viewer.uid) createLanding.url = '';
    };
  }, [viewer.uid]);

  useEffect(() => {
    let alive = true;
    /** 卸載時已經在別頁；原地重掛不算。 */
    let left = false;
    const homePath = location.pathname;
    if (landing || (resume && /[?&]fcbCreate=/.test(location.search))) {
      const { href: startHref, pathname } = location;
      // 用整頁載入時的網址判斷是不是登入回跳（之後回跳參數會被清掉）。
      const bootHref = performance.getEntriesByType?.('navigation')[0]?.name || location.href;
      const giveUp = (): void => {
        if (!alive) return;
        landed();
        // 等待期間使用者自己按了「我要開團」：網址上是那一次的記號；已離開首頁或轉交頁也不動網址。
        if (job.current || location.pathname !== pathname || [bootHref, location.href].some(hasHandoffParam)) return;
        const [, mark = '', ad] = /[?&]fcbCreate=(\d{13})(?:&fcbAd=([a-z0-9]+))?(?=&|$)/.exec(location.search) ?? [];
        history.replaceState(history.state, '', location.href.replace(/([?&])(?:fcb(?:Create|Ad)=[^&#]*(?:&|(?=#|$)))+/g, (all, a: string) => (all.endsWith('&') ? a : '')));
        if (pressed.current) return; // 那一次自己提示
        const { uid, authPending } = currentViewer.current;
        const canceled = hasLoginCancelParams(bootHref) || (!uid && isAutoLoginSuppressedThisPage());
        // 確定是訪客、又不是登入回來的，原本就不接續（create-resume.ts）。
        const returned = hasLoginRedirectParams(bootHref) || (window as Window & { __fcbLiffStateConsumed?: boolean }).__fcbLiffStateConsumed;
        if (!canceled && (landing || uid || authPending || returned)) keepCreate(mark, ad);
        else createLanding.url = '';
        if (landing || uid) loadFailed();
      };
      void loadCreateResume().then((m) => {
        if (left || location.pathname !== pathname) m.voidMarks(startHref, bootHref);
        if (!alive) return;
        if (!job.current && location.pathname === pathname) {
          job.current = landing ? m.startFromLanding(jobDeps(null, true)) : m.resumeFromUrl(jobDeps(null, true), bootHref);
        }
        landed();
      }, giveUp);
    }
    return () => {
      alive = false;
      left = location.pathname !== homePath;
      if (left) createLanding.url = '';
      job.current?.dispose('leave');
      job.current = null;
      document.documentElement.removeAttribute('data-fcb-creating');
    };
  }, []);

  // 從按下後準備、選類型到關掉表單都算開團中：自動彈窗看這個標記讓路，等開團結束才出來。
  const creating = landing || busy || sheetOpen || intensitySheetOpen || formOpen;
  useLayoutEffect(() => {
    document.documentElement.toggleAttribute('data-fcb-creating', creating);
  }, [creating]);

  function landed(): void {
    createLanding.waiting = false;
    setLanding(false);
  }

  function allowed(): boolean {
    const latest = createEventContextFromViewer(currentViewer.current);
    return latest !== null && canCreateEvent(latest);
  }

  function loadFailed(): void {
    toast.show({
      message: lt('活動建立功能載入失敗，請稍後再試', '活動建立功能載入失敗，請稍後再試'),
    });
  }

  function deny(): void {
    // 開關文件讀取失敗時 disabledCodes 是 null，不能說成沒權限（自訂角色缺文件也是 null，分不出來，照舊）。
    const latest = currentViewer.current;
    if (latest.permissionSources?.disabledCodes === null && isBuiltinRole(latest.role)) {
      loadFailed();
      return;
    }
    toast.show({
      message: lt('權限不足：需要建立活動權限', '權限不足：需要建立活動權限'),
    });
  }

  function openNext(next: EventFormPreset | null, direct = false): void {
    createLanding.url = ''; // 已開出下一步（自動或自己按的），之後重載不再接續
    if (next === null && !direct) {
      setPreset(null);
      setSheetOpen(true);
    } else {
      setPreset(next);
      // 社團詳情直接開表單，沒有分類彈窗；值留 ''，表單裡仍可選。
      setIntensity('');
      setFormOpen(true);
      tally('fl_create_event_2');
    }
  }

  function setWorking(value: boolean): void {
    if (!mounted.current) return;
    clickBusy.current = value && waiting.current;
    setBusy(value);
  }

  /** direct：登入後接續，跳過類型與分類，直接開填寫畫面（分類在表單裡仍可選；站長 12-29）。 */
  function jobDeps(next: EventFormPreset | null, direct = false): CreateJobDeps {
    return {
      viewer: () => currentViewer.current,
      allowed,
      refuse: deny,
      fail: loadFailed,
      prepare: () => {
        if (direct) return loadEventFormModal();
        return next === null ? loadCreateEventSheets() : Promise.resolve();
      },
      open: () => {
        invalidateEventFormPostSave();
        openNext(next, direct);
      },
      busy: (value) => {
        if (!value) waiting.current = false;
        setWorking(value);
      },
    };
  }

  /** 還不能判斷或還沒登入：等資料、或先去登入。 */
  async function waitOrLogin(next: EventFormPreset | null): Promise<boolean> {
    const latest = currentViewer.current;
    const guest = !latest.uid && !latest.authPending;
    if (guest && !resume) {
      emit('auth:login-request', {});
      return false;
    }
    waiting.current = true;
    clickBusy.current = true;
    setBusy(true);
    const path = location.pathname;
    let m: typeof import('./create-resume') | undefined;
    try {
      m = await loadCreateResume();
    } catch {
      /* 下面照沒有接續處理 */
    }
    if (!mounted.current) return false;
    if (!m) {
      waiting.current = false;
      setWorking(false);
      if (location.pathname !== path) return false; // 已換到別頁、舊頁還掛著
      if (guest && !currentViewer.current.uid) emit('auth:login-request', {});
      else loadFailed();
      return false;
    }
    if (guest) {
      waiting.current = false;
      setWorking(false);
      job.current = m.loginThenResume(jobDeps(next, true));
      return false;
    }
    const current = m.waitForViewer(jobDeps(next), () => {
      if (!mounted.current) return;
      if (resume) job.current = m.loginThenResume(jobDeps(next, true));
      else emit('auth:login-request', {});
    });
    job.current = current;
    return current.done;
  }

  /** 回傳是否開出了下一步（類型選擇或表單）。 */
  async function start(next: EventFormPreset | null): Promise<boolean> {
    if (!mounted.current || clickBusy.current) return false;
    tally('fl_create_event_1');
    // 使用者又按了一次：上一次的等待與記號作廢。
    pressed.current = true;
    createLanding.url = '';
    job.current?.dispose('replace');
    job.current = null;
    if (!allowed()) {
      const latest = currentViewer.current;
      if (latest.authPending || !latest.uid || !isViewerPermissionsLoaded(latest)) {
        return waitOrLogin(next);
      }
      deny();
      return false;
    }
    const uid = currentViewer.current.uid;
    if (!uid) return false;

    // 照 A _beginEventFormSession：新入口取消前一次延遲分享。
    invalidateEventFormPostSave();
    const token = generation.current;
    const path = location.pathname;
    clickBusy.current = true;
    setBusy(true);

    const isCurrent = (): boolean =>
      mounted.current
      && token === generation.current
      && currentViewer.current.uid === uid;

    try {
      if (next === null) {
        // 通常空閒時已載好，走同步路徑；還沒好才等下載（期間按鈕轉圈）。
        if (!getCreateEventSheets()) {
          try {
            await loadCreateEventSheets();
          } catch {
            // 已排整頁重載：先不提示，維持轉圈；重載取消才算失敗。已換到別頁就不提示。
            await reloadCancelled();
            if (isCurrent() && location.pathname === path) loadFailed();
            return false;
          }
          if (!isCurrent()) return false;
        }
      }
      openNext(next);
      return true;
    } finally {
      if (isCurrent()) {
        clickBusy.current = false;
        setBusy(false);
      }
    }
  }

  const onClick = (): Promise<boolean> => start(null);
  const onClickCustom = (p: EventFormPreset): void => void start(p);

  let overlays: JSX.Element | null = null;
  // 只有模組載好後才會把 sheetOpen／intensitySheetOpen 設成 true。
  const sheets = getCreateEventSheets();
  if (sheets && sheetOpen) {
    overlays = (
      <sheets.CreateEventTypeSheet
        open
        viewer={viewer}
        onClose={() => setSheetOpen(false)}
        onCustom={() => {
          if (!mounted.current) return;
          if (!allowed()) {
            deny();
            return;
          }
          setPreset(null);
          setIntensitySheetOpen(true);
        }}
      />
    );
  } else if (sheets && intensitySheetOpen) {
    overlays = (
      <sheets.IntensityPickSheet
        open
        onClose={() => setIntensitySheetOpen(false)}
        onPick={(level) => {
          if (!mounted.current) return;
          if (!allowed()) {
            deny();
            return;
          }
          tally('fl_create_event_2');
          setIntensity(level);
          setFormOpen(true);
        }}
      />
    );
  }

  return {
    canCreate,
    profileLocked: false,
    busy,
    // 照 A _refreshActivityCreateButton：未鎖定時 aria-disabled='false'（Gemini 審 P3）。
    buttonProps: { lockedClass: '', 'aria-disabled': 'false' },
    onClick,
    onClickCustom,
    preset,
    intensity,
    formOpen,
    closeForm: () => {
      setFormOpen(false);
      setPreset(null);
      setIntensity('');
    },
    overlays,
  };
}
