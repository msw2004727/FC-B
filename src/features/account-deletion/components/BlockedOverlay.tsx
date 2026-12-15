// 登入被擋（createCustomToken 回 ACCOUNT_DELETION_IN_PROGRESS）時蓋在全站上的說明（App 只在收到事件後才載入）。
// 伺服器只在刪除「開始執行」時停用 Auth 帳號（FC functions/account-deletion-admin.js），此時 canWithdraw 為 false，
// 所以這裡不放撤回入口；冷靜期內帳號沒有停用，照常登入、在申請頁撤回。
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { ensureFeatureLocale } from '@/i18n/i18n';
import { DeletionBlockedView } from './DeletionScreens';

export default function DeletionBlockedOverlay({ onClose }: { onClose: () => void }): JSX.Element | null {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    void ensureFeatureLocale('account-deletion')
      .catch(() => false)
      .then(() => {
        if (alive) setReady(true);
      });
    return () => {
      alive = false;
    };
  }, []);
  if (!ready) return null;
  return (
    <div class="ad-blocked-layer" role="dialog" aria-modal="true">
      <DeletionBlockedView onHome={onClose} />
    </div>
  );
}
