// 手機通知開著的人才問新版說明；還不知道通知開沒開時不畫。
import type { JSX } from 'preact';

import { useIosPushView } from '@/features/ios-push/IosPushSlot';

import { isIosLatestAsking } from './consent';
import { IosLatestAsk } from './IosConsentDialogs';

export function IosLatestGate({ uid, onRead, onLater, onClose }: {
  uid: string;
  onRead: () => void;
  onLater: () => void;
  onClose: () => void;
}): JSX.Element | null {
  const view = useIosPushView(uid);
  return view === 'on' || isIosLatestAsking() ? <IosLatestAsk onRead={onRead} onLater={onLater} onClose={onClose} /> : null;
}
