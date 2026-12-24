import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useLegacyT } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';
import { tally } from '@/core/tally';
import type { ViewerView } from '@/features/profile/data/viewer';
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

export function useCreateEventEntry(viewer: ViewerView): CreateEventEntry {
  const lt = useLegacyT();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [preset, setPreset] = useState<EventFormPreset | null>(null);
  const [intensitySheetOpen, setIntensitySheetOpen] = useState(false);
  const [intensity, setIntensity] = useState<IntensityChoice>('');
  const [busy, setBusy] = useState(false);

  const mounted = useRef(false);
  const generation = useRef(0);
  const clickBusy = useRef(false);
  const currentViewer = useRef(viewer);
  currentViewer.current = viewer;

  const ctx = createEventContextFromViewer(viewer);
  const canCreate = ctx !== null && canCreateEvent(ctx);

  useEventFormSession(formOpen);

  useEffect(() => (canCreate ? scheduleCreateEventSheetsPrefetch() : undefined), [canCreate]);

  useLayoutEffect(() => {
    mounted.current = true;
    generation.current += 1;
    clickBusy.current = false;
    setSheetOpen(false);
    setIntensitySheetOpen(false);
    setIntensity('');
    setFormOpen(false);
    setPreset(null);
    setBusy(false);

    return () => {
      mounted.current = false;
      generation.current += 1;
      clickBusy.current = false;
      setPreset(null);
      setIntensitySheetOpen(false);
      setIntensity('');
    };
  }, [viewer.uid]);

  function allowed(): boolean {
    const latest = createEventContextFromViewer(currentViewer.current);
    return latest !== null && canCreateEvent(latest);
  }

  function deny(): void {
    toast.show({
      message: lt('權限不足：需要建立活動權限', '權限不足：需要建立活動權限'),
    });
  }

  /** 回傳是否開出了下一步（類型選擇或表單）。 */
  async function start(next: EventFormPreset | null): Promise<boolean> {
    if (!mounted.current || clickBusy.current) return false;
    tally('fl_create_event_1');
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
            if (isCurrent()) {
              toast.show({
                message: lt('活動建立功能載入失敗，請稍後再試', '活動建立功能載入失敗，請稍後再試'),
              });
            }
            return false;
          }
          if (!isCurrent()) return false;
        }
        setPreset(null);
        setSheetOpen(true);
      } else {
        setPreset(next);
        // 社團詳情直接開表單，沒有分類彈窗；值留 ''，表單裡仍可選。
        setIntensity('');
        setFormOpen(true);
        tally('fl_create_event_2');
      }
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
