// 頁面用的入口。沒有 App 功能通道（瀏覽器、LINE、Android、舊版 App）就不畫、不下載；
// 有通道但 App 沒有 push 功能也不下載畫面。載入失敗只是不顯示，不影響頁面。
import type { ComponentType, JSX } from 'preact';
import { lazy, Suspense } from 'preact/compat';

import type { AppWindow } from '@/features/ios-app/types';

import type { IosPushBannerProps } from './IosPushBanner';
import type { IosPushPromptProps } from './IosPushPrompt';

const hasChannel = (): boolean => Boolean((window as AppWindow).webkit?.messageHandlers?.toosterxApp);
const hasPush = async (): Promise<boolean> => (await import('@/features/ios-app/bridge')).appHas('push');

function slot<P extends { uid: string }>(load: () => Promise<{ default: ComponentType<P> }>): (props: P) => JSX.Element | null {
  const none = { default: (() => null) as ComponentType<P> };
  const Part = lazy(async () => {
    try {
      return (await hasPush()) ? await load() : none;
    } catch {
      return none;
    }
  }) as unknown as ComponentType<P>;
  return (props) => (hasChannel() && props.uid ? <Suspense fallback={null}><Part {...props} /></Suspense> : null);
}

export const IosPushPromptSlot = slot<IosPushPromptProps>(() => import('./IosPushPrompt'));
export const IosPushBannerSlot = slot<IosPushBannerProps>(() => import('./IosPushBanner'));
export const IosPushDeviceSlot = slot<{ uid: string }>(() => import('./IosPushDevice'));

/** 報名成功後會不會出現「開啟手機通知」；會的話就不再跳綁定 LINE 的視窗，避免同時兩個要求。 */
export async function willAskIosPush(uid: string): Promise<boolean> {
  try {
    if (!hasChannel() || !(await hasPush())) return false;
    const state = await import('./state');
    await state.wantIosPush(uid);
    return state.iosPushAskable(uid);
  } catch {
    return false;
  }
}
