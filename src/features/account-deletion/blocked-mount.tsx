// 登入被擋（ACCOUNT_DELETION_IN_PROGRESS）時由 auth.ts 動態載入並掛上整頁說明；App 不持有任何狀態，
// 入口不帶這段程式（顧問 §3.1881 F2）。同時只掛一個，按「回首頁」卸載。
import { render } from 'preact';
import DeletionBlockedOverlay from './components/BlockedOverlay';

let host: HTMLDivElement | null = null;

export function mountDeletionBlocked(): void {
  if (host || typeof document === 'undefined') return;
  const el = document.createElement('div');
  el.id = 'account-deletion-blocked';
  document.body.appendChild(el);
  host = el;
  const close = (): void => {
    render(null, el);
    el.remove();
    if (host === el) host = null;
  };
  render(<DeletionBlockedOverlay onClose={close} />, el);
}
