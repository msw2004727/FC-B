// 活動頁：報名或候補後，主按鈕下方的「開啟手機通知」。按了才跳系統詢問；開啟或拒絕之後不再出現。
import './ios-push.css';
import type { JSX } from 'preact';

import { Bell, BusyLabel } from './parts';
import { useIosPush } from './useIosPush';

export interface IosPushPromptProps {
  uid: string;
  /** 本人在這場是候補。 */
  waitlisted: boolean;
}

export default function IosPushPrompt({ uid, waitlisted }: IosPushPromptProps): JSX.Element | null {
  const { askable, busy, t, enable } = useIosPush(uid);
  if (!askable) return null;
  return (
    <div class="ios-push-prompt">
      <Bell size={24} />
      <div class="ios-push-text">
        <div class="ios-push-title">{t('title')}</div>
        <div class="ios-push-sub">{t(waitlisted ? 'rowWaitlisted' : 'rowJoined')}</div>
        <div class="ios-push-sub">{t('webStops')}</div>
      </div>
      <button type="button" class="ios-push-open" disabled={busy} aria-busy={busy} onClick={() => { void enable(); }}>
        <BusyLabel busy={busy} label={t('open')} />
      </button>
    </div>
  );
}
