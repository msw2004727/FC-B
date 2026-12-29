// 廣告成效的畫面（資料與期間列由外面給）：漏斗一張卡、比較一張卡。
import '../ops-dashboard/ops-dashboard.css';
import './promo-results.css';
import type { ComponentChildren, JSX } from 'preact';
import { useState } from 'preact/hooks';

import { PageSpinner } from '@/ui/PageSpinner';

import { promoT as t } from './promo-strings';
import { promoRows, GROUPS, shareOf, shareText, STEPS, type PromoGroup, type PromoNames, type PromoWindow } from './promo-view';

const show = (v: number): string => (v < 0 ? t('few') : v.toLocaleString('en-US'));
/** 有數字就看得到一小段，不會畫成空的。 */
const Bar = ({ ratio }: { ratio: number }): JSX.Element => (
  <span class="pr-bar" aria-hidden="true"><i style={{ width: `${ratio > 0 ? Math.max(1, ratio * 100) : 0}%` }} /></span>
);

function Funnel({ total }: { total: PromoWindow['total'] }): JSX.Element {
  const visits = total[0];
  return (
    <section class="od-card pr-card">
      <div class="pr-head"><h3>{t('funnel')}</h3><span>{t('ofVisit')}</span></div>
      <ol class="pr-steps">
        {STEPS.map((step, i) => (
          <li key={step}>
            <span class="pr-step">{t(`step.${step}`)}</span>
            <b class="pr-count">{show(total[i]!)}</b>
            <span class="pr-share">{shareText(shareOf(total[i]!, visits))}</span>
            <Bar ratio={visits > 0 ? Math.min(1, Math.max(0, total[i]!) / visits) : 0} />
          </li>
        ))}
      </ol>
      <p class="pr-scope">{t('scope')}</p>
    </section>
  );
}

function Compare({ w, names, initial }: { w: PromoWindow; names: PromoNames; initial: PromoGroup }): JSX.Element {
  const [group, setGroup] = useState<PromoGroup>(initial);
  const rows = promoRows(w, group, names, t('other'));
  const top = Math.max(0, ...rows.map((row) => row.rate ?? 0));
  return (
    <section class="od-card pr-card">
      <div class="pr-head"><h3>{t('compare')}</h3><span>{t('rate')}</span></div>
      <div class="bd-seg pr-group" role="group" aria-label={t('compare')}>
        {GROUPS.map((key) => (
          <button key={key} type="button" aria-pressed={group === key} onClick={() => setGroup(key)}>{t(`group.${key}`)}</button>
        ))}
      </div>
      <ul class="pr-rows">
        {rows.map((row) => (
          <li key={row.key} data-best={row.best ? '1' : undefined}>
            <div class="pr-name">
              <b>{row.name}</b>
              {row.note && <span>{row.note}</span>}
              {row.best && <em>{t('best')}</em>}
            </div>
            <span class="pr-rate">{shareText(row.rate)}</span>
            <Bar ratio={top > 0 && row.rate !== null ? row.rate / top : 0} />
            <dl>
              {STEPS.map((step, i) => <div key={step}><dt>{t(`col.${step}`)}</dt><dd>{show(row.counts[i]!)}</dd></div>)}
            </dl>
          </li>
        ))}
      </ul>
    </section>
  );
}

export interface PromoViewProps {
  /** undefined＝讀取中；null＝還沒有資料。 */
  window: PromoWindow | null | undefined;
  failed: boolean;
  onRetry: () => void;
  names: PromoNames;
  /** 統計到哪一天；空字串不顯示。 */
  asOf: string;
  /** 還沒開始統計時，哪一天開始（YYYY-MM-DD）。 */
  firstDay?: string;
  initialGroup?: PromoGroup;
  rangeBar: ComponentChildren;
}

export function PromoView({ window: w, failed, onRetry, names, asOf, firstDay, initialGroup = 'creative', rangeBar }: PromoViewProps): JSX.Element {
  const gaps = w ? w.days - w.curDays : 0;
  let body: JSX.Element;
  if (failed) {
    body = (
      <div class="od-card od-failed" role="alert">
        <span>{t('readFailed')}</span>
        <button type="button" class="od-btn pr-retry" onClick={onRetry}>{t('retry')}</button>
      </div>
    );
  } else if (w === undefined) body = <PageSpinner />;
  else if (w === null || w.total[0] === 0) {
    const [, month, day] = (firstDay ?? '').split('-');
    body = (
      <div class="od-card pr-empty">
        {month && day ? t('startsOn', { month: String(+month), day: String(+day) }) : t(w?.curDays === 0 ? 'noData' : 'empty')}
      </div>
    );
  }
  else body = <><Funnel total={w.total} /><Compare w={w} names={names} initial={initialGroup} /></>;
  return (
    <div class="pr-board">
      {asOf && (
        <div class="od-updated pr-asof">
          <span>{t('asOf', { date: asOf.replace(/-/g, '/') })}</span>
          {!failed && gaps > 0 && w!.curDays > 0 && <span>{t('gaps', { count: String(gaps) })}</span>}
        </div>
      )}
      {rangeBar}
      {body}
    </div>
  );
}
