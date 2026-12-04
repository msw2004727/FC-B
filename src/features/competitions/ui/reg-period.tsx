// 報名期間：日期＋（尚未開放報名／報名已結束）標籤。賽事詳情資訊卡與賽事規則頁共用（畫法見 info-list.tsx）。

import type { JSX } from 'preact';
import type { CompetitionsT } from '../i18n';
import { regStateOf } from '../data/division-rules';
import { competitionPhase } from '../data/present';
import type { CompetitionDoc } from '../data/types';
import { formatTaipeiDate, formatTaipeiShort, taipeiParts } from '../format';
import { StatusTag } from './status-tag';

export function regPeriodOf(ct: CompetitionsT, competition: CompetitionDoc, now: number): { text: string; tag: JSX.Element | null } {
  const sameYear = taipeiParts(competition.regOpenAt).year === taipeiParts(competition.regCloseAt).year;
  const fmt = sameYear ? formatTaipeiShort : formatTaipeiDate;
  const state = regStateOf(competition, competitionPhase(competition, now) === 'done', now);
  return {
    text: `${fmt(competition.regOpenAt)} ${ct('until')} ${fmt(competition.regCloseAt)}`,
    tag: state === 'closed'
      ? <StatusTag kind="closed" label={ct('regClosed')} />
      : state === 'soon' ? <StatusTag kind="next" label={ct('regSoon')} /> : null,
  };
}
