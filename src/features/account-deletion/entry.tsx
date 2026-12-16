// 「我的 → 資料」最下方的刪除帳號入口（profile chunk 用；不載入申請頁本體與功能字典）。
// 顯示條件：前端總開關開啟，或本人已有申請（users.accountDeletionPending）——關閉期間已申請的人仍要能看狀態、撤回。
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { useT } from '@/i18n/i18n';
import { Button } from '@/ui/Button';
import './components/entry.css';

export const ACCOUNT_DELETION_PATH = '/account/delete';

let enabledPromise: Promise<boolean> | null = null;

/**
 * 前端總開關（public/runtime-config.json 的 accountDeletion）；讀不到當關閉。
 * 只快取讀成功的結果：暫時斷網或伺服器錯誤不快取，下次進個人頁再讀（顧問 §3.1881 F1）。
 */
export function isAccountDeletionEnabled(): Promise<boolean> {
  if (!enabledPromise) {
    const run = readFlag();
    enabledPromise = run.then((r) => r.value);
    const cached = enabledPromise;
    void run.then((r) => {
      if (!r.ok && enabledPromise === cached) enabledPromise = null;
    });
  }
  return enabledPromise;
}

async function readFlag(): Promise<{ ok: boolean; value: boolean }> {
  try {
    const res = await fetch('/runtime-config.json', { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) return { ok: false, value: false };
    const json = (await res.json()) as { accountDeletion?: unknown };
    return { ok: true, value: json?.accountDeletion === true };
  } catch {
    return { ok: false, value: false };
  }
}

export function _resetAccountDeletionEnabledForTest(): void {
  enabledPromise = null;
}

export function shouldShowDeletionEntry(enabled: boolean, pending: unknown): boolean {
  return enabled || pending === true;
}

export function DeletionEntry({ pending, onOpen }: { pending: unknown; onOpen: () => void }): JSX.Element | null {
  const t = useT();
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let alive = true;
    void isAccountDeletionEnabled().then((v) => {
      if (alive) setEnabled(v);
    });
    return () => {
      alive = false;
    };
  }, []);
  if (!shouldShowDeletionEntry(enabled, pending)) return null;
  return (
    // 站長 12-15：「刪除帳號」取代原本「帳號」卡的位置，按鈕矮、置中。
    // 用共用 Button sm：視覺 32px、觸控盒 44px（button.css .ui-button--sm::before inset-block 6px）。
    <div class="ad-entry">
      <Button variant="danger" size="sm" onClick={onOpen}>{t('profile.dataTab.deleteAccount')}</Button>
    </div>
  );
}
