// 報名期間一列：日期＋（尚未開放報名／報名已結束）標籤。賽事詳情資訊卡與賽事規則頁共用。

import type { JSX } from 'preact';
import type { CompetitionsT } from '../i18n';
import { regStateOf } from '../data/division-rules';
import { competitionPhase } from '../data/present';
import type { CompetitionDoc } from '../data/types';
import { formatTaipeiDate, formatTaipeiShort, taipeiParts } from '../format';
import { CpRow } from './shell';
import { StatusTag } from './status-tag';

export function RegPeriodRow({ ct, competition, now }: { ct: CompetitionsT; competition: CompetitionDoc; now: number }): JSX.Element {
  const sameYear = taipeiParts(competition.regOpenAt).year === taipeiParts(competition.regCloseAt).year;
  const fmt = sameYear ? formatTaipeiShort : formatTaipeiDate;
  const state = regStateOf(competition, competitionPhase(competition, now) === 'done', now);
  return (
    <CpRow k={ct('regPeriod')}>
      <span class="cps-line">
        {fmt(competition.regOpenAt)}{' '}{ct('until')}{' '}{fmt(competition.regCloseAt)}
      </span>
      {state === 'closed' ? <StatusTag kind="closed" label={ct('regClosed')} /> : null}
      {state === 'soon' ? <StatusTag kind="next" label={ct('regSoon')} /> : null}
    </CpRow>
  );
}
