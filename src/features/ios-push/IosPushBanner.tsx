// 個人頁推播頁籤最上方：這支手機還沒開，或被系統封鎖時的橫幅。
import './ios-push.css';
import type { JSX } from 'preact';
import { useEffect } from 'preact/hooks';

import { Bell, BusyLabel } from './parts';
import { useIosPush } from './useIosPush';

export interface IosPushBannerProps {
  uid: string;
  /** 這支手機的 App 通知是否已開啟（給「每日新活動」等依賴裝置的列）。 */
  onChange?: (on: boolean) => void;
}

export default function IosPushBanner({ uid, onChange }: IosPushBannerProps): JSX.Element | null {
  const { view, busy, t, enable, settings } = useIosPush(uid);
  const on = view === 'on';
  useEffect(() => { onChange?.(on); }, [on, onChange]);
  if (view !== 'off' && view !== 'blocked') return null;
  const blocked = view === 'blocked';
  return (
    <section class="ios-push-banner wp-block" data-state={view}>
      <div class="ios-push-head">
        <span class="ios-push-ico"><Bell size={24} /></span>
        <div class="ios-push-text">
          <div class="ios-push-title">{t('title')}</div>
          <div class="ios-push-sub">{t('scope')}</div>
          <div class="ios-push-sub">{t('webStops')}</div>
        </div>
        {blocked && <span class="ios-push-tag">{t('blocked')}</span>}
        {!blocked && (
          <button type="button" class="ios-push-open" disabled={busy} aria-busy={busy} onClick={() => { void enable(); }}>
            <BusyLabel busy={busy} label={t('open')} />
          </button>
        )}
      </div>
      {blocked && (
        <div class="ios-push-step">
          <span>{t('blockedStep')}</span>
          <button type="button" class="ios-push-open" onClick={() => { void settings(); }}>{t('settings')}</button>
        </div>
      )}
    </section>
  );
}
