// 兩個畫面共用：訂閱狀態，加上開啟、關閉與結果提示。
import { useEffect, useState } from 'preact/hooks';

import { appConfirm } from '@/ui/AppConfirm';
import { toast } from '@/ui/Toast';

import { useIosPushT } from './i18n';
import {
  disableIosPush, enableIosPush, iosPushAskable, iosPushBusy, iosPushView, openIosPushSettings, subscribeIosPush,
  wantIosPush, type IosPushView,
} from './state';

export interface IosPushControls {
  view: IosPushView;
  askable: boolean;
  busy: boolean;
  t: ReturnType<typeof useIosPushT>;
  enable: () => Promise<void>;
  disable: () => Promise<void>;
  settings: () => Promise<void>;
}

export function useIosPush(uid: string): IosPushControls {
  const t = useIosPushT();
  const [, redraw] = useState(0);
  useEffect(() => {
    const stop = subscribeIosPush(() => redraw((v) => v + 1));
    void wantIosPush(uid);
    return stop;
  }, [uid]);

  const say = (key: Parameters<typeof t>[0], failed = false): void => {
    toast.show({ message: t(key), ...(failed ? { tone: 'error' as const } : {}) });
  };

  return {
    view: iosPushView(uid),
    askable: iosPushAskable(uid),
    busy: iosPushBusy(),
    t,
    enable: async () => {
      if (iosPushBusy()) return;
      const result = await enableIosPush(uid);
      if (result === 'on') say('toastOn');
      else if (result === 'failed') say('toastFailed', true);
    },
    disable: async () => {
      if (iosPushBusy() || !(await appConfirm(t('confirmOff'), { danger: false }))) return;
      const result = await disableIosPush(uid);
      if (result === 'off') say('toastOff');
      else if (result === 'failed') say('toastOffFailed', true);
    },
    settings: async () => { await openIosPushSettings(uid); },
  };
}
