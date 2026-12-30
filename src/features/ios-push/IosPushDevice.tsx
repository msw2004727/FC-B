// 個人頁「通知方式」卡裡的「這台裝置」：已開啟時才有。放在卡片（.pn-card）的第一列。
import './ios-push.css';
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';

import { Bell } from './parts';
import { useIosPush } from './useIosPush';

export default function IosPushDevice({ uid }: { uid: string }): JSX.Element | null {
  const { view, busy, t, disable } = useIosPush(uid);
  const [more, setMore] = useState(false);
  if (view !== 'on') return null;
  return (
    <>
      <div class="ios-push-device wp-block">
        <span class="ios-push-ico"><Bell size={18} /></span>
        <div class="ios-push-text">
          <div class="ios-push-title">{t('device')}</div>
          <div class="ios-push-sub">{t('webStopped')}</div>
        </div>
        <span class="ios-push-on">{t(busy ? 'loading' : 'on')}</span>
        <button type="button" class="ios-push-more" aria-expanded={more} aria-label={t('more')} onClick={() => setMore((v) => !v)}>⋯</button>
      </div>
      {more && (
        <div class="ios-push-detail">
          <button type="button" class="ios-push-off" disabled={busy} onClick={() => { void disable(); }}>{t('off')}</button>
        </div>
      )}
    </>
  );
}
