import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

/**
 * 11-06 個人頁改版（站長選定預覽「① 極簡線條、7 個圖示」）：
 * 原本一張張收折標題卡，改成「細線圖示列＋單一展開區」。
 * - 一次只開一個；點另一個直接換、再點同一個收合、Esc 收合並把焦點還給按鈕。
 * - 區塊第一次展開才掛載（沿用 M-170「展開才渲染」，不因收合多讀資料）；打開過的區塊切走後保持掛載、
 *   用 hidden 藏起來，寫入中的流程（onSaved／reload）與編輯草稿不會因切換而中斷或遺失（審查 P2-1～P2-3、P3-1）。
 *   清單類內容可用 render(active) 的 active 只在展開時畫出清單。
 * - 各區塊內容元件沿用原卡片（embedded 模式），本元件只負責外殼。
 */

export type QuickIconName = 'reg' | 'info' | 'id2' | 'bell' | 'host' | 'mate' | 'apply' | 'shortcut' | 'friends';

export interface QuickItem {
  key: string;
  icon: QuickIconName;
  /** 兩字標籤（只給視覺；讀屏用 ariaLabel）。 */
  label: string;
  /** 全名＋狀態，例如「我的報名，2 筆」「LINE 推播，已綁定」。 */
  ariaLabel: string;
  /** 筆數徽章；0 或未提供不顯示。 */
  badge?: number | null;
  /** 狀態綠點（LINE 推播已綁定）。 */
  dot?: boolean;
  /** 筆數還在讀取：徽章位置畫小旋轉圈（讀完才換成筆數或不畫）。 */
  loading?: boolean;
  /** 伺服器資料還沒到：按了先記住，不展開；變 false 時自動展開按過的那一個。 */
  deferred?: boolean;
  /** active：目前是否為展開中的區塊（切走後仍掛載但隱藏時為 false）。 */
  render: (active: boolean) => ComponentChildren;
  /** 有值時是「直接動作」鈕（例如加到桌面）：點了只呼叫它，不展開區塊；render 不會被呼叫。 */
  action?: () => void;
}

// 24×24 自繪線條圖示（設計預覽 docs/previews/profile-redesign-2026-11-06 的 symbol 原樣搬入）。
const ICONS: Record<QuickIconName, JSX.Element> = {
  reg: (
    <>
      <rect x="5" y="4" width="14" height="17" rx="2" />
      <path d="M9 4V3h6v1" />
      <path d="M8.5 12.5l2.3 2.3 4.7-4.8" />
    </>
  ),
  info: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <circle cx="8.5" cy="11" r="2" />
      <path d="M5.5 16c.6-1.5 1.7-2.2 3-2.2s2.4.7 3 2.2" />
      <path d="M14 10h4M14 14h4" />
    </>
  ),
  id2: (
    <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.5 19.5c.7-3.2 2.8-5 5.5-5s4.8 1.8 5.5 5" />
      <path d="M15 5.5l1.5 1.6L18.5 4l2 3.1 1-1.6" />
      <path d="M15.2 9.5h6" />
    </>
  ),
  bell: (
    <>
      <path d="M6 16V11a6 6 0 0112 0v5l1.5 2h-15z" />
      <path d="M10 20.5a2 2 0 004 0" />
    </>
  ),
  host: (
    <>
      <path d="M5 21V4" />
      <path d="M5 4h11l-2 3.5L16 11H5" />
      <path d="M3 21h6" />
    </>
  ),
  mate: (
    <>
      <circle cx="8" cy="8.5" r="2.8" />
      <circle cx="16.5" cy="9.5" r="2.3" />
      <path d="M2.8 19c.6-3 2.6-4.6 5.2-4.6s4.6 1.6 5.2 4.6" />
      <path d="M14.5 14.6c.6-.2 1.3-.3 2-.3 2.2 0 3.9 1.4 4.5 4.2" />
    </>
  ),
  apply: (
    <>
      <path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" />
      <path d="M12 8.5V12l2.3 1.6" />
    </>
  ),
  // 人像＋勾（好友，站長 12-08 預覽 01 定案 Q1-A／Q2「好友」）。
  friends: (
    <>
      <circle cx="9.5" cy="8" r="3.2" />
      <path d="M3.5 19.5c.7-3.3 2.9-5 6-5 1.4 0 2.6.3 3.6 1" />
      <path d="M14.5 17.2l2.2 2.2 4.3-4.6" />
    </>
  ),
  // 手機外框＋加號（加到手機桌面，站長 12-01 選 5A）。
  shortcut: (
    <>
      <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
      <path d="M12 8.5v6M9 11.5h6M10.5 18.5h3" />
    </>
  ),
};

