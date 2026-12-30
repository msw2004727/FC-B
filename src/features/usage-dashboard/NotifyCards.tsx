// 使用分析的「通知」分頁與「失敗」分頁的文字被擋。-1＝少於 5；null＝還沒有資料。
import '../ops-dashboard/board/board.css';
import type { JSX } from 'preact';

import { boardT as t } from '../ops-dashboard/board/board-strings';
import { ratio, shown } from '../ops-dashboard/board/InsightCards';

export const WEB_KINDS = ['android', 'desktop', 'ios_pwa', 'other'] as const;
export type WebDevices = Record<(typeof WEB_KINDS)[number], number>;
export interface Delivery { sent: number; accepted: number }
export interface NotifyStats {
  /** 目前登記中的裝置，不跟期間走；沿用現況不遮罩。網頁與 iPhone App 可能是同一支手機，不相加。 */
  web: WebDevices | null;
  iosApp: number | null;
  /** 整個 null＝還沒有資料；只有一邊 null＝那一邊沒有。 */
  delivery: { web: Delivery | null; iosApp: Delivery | null } | null;
  switches: { on: number; off: number } | null;
}
export const TEXT_KINDS = ['event', 'team', 'comment', 'reply', 'nickname', 'message'] as const;
export type TextBlocked = Record<(typeof TEXT_KINDS)[number], number>;

const orDash = (n: number | null): string => (n === null ? '—' : shown(n));

function Devices({ web, iosApp }: Pick<NotifyStats, 'web' | 'iosApp'>): JSX.Element {
  const kinds = WEB_KINDS.map((key) => ({ key, count: web?.[key] ?? null }));
  const total = web ? WEB_KINDS.reduce((sum, key) => sum + web[key], 0) : null;
  return (
    <section class="od-card bd-card" data-board="devices">
      <div class="bd-head"><h3>{t('devices')}</h3></div>
      <div class="bd-device">
        <div><span>{t('web')}</span><b class="bd-big">{orDash(total)}</b></div>
        {total !== null && total > 0 && (
          <div class="od-push-bar" aria-hidden="true">
            {kinds.filter((k) => k.count).map((k) => <span key={k.key} class="od-push-seg" data-seg={k.key} style={{ flexGrow: k.count ?? 0 }} />)}
          </div>
        )}
        <ul class="bd-legend">
          {kinds.map((k) => <li key={k.key}><i data-seg={k.key} aria-hidden="true" /><span>{t(`web.${k.key}`)}</span><b>{orDash(k.count)}</b></li>)}
        </ul>
      </div>
      <div class="bd-device"><div><span>{t('iosApp')}</span><b class="bd-big">{orDash(iosApp)}</b></div></div>
    </section>
  );
}

function DeliveryTable({ delivery }: { delivery: NotifyStats['delivery'] }): JSX.Element {
  if (!delivery) return <section class="od-card bd-card" data-board="delivery"><div class="bd-head"><h3>{t('delivered')}</h3></div><p class="bd-empty">{t('notEnough')}</p></section>;
  return (
    <section class="od-card bd-card" data-board="delivery">
      <table class="bd-table">
        <thead><tr><th scope="col">{t('delivered')}</th><th scope="col">{t('sent')}</th><th scope="col">{t('accepted')}</th><th scope="col">{t('rate')}</th></tr></thead>
        <tbody>
          {(['web', 'iosApp'] as const).map((key) => {
            const side = delivery[key];
            const pct = side && ratio(side.accepted, side.sent);
            return <tr key={key}><th scope="row">{t(key)}</th><td>{orDash(side && side.sent)}</td><td>{orDash(side && side.accepted)}</td><td>{pct === null ? '—' : `${pct}%`}</td></tr>;
          })}
        </tbody>
      </table>
    </section>
  );
}

function Switches({ switches }: { switches: NotifyStats['switches'] }): JSX.Element {
  return (
    <section class="od-card bd-card" data-board="switches">
      <div class="bd-head"><h3>{t('switches')}</h3></div>
      {switches ? (
        <dl class="bd-lines">
          {(['on', 'off'] as const).map((key) => <div key={key}><dt>{t(key)}</dt><dd class="bd-big">{shown(switches[key])}</dd></div>)}
        </dl>
      ) : <p class="bd-empty">{t('notEnough')}</p>}
    </section>
  );
}

export function NotifyCards({ stats }: { stats: NotifyStats }): JSX.Element {
  return (
    <>
      <Devices web={stats.web} iosApp={stats.iosApp} />
      <div class="bd-pair"><DeliveryTable delivery={stats.delivery} /><Switches switches={stats.switches} /></div>
    </>
  );
}

export function TextBlockedCard({ stats }: { stats: TextBlocked | null }): JSX.Element {
  return (
    <section class="od-card bd-card" data-board="text">
      <div class="bd-head"><h3>{t('textBlocked')}</h3></div>
      {stats ? (
        <ul class="bd-cells">{TEXT_KINDS.map((key) => <li key={key}><span>{t(`text.${key}`)}</span><b>{shown(stats[key])}</b></li>)}</ul>
      ) : <p class="bd-empty">{t('notEnough')}</p>}
    </section>
  );
}
