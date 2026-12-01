import type { JSX } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useLegacyT } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';
import type { ViewerView } from '@/features/profile/data/viewer';
import type { UserProfile } from '@/features/profile/data/profile-model';
import { canCreateEvent } from '../../data/event-create-guard';
import { createEventContextFromViewer } from '../../data/event-create-context';
import { CreateEventTypeSheet } from './CreateEventTypeSheet';
import { IntensityPickSheet } from './IntensityPickSheet';
import type { IntensityChoice } from '../../data/activity-categories';
import type { EventFormPreset } from '../EventFormModal';
import {
  invalidateEventFormPostSave,
  useEventFormSession,
} from './use-event-form-post-save';

type Editors = typeof import('@/features/profile/ui/editors');

interface ProfileState {
  uid: string;
  profile: UserProfile;
  editors: Editors;
}

interface ProfileRequest {
  uid: string;
  promise: Promise<ProfileState>;
}

/**
 * 個人資料在模組層記一段時間（站長 12-01 首頁診斷方案乙）：回首頁、換頁再回來時同一個 uid 不再重讀 users/{uid}，
 * 按「我要開團」少一次 Firestore 往返。取代：原本快取跟著元件，每次掛載都清掉重讀。
 * 只記「資料已完整」的結果：未完成的可能剛在個人頁補完，必須每次重讀；完成資料卡後 afterProfileSaved 以 force 重讀並覆寫。
 */
const PROFILE_CACHE_TTL_MS = 5 * 60 * 1000;
let sharedProfile: { value: ProfileState; at: number } | null = null;

function readSharedProfile(uid: string): ProfileState | null {
  if (!sharedProfile || sharedProfile.value.uid !== uid) return null;
  if (Date.now() - sharedProfile.at > PROFILE_CACHE_TTL_MS) {
    sharedProfile = null;
    return null;
  }
  return sharedProfile.value;
}

/** 測試用。 */
export function _resetCreateEntryProfileCacheForTest(): void {
  sharedProfile = null;
}

/** 首屏畫完、瀏覽器空閒時再預讀（方案戊）；沒有 requestIdleCallback（iOS Safari／LINE）時稍候執行。回傳取消函式。 */
function scheduleIdle(run: () => void): () => void {
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (typeof w.requestIdleCallback === 'function') {
    const id = w.requestIdleCallback(run, { timeout: 1500 });
    return () => w.cancelIdleCallback?.(id);
  }
  const timer = window.setTimeout(run, 300);
  return () => window.clearTimeout(timer);
}

