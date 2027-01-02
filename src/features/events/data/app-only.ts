import { isAndroidApp, isIosApp } from '@/core/android-app';

/** 僅供網頁呈現。沿用雙端外殼辨識，不改報名資格或 API。 */
export function maskAppOnly(event: { appOnly?: boolean }): boolean {
  return event.appOnly === true && !isIosApp() && !isAndroidApp();
}
