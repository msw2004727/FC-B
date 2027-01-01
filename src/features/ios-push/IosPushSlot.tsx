// 頁面用的入口。沒有 App 功能通道（瀏覽器、LINE、Android、舊版 App）就不畫、不下載；
// 有通道但 App 沒有 push 功能也不下載畫面。載入失敗只是不顯示，不影響頁面。
import type { ComponentType, JSX } from 'preact';
import { lazy, Suspense } from 'preact/compat';
import { useEffect, useState } from 'preact/hooks';

import { useLegacyT } from '@/i18n/i18n';
import type { AppWindow } from '@/features/ios-app/types';

import type { IosPushBannerProps } from './IosPushBanner';
import type { IosPushEventRowProps } from './IosPushEventRow';
import type { IosPushPromptProps } from './IosPushPrompt';
import type { IosPushView } from './state';

export const hasAppChannel = (): boolean => Boolean((window as AppWindow).webkit?.messageHandlers?.toosterxApp);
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
  return (props) => (hasAppChannel() && props.uid ? <Suspense fallback={null}><Part {...props} /></Suspense> : null);
}

export const IosPushPromptSlot = slot<IosPushPromptProps>(() => import('./IosPushPrompt'));
export const IosPushBannerSlot = slot<IosPushBannerProps>(() => import('./IosPushBanner'));
export const IosPushEventRowSlot = slot<IosPushEventRowProps>(() => import('./IosPushEventRow'));

type LatestCellProps = import('./IosLatestCell').IosLatestCellProps;

export function IosLatestCellSlot({
  uid,
  ...props
}: LatestCellProps & { uid: string }): JSX.Element {
  const [Cell, setCell] = useState<ComponentType<LatestCellProps> | 'failed' | null>(null);

  useEffect(() => {
    if (!uid || !hasAppChannel()) return undefined;

    let alive = true;
    void (async () => {
      try {
        if (!(await hasPush())) {
          if (alive) setCell('failed');
          return;
        }
        if (!alive) return;

        const part = await import('./IosLatestCell');
        if (alive) setCell(() => part.default);
      } catch {
        if (alive) setCell('failed');
      }
    })();

    return () => { alive = false; };
  }, [uid]);

  if (!uid || !hasAppChannel() || Cell === 'failed') return props.missing;
  if (!Cell) return <span class="pn-cell-wait" aria-busy="true" />;

  return <Cell {...props} />;
}
export const IosPushStopNoteSlot = slot<{ uid: string }>(() => import('./IosPushStopNote'));
export const IosPushDeviceSlot = slot<{ uid: string }>(() => import('./IosPushDevice'));

/** 「?」說明在 App 內的版本。字典還沒到先空著，載入失敗就說失敗，不退回瀏覽器用的說明。 */
export function IosPushInfoSlot({ uid }: { uid: string }): JSX.Element {
  const lt = useLegacyT();
  const [Info, setInfo] = useState<ComponentType<{ uid: string }> | 'failed' | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const [part, text] = await Promise.all([import('./IosPushInfo'), import('./i18n')]);
        await text.iosPushText('title');
        if (alive) setInfo(() => part.default);
      } catch {
        if (alive) setInfo('failed');
      }
    })();
    return () => { alive = false; };
  }, []);
  if (Info === 'failed') return <>{lt('載入失敗，請稍後再試', '載入失敗，請稍後再試')}</>;
  return Info ? <Info uid={uid} /> : <span aria-busy="true" />;
}

/** 上次看到的狀態，只留在記憶體：再進頁面時頁籤直接在原位，不會晚一步才擠出來。 */
let last: { uid: string; view: IosPushView } | null = null;

/** 頁面要不要畫入口（頁籤、按鈕）用；uid 給 null 就不問。不能用或還不知道都是 hidden。 */
export function useIosPushView(uid: string | null): IosPushView {
  const [seen, setSeen] = useState(last);
  useEffect(() => {
    if (!uid || !hasAppChannel()) return undefined;
    let alive = true;
    let stop: (() => void) | undefined;
    void (async () => {
      try {
        if (!(await hasPush())) return;
        const state = await import('./state');
        if (!alive) return;
        const read = (): void => {
          last = { uid, view: state.iosPushView(uid) };
          setSeen(last);
        };
        stop = state.subscribeIosPush(read);
        await state.wantIosPush(uid);
        if (!alive) return;
        read();
        // 先備好頁籤內容，打開時不會一塊一塊出現
        if (last?.view !== 'hidden') void Promise.all([import('./IosPushBanner'), import('./IosPushEventRow'), import('./IosPushStopNote'), import('./IosPushInfo')]).catch(() => undefined);
      } catch {
        // 載入失敗：當成不能用
      }
    })();
    return () => { alive = false; stop?.(); };
  }, [uid]);
  return uid && seen?.uid === uid ? seen.view : 'hidden';
}

/** 報名成功後會不會出現「開啟手機通知」；會的話就不再跳綁定 LINE 的視窗，避免同時兩個要求。 */
export async function willAskIosPush(uid: string): Promise<boolean> {
  try {
    if (!hasAppChannel() || !(await hasPush())) return false;
    const state = await import('./state');
    await state.wantIosPush(uid);
    return state.iosPushAskable(uid);
  } catch {
    return false;
  }
}