export interface CreateEventEntry {
  canCreate: boolean;
  profileLocked: boolean;
  /** 按下後到開出下一步之前為 true（按鈕顯示轉圈、aria-busy）。首頁、活動頁、俱樂部詳情顯示轉圈；我的活動頁仍只靠 clickBusy 擋連點。 */
  busy: boolean;
  buttonProps: {
    lockedClass: string;
    'aria-disabled'?: 'true' | 'false';
    'data-profile-incomplete'?: '1';
    title?: string;
  };
  /** 回傳是否已開出下一步（類型選擇或表單）；首頁／活動頁拿來在個人資料讀完後才開始下載表單。 */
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

export function useCreateEventEntry(viewer: ViewerView): CreateEventEntry {
  const lt = useLegacyT();
  const [loaded, setLoaded] = useState<ProfileState | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [preset, setPreset] = useState<EventFormPreset | null>(null);
  const [intensitySheetOpen, setIntensitySheetOpen] = useState(false);
  const [intensity, setIntensity] = useState<IntensityChoice>('');
  const [busy, setBusy] = useState(false);

  const mounted = useRef(false);
  const generation = useRef(0);
  const request = useRef<ProfileRequest | null>(null);
  const cached = useRef<ProfileState | null>(null);
  const clickBusy = useRef(false);
  const currentViewer = useRef(viewer);
  currentViewer.current = viewer;

  const ctx = createEventContextFromViewer(viewer);
  const canCreate = ctx !== null && canCreateEvent(ctx);
  const current = loaded?.uid === viewer.uid ? loaded : null;
  const profileLocked = Boolean(
    canCreate && current && current.editors.needsFirstLogin(current.profile),
  );

  useEventFormSession(formOpen);

  async function readProfile(uid: string, force = false): Promise<ProfileState> {
    if (!force && cached.current?.uid === uid) return cached.current;
    if (!force) {
      const shared = readSharedProfile(uid);
      if (shared) {
        cached.current = shared;
        if (mounted.current) setLoaded(shared);
        return shared;
      }
    }
    if (!force && request.current?.uid === uid) return request.current.promise;

    const token = generation.current;
    // 先宣告為 null：非同步區塊回來時才比對，TS 需要初始值（PM 修正）。
    let pending: ProfileRequest | null = null;

    const promise = (async (): Promise<ProfileState> => {
      // 照 A _isActivityCreateProfileComplete；重型依賴只走動態載入。
      const [model, editors] = await Promise.all([
        import('@/features/profile/data/profile-model'),
        import('@/features/profile/ui/editors'),
      ]);
      const result = await model.loadUserProfile(uid);
      // ASSUMPTION: 查無使用者文件視為資料不完整，以 UID 建立資料卡讀模型，不直接寫入。
      const profile: UserProfile = result ?? {
        uid,
        name: '',
        _docId: uid,
        lastActive: null,
      };
      const value = { uid, profile, editors };
      // 模組層只記完整資料（見 sharedProfile）；force 讀到未完成時也要清掉舊的完整紀錄。
      if (!editors.needsFirstLogin(profile)) sharedProfile = { value, at: Date.now() };
      else if (sharedProfile?.value.uid === uid) sharedProfile = null;

      if (
        mounted.current
        && token === generation.current
        && currentViewer.current.uid === uid
        && request.current === pending
      ) {
        cached.current = value;
        setLoaded(value);
      }
      return value;
    })();

    pending = { uid, promise };
    request.current = pending;
    try {
      return await promise;
    } finally {
      if (request.current === pending) request.current = null;
    }
  }

  useLayoutEffect(() => {
    mounted.current = true;
    generation.current += 1;
    cached.current = null;
    request.current = null;
    clickBusy.current = false;
    setLoaded(null);
    setSheetOpen(false);
    setIntensitySheetOpen(false);
    setIntensity('');
    setEditorOpen(false);
    setFormOpen(false);
    setPreset(null);
    setBusy(false);

    return () => {
      mounted.current = false;
      generation.current += 1;
      request.current = null;
      cached.current = null;
      clickBusy.current = false;
      setPreset(null);
      setIntensitySheetOpen(false);
      setIntensity('');
    };
  }, [viewer.uid]);

  // 預讀（照 A：不阻擋畫面；按下時會重試失敗的讀取）。只給能開團的人（方案乙），並排在首屏畫完後的空閒時間（方案戊），
  // 順帶把 profile-model／editors 兩段程式先下載好。取代：原本一掛載、只要有 uid 就讀，不能開團的人也讀。
  // 必須定義在上面的重設 effect 之後：uid 切換時先重設、再排新的預讀。
  useLayoutEffect(() => {
    const uid = viewer.uid;
    if (!uid || !canCreate) return undefined;
    return scheduleIdle(() => {
      if (mounted.current && currentViewer.current.uid === uid) readProfile(uid).catch(() => undefined);
    });
  }, [viewer.uid, canCreate]);

  function allowed(): boolean {
    const latest = createEventContextFromViewer(currentViewer.current);
    return latest !== null && canCreateEvent(latest);
  }

  function deny(): void {
    toast.show({
      message: lt('權限不足：需要建立活動權限', '權限不足：需要建立活動權限'),
    });
  }

  /** 回傳是否開出了下一步（類型選擇或表單）。改寫成 async/await（R-CODE-001），流程與守門照舊，只多了 busy 與回傳值。 */
  async function start(next: EventFormPreset | null): Promise<boolean> {
    if (!mounted.current || clickBusy.current) return false;
    if (!allowed()) {
      deny();
      return false;
    }
    const uid = currentViewer.current.uid;
    if (!uid) return false;

    // 照 A _beginEventFormSession：新入口取消前一次延遲分享。
    invalidateEventFormPostSave();
    const token = generation.current;
    clickBusy.current = true;
    // 按下立刻顯示轉圈（方案甲）；讀取在快取內時下一個微任務就結束。
    setBusy(true);

    const isCurrent = (): boolean =>
      mounted.current
      && token === generation.current
      && currentViewer.current.uid === uid;

    try {
      const value = await readProfile(uid);
      if (!isCurrent()) return false;
      if (!allowed()) {
        deny();
        return false;
      }

      if (value.editors.needsFirstLogin(value.profile)) {
        toast.show({
          message: lt('請先完成個人資料，再建立活動。', '請先完成個人資料，再建立活動。'),
        });
        setEditorOpen(true);
        return false;
      }
      if (next === null) {
        setPreset(null);
        setSheetOpen(true);
      } else {
        if (!allowed()) {
          deny();
          return false;
        }
        setPreset(next);
        // 社團詳情直接開表單，沒有分類彈窗；值留 ''，表單裡仍可選。
        setIntensity('');
        setFormOpen(true);
      }
      return true;
    } catch {
      if (!isCurrent()) return false;
      // ASSUMPTION: 無法確認完整度時不放行，沿用 A 的建立功能載入失敗文案。
      toast.show({
        message: lt('活動建立功能載入失敗，請稍後再試', '活動建立功能載入失敗，請稍後再試'),
      });
      return false;
    } finally {
      if (isCurrent()) {
        clickBusy.current = false;
        setBusy(false);
      }
    }
  }

  const onClick = (): Promise<boolean> => start(null);
  const onClickCustom = (p: EventFormPreset): void => void start(p);

  function afterProfileSaved(): void {
    const uid = currentViewer.current.uid;
    if (!uid || !mounted.current) return;
    const token = generation.current;
    setEditorOpen(false);
    cached.current = null;

    // 照 A _refreshActivityCreateButton：成功重讀後解鎖，不自動開表單。
    readProfile(uid, true).catch(() => {
      if (
        !mounted.current
        || token !== generation.current
        || currentViewer.current.uid !== uid
      ) return;
      toast.show({
        message: lt('活動建立功能載入失敗，請稍後再試', '活動建立功能載入失敗，請稍後再試'),
      });
    });
  }

  let overlays: JSX.Element | null = null;
  if (editorOpen && current) {
    const Editor = current.editors.FirstLoginEditor;
    overlays = (
      <Editor
        key={current.uid}
        uid={current.uid}
        profile={current.profile}
        onClose={() => setEditorOpen(false)}
        onSaved={afterProfileSaved}
      />
    );
  } else if (sheetOpen) {
    overlays = (
      <CreateEventTypeSheet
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
  } else if (intensitySheetOpen) {
    overlays = (
      <IntensityPickSheet
        open
        onClose={() => setIntensitySheetOpen(false)}
        onPick={(level) => {
          if (!mounted.current) return;
          if (!allowed()) {
            deny();
            return;
          }
          setIntensity(level);
          setFormOpen(true);
        }}
      />
    );
  }

  return {
    canCreate,
    profileLocked,
    busy,
    buttonProps: profileLocked
      ? {
          lockedClass: 'activity-create-profile-locked',
          'aria-disabled': 'true',
          'data-profile-incomplete': '1',
          title: lt('請先完成個人資料，再建立活動', '請先完成個人資料，再建立活動'),
        }
      // 照 A _refreshActivityCreateButton：未鎖定時 aria-disabled='false'（Gemini 審 P3）。
      : { lockedClass: '', 'aria-disabled': 'false' },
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
