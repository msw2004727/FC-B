// 左緣私訊書籤（2026-12-11 站長第二版）：登入後每一頁都在（私訊或群組聊天室開著時讓位），點開由左滑出好友／關注／群組。
// 只隨 App 的 lazy 主機載入；書籤本身不讀任何資料（未讀點沿用鈴鐺的數字），名單在抽屜打開時才載入、才讀。
// 第一次使用亮紅點（點過一次記在 localStorage，不寫 Firestore），之後只有未讀私訊才亮。
// 取代第一版：右緣、部分頁面隱藏、捲動時收起。第三版（站長 12-11）：位置凍結，拿掉所有自動收起（含輸入時），
// 只在 1:1／群組聊天室開著時不顯示。抽屜打開時書籤黏在抽屜右緣一起滑出（像抽屜把手），再點一次＝收合。
import type { ComponentType, JSX } from 'preact';
import { Suspense, lazy } from 'preact/compat';
import { useCallback, useEffect, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';

import { FRIENDS_ENABLED, PM_CHAT_ENABLED } from '@/core/hidden-features';
import { useLegacyT } from '@/i18n/i18n';

import { useInboxBadgeCounts } from '../data/inbox-badge';
import { setPmChatApi } from '../data/pm-chat-api';
import { usePmDialogTarget } from '../components/pm-dialog-store';
import { usePmGroupTarget } from '../components/pm-group-store';
import './dm-dock.css';

// 抽屜模組在書籤顯示「之前」就先載好（閒置時預載），書籤等它到了才出現，並把抽屜先以收合狀態掛著：
// 站長 12-11 測試站回報「剛刷新後書籤會比抽屜還快，之後才會好」——原本抽屜 chunk 第一次點才下載、到了才以「已打開」狀態掛上，
// 沒有滑入動畫；書籤卻一點就開始 .3s 平移，於是書籤先跑、抽屜晚一拍才跳出來（chunk 進快取後第二次就正常）。
// 預載只下載程式，不讀 Firestore（抽屜的讀取都綁在 open）。
type DrawerComponent = ComponentType<{ uid: string; open: boolean; onClose: () => void }>;
let drawerComponent: DrawerComponent | null = null;
let drawerPromise: Promise<DrawerComponent> | null = null;
function loadDrawer(): Promise<DrawerComponent> {
  if (!drawerPromise) {
    drawerPromise = import('./DmDrawer').then((m) => {
      drawerComponent = m.default as DrawerComponent;
      return drawerComponent;
    });
    drawerPromise.catch(() => {
      drawerPromise = null; // 失敗（離線等）允許下次重試。
    });
  }
  return drawerPromise;
}
function whenIdle(fn: () => void): () => void {
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (w.requestIdleCallback) {
    const id = w.requestIdleCallback(fn, { timeout: 2000 });
    return () => w.cancelIdleCallback?.(id);
  }
  const id = window.setTimeout(fn, 300);
  return () => window.clearTimeout(id);
}
const PmGroupDialog = lazy(() => import('../components/PmGroupDialog'));
export const DM_DOCK_SEEN_KEY = 'tx_dm_dock_seen';

function readSeen(): boolean {
  try {
    return window.localStorage.getItem(DM_DOCK_SEEN_KEY) === '1';
  } catch {
    return true;
  }
}

function markSeen(): void {
  try {
    window.localStorage.setItem(DM_DOCK_SEEN_KEY, '1');
  } catch {
    // 無痕或停用儲存：只是紅點下次還會亮。
  }
}

export function DmDock({ uid }: { uid: string | null }): JSX.Element | null {
  const lt = useLegacyT();
  const { path } = useLocation();
  const dialogTarget = usePmDialogTarget();
  const groupTarget = usePmGroupTarget();
  const { pmUnread } = useInboxBadgeCounts();
  const [open, setOpen] = useState(false);
  const [Drawer, setDrawer] = useState<DrawerComponent | null>(() => drawerComponent);
  const [seen, setSeen] = useState(readSeen);
  const closeDrawer = useCallback(() => setOpen(false), []);

  // 依 uid 掛載 Firestore 版 pm chat api（僅在書籤 lazy chunk 內）；uid 變更重建、登出清掉。
  useEffect(() => {
    if (!PM_CHAT_ENABLED) return undefined;
    if (!uid) {
      setPmChatApi(null);
      return undefined;
    }
    let cancelled = false;
    void (async () => {
      const mod = await import('../data/pm-chat-firestore');
      if (cancelled) return;
      setPmChatApi(mod.createFirestorePmChatApi(uid));
    })().catch((err) => console.warn('[dm-dock] pm chat api init failed', err));
    return () => {
      cancelled = true;
      setPmChatApi(null);
    };
  }, [uid]);

  // 閒置時預載抽屜模組；失敗就在恢復連線時再試。書籤在模組到之前不顯示。
  useEffect(() => {
    if (Drawer || !FRIENDS_ENABLED || !uid) return undefined;
    let alive = true;
    const attempt = (): void => {
      loadDrawer()
        .then((C) => {
          if (alive) setDrawer(() => C);
        })
        .catch((err) => console.warn('[dm-dock] drawer preload failed', err));
    };
    const cancelIdle = whenIdle(attempt);
    window.addEventListener('online', attempt);
    return () => {
      alive = false;
      cancelIdle();
      window.removeEventListener('online', attempt);
    };
  }, [Drawer, uid]);

  // 換頁或打開聊天室時收起抽屜。
  useEffect(() => {
    setOpen(false);
  }, [path, uid]);
  useEffect(() => {
    if (dialogTarget || groupTarget) setOpen(false);
  }, [dialogTarget, groupTarget]);

  if (!FRIENDS_ENABLED || !uid) return null;
  const chatOpen = !!dialogTarget || !!groupTarget;
  const dot = !seen || pmUnread > 0;

  return (
    <>
      {!chatOpen && Drawer && (
        <button
          type="button"
          class={`dm-dock-tab${open ? ' is-open' : ''}`}
          aria-label={lt('好友與私訊', '好友與私訊')}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => {
            if (open) {
              setOpen(false);
              return;
            }
            if (!seen) {
              markSeen();
              setSeen(true);
            }
            setOpen(true);
          }}
        >
          {/* 外形（站長 12-11 手繪）：貼左緣的弧形梯形分頁——上下肩部內凹弧線從邊緣長出，外側是垂直直邊、上下圓角。 */}
          <svg class="dm-dock-shape" viewBox="0 0 26 88" preserveAspectRatio="none" aria-hidden="true" focusable="false">
            <defs>
              <linearGradient id="dm-dock-glass" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" class="dm-dock-stop-a" />
                <stop offset="1" class="dm-dock-stop-b" />
              </linearGradient>
            </defs>
            <path d="M0 0C0 7 3 9.5 7.5 11L19 15.6Q26 18.4 26 25V63Q26 69.6 19 72.4L7.5 77C3 78.5 0 81 0 88Z" />
          </svg>
          {/* 兩個人（好友）：沿用私訊群組同一個兩人圖示（細線、肩線收斂），刻意和底部導覽「俱樂部」那顆（粗線、開口弧）區分。 */}
          <svg class="dm-dock-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <circle cx="9" cy="9" r="3.2" />
            <path d="M3.5 18.5c.6-3 2.8-4.6 5.5-4.6s4.9 1.6 5.5 4.6" />
            <circle cx="16.6" cy="8.2" r="2.5" />
            <path d="M15.4 13.2c2.6-.3 4.6 1.2 5.1 4" />
          </svg>
          {dot && <span class="dm-dock-dot" aria-hidden="true" />}
        </button>
      )}
      {Drawer && !chatOpen && <Drawer uid={uid} open={open} onClose={closeDrawer} />}
      {groupTarget && (
        <Suspense fallback={null}>
          <PmGroupDialog />
        </Suspense>
      )}
    </>
  );
}

export default DmDock;
