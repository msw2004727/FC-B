// 點手機通知時 App 請網站換頁（橋接契約 openNotification）。App 叫到才下載。
// 正在填寫、開著彈窗或登入中不換頁，只提示；換頁用 bridge.ts 傳進來的站內換頁。

import { mustDeferReload } from '@/core/leaving';
import { toast } from '@/ui/Toast';

import { iosPushText } from './i18n';

/** 與後端、App 相同的三種；其他一律當首頁。 */
const ALLOWED = /^\/(?:inbox|events\/[A-Za-z0-9_-]{1,120})?$/;

export async function openNotification(
  path: unknown,
  hold: unknown,
  go: (path: string) => boolean,
): Promise<{ ok: true } | { ok: false; reason: 'busy' }> {
  const safe = async (): Promise<boolean> => (await import('@/features/profile/web-push/boot')).isSafeToRouteForPush();
  // 等待之後才看 mustDeferReload，避免下載途中開始填寫
  if (hold !== true && (await safe()) && !mustDeferReload()) {
    go(typeof path === 'string' && ALLOWED.test(path) ? path : '/');
    return { ok: true };
  }
  toast.show({ message: await iosPushText('later') });
  return { ok: false, reason: 'busy' };
}