// Esc 在這些元素內有自己的用途（地區清單收起、彈窗關閉），不收合展開區。
const ESC_IGNORE_SELECTOR =
  'input, select, textarea, [contenteditable="true"], dialog, [role="dialog"], [aria-modal="true"]';

export const QUICK_PANEL_ID = 'profile-quick-panel';

export function ProfileQuickBar({
  items,
  groupLabel,
  initialOpenKey,
  defaultOpenKey,
  onOpenKey,
}: {
  items: readonly QuickItem[];
  groupLabel: string;
  /** 進頁就展開的項目（首頁浮球帶 ?open=line 來開通知；2026-11-26）。不存在的 key 忽略。 */
  initialOpenKey?: string | null;
  /**
   * 沒有 initialOpenKey 時進頁預設展開的項目（站長 12-08：進「我的」預設「推播」）。
   * 項目還是 deferred（伺服器資料沒到）就先等，資料到了才展開；等的期間使用者按了任何項目、或網址指定了項目，就不再自動展開。
   */
  defaultOpenKey?: string | null;
  /**
   * 使用者自己點開某個項目時回報（「我的」頁籤記憶，站長 2026-12-14）。預設展開、網址 ?open= 與收合都不回報（審查 P3-3／P3-4）：
   * 例如「申請」要等資料到才出現，進頁先開了預設「推播」也不會蓋掉記憶。
   */
  onOpenKey?: (key: string) => void;
}): JSX.Element {
  const openable = (key: string | null | undefined): key is string =>
    !!key && items.some((item) => item.key === key && !item.action);
  const initial = openable(initialOpenKey) ? initialOpenKey : null;
  const fallback = !initial && openable(defaultOpenKey) ? defaultOpenKey : null;
  const fallbackDeferred = !!fallback && !!items.find((item) => item.key === fallback)?.deferred;
  const first = initial ?? (fallback && !fallbackDeferred ? fallback : null);
  const [openKey, setOpenKey] = useState<string | null>(first);
  // 打開過的區塊（保持掛載）。
  const [mountedKeys, setMountedKeys] = useState<readonly string[]>(first ? [first] : []);
  const buttonsRef = useRef<Record<string, HTMLButtonElement | null>>({});
  // 預設項目還在等資料（deferred）：記著，資料到了才展開。使用者先按了別的、或網址指定項目時清掉（不搶使用者的選擇）。
  const defaultWaitRef = useRef<string | null>(fallback && fallbackDeferred ? fallback : null);

  const active = items.find((item) => item.key === openKey) ?? null;
  const itemKeys = items.map((item) => item.key).join('|');
  // PROFILE-SPEED：pendingKey 的解除依賴以 key:deferred 字串判斷，避免 items 陣列每次 render 都是新的造成重跑。
  const itemKeyDeferrals = items.map((item) => `${item.key}:${item.deferred ? '1' : '0'}`).join('|');
  // PROFILE-SPEED：deferred 項目被按下先記住，fresh 後自動展開按過的那一個。
  const [pendingKey, setPendingKey] = useState<string | null>(null);

  // 同一頁再次帶 ?open=（例如九宮格存檔後「開啟通知」）時展開該項；不存在的 key 忽略。
  useEffect(() => {
    if (!initialOpenKey || !items.some((item) => item.key === initialOpenKey && !item.action)) return;
    defaultWaitRef.current = null;
    setOpenKey(initialOpenKey);
    setMountedKeys((prev) => (prev.includes(initialOpenKey) ? prev : [...prev, initialOpenKey]));
  }, [initialOpenKey]);

  // 項目消失（例如權限被收回）時收合並卸載它；之後再出現也不自動展開（審查 P3-2）。
  useEffect(() => {
    const present = new Set(itemKeys.split('|'));
    if (openKey !== null && !present.has(openKey)) setOpenKey(null);
    setMountedKeys((prev) => {
      const next = prev.filter((key) => present.has(key));
      return next.length === prev.length ? prev : next;
    });
  }, [itemKeys, openKey]);

  // 預設項目的資料到了（deferred 變 false）才展開；這之前已展開別的就不搶、也不掛載預設項目。
  // 寫在 initialOpenKey 那個 effect 之後：同一次提交網址指定項目會先清掉 defaultWaitRef。
  useEffect(() => {
    const key = defaultWaitRef.current;
    if (key === null) return;
    const item = items.find((it) => it.key === key);
    if (!item || item.deferred) return;
    defaultWaitRef.current = null;
    if (openKey !== null) return;
    setOpenKey(key);
    setMountedKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemKeyDeferrals]);

  // PROFILE-SPEED：deferred 項目按了不展開（不改 openKey／mountedKeys），先記在 pendingKey 等 fresh 後再開。
  useEffect(() => {
    if (pendingKey === null) return;
    const item = items.find((it) => it.key === pendingKey);
    if (!item || item.deferred) return;
    setOpenKey((prev) => (prev === pendingKey ? null : pendingKey));
    setMountedKeys((prev) => (prev.includes(pendingKey) ? prev : [...prev, pendingKey]));
    setPendingKey(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemKeyDeferrals]);

  function toggle(key: string): void {
    defaultWaitRef.current = null;
    const item = items.find((it) => it.key === key);
    if (item?.deferred) {
      if (openKey !== key) onOpenKey?.(key);
      setPendingKey(key);
      return;
    }
    if (openKey !== key) onOpenKey?.(key);
    // PROFILE-SPEED：改按其他項目就取消先前記住的那一個，fresh 後不再跳過去。
    setPendingKey(null);
    setOpenKey((prev) => (prev === key ? null : key));
    setMountedKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
  }

  function handleKeyDown(e: KeyboardEvent): void {
    if (e.key !== 'Escape' || !active || e.defaultPrevented) return;
    const target = e.target as Element | null;
    if (target && typeof target.closest === 'function' && target.closest(ESC_IGNORE_SELECTOR)) return;
    const key = active.key;
    setOpenKey(null);
    buttonsRef.current[key]?.focus();
  }

  return (
    <div class="profile-quick" onKeyDown={handleKeyDown}>
      <div class="profile-quick-sep" role="separator" />
      <div class="profile-quick-bar" role="group" aria-label={groupLabel}>
        <div class="profile-quick-bar-in">
          {items.map((item) => {
            const expanded = active?.key === item.key;
            const badge = typeof item.badge === 'number' && item.badge > 0 ? item.badge : 0;
            // 12-19 站長回報「點了沒反應」：deferred 項目按下（或預設項目在等資料）時徽章位置轉圈，讓人知道在載入。
            const waiting = !!item.deferred && (pendingKey === item.key || defaultWaitRef.current === item.key);
            const loading = !!item.loading || waiting;
            return (
              <button
                key={item.key}
                ref={(el) => {
                  buttonsRef.current[item.key] = el;
                }}
                type="button"
                class={item.action ? 'profile-quick-btn profile-quick-btn--action' : 'profile-quick-btn'}
                id={`profile-quick-btn-${item.key}`}
                data-key={item.key}
                aria-expanded={item.action ? undefined : expanded ? 'true' : 'false'}
                aria-controls={item.action ? undefined : QUICK_PANEL_ID}
                aria-label={item.ariaLabel}
                aria-busy={loading ? 'true' : undefined}
                onClick={() => (item.action ? item.action() : toggle(item.key))}
              >
                <span class="profile-quick-ic">
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    {ICONS[item.icon]}
                  </svg>
                  {loading ? (
                    <span class="profile-quick-badge profile-quick-badge--loading" aria-hidden="true">
                      <span class="profile-quick-spin" />
                    </span>
                  ) : badge > 0 ? (
                    <span class="profile-quick-badge" aria-hidden="true">
                      {badge > 99 ? '99+' : String(badge)}
                    </span>
                  ) : null}
                  {item.dot && <span class="profile-quick-dot" aria-hidden="true" />}
                </span>
                <span class="profile-quick-lb" aria-hidden="true">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>
      <div
        class="profile-quick-panel"
        id={QUICK_PANEL_ID}
        role="region"
        aria-labelledby={active ? `profile-quick-btn-${active.key}` : undefined}
        hidden={!active}
      >
        {items
          .filter((item) => mountedKeys.includes(item.key))
          .map((item) => (
            <div key={item.key} data-key={item.key} hidden={item.key !== active?.key}>
              {item.render(item.key === active?.key)}
            </div>
          ))}
      </div>
    </div>
  );
}
