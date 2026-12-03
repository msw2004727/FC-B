// 賽事規則：報名與比賽期間，加上每個組別的隊數、名單、年齡、真名、中午休息、積分、同分排序、棄權。
// 每次進頁讀：賽事 1 筆、組別查詢（至少 1 筆，每組 1 筆）。

import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { useLocation, useRoute } from 'preact-iso';
import { PageSpinner } from '@/ui/PageSpinner';
import { liveCpActions } from '../actions';
import type { CpInjectedEnv } from '../env';
import { useInjectedEnv } from '../env';
import { ctOrKey, useCompetitionsT, type CompetitionsT } from '../i18n';
import { LiveBoundary } from '../live';
import { resolveDivisionRules, type ResolvedDivisionRules } from '../data/division-rules';
import { formatInAppDates } from '../data/list-cards';
import { criterionKey, rankingRuleKeys } from '../data/tie-present';
import type { CompetitionDoc, DivisionDoc } from '../data/types';
import { CpLoadFailed, loadFailOf, type CpLoadFail } from '../ui/feedback';
import { CpCard, CpFrame, CpI18nPending, CpRow } from '../ui/shell';
import { RegPeriodRow } from '../ui/reg-period';

interface RulesData {
  competition: CompetitionDoc | null;
  divisions: DivisionDoc[];
}

function rulesOf(division: DivisionDoc): ResolvedDivisionRules {
  return resolveDivisionRules({
    playersOnField: division.playersOnField,
    ranking: division.ranking,
    matchMinutes: division.matchMinutes,
    rules: division.rulesRaw,
  });
}

function ageText(ct: CompetitionsT, minAge: number | null, maxAge: number | null): string {
  if (minAge != null && maxAge != null) return ct('rulesAgeRange', { min: minAge, max: maxAge });
  if (minAge != null) return ct('rulesAgeMin', { min: minAge });
  if (maxAge != null) return ct('rulesAgeMax', { max: maxAge });
  return ct('rulesAgeNone');
}

function tieLines(ct: CompetitionsT, r: ResolvedDivisionRules): string[] {
  if (r.tieBreak.preset === 'h2hFirst' || r.tieBreak.preset === 'goalDiffFirst') {
    return rankingRuleKeys(r.tieBreak.preset).map((key) => ct(key));
  }
  return r.tieBreak.criteria.flatMap((criterion, index) => {
    const key = criterionKey(criterion);
    return key ? [`${index + 1}. ${ct(key)}`] : [];
  });
}

function DivisionRules({ ct, division }: { ct: CompetitionsT; division: DivisionDoc }): JSX.Element {
  const r = rulesOf(division);
  const wo = r.walkover;
  return (
    <CpCard class="d2-div">
      <div class="cps-head-row">
        <h2 class="cps-h">{division.name}</h2>
      </div>
      <dl class="cps-rows" style="margin-top:12px">
        <CpRow k={ct('maxTeams')}>{ct('rulesTeams', { n: division.maxTeams })}</CpRow>
        <CpRow k={ct('rulesRoster')}>{ct('rulesRosterRange', { min: division.rosterMin, max: division.rosterMax })}</CpRow>
        <CpRow k={ct('rulesAge')}>{ageText(ct, division.minAge, division.maxAge)}</CpRow>
        <CpRow k={ct('rulesRealName')}>{division.requireRealName ? ct('rulesRealNameYes') : ct('rulesRealNameNo')}</CpRow>
        <CpRow k={ct('schedBreak')}>
          {division.schedBreak ? `${division.schedBreak.start}–${division.schedBreak.end}` : ct('rulesBreakNone')}
        </CpRow>
        <CpRow k={ct('rulesPoints')}>
          <span class="cps-line">{ct('rulesPointsLine', { win: r.points.win, draw: r.points.draw, loss: r.points.loss })}</span>
          {r.points.note ? <span class="cps-cap cps-pre">{r.points.note}</span> : null}
        </CpRow>
        <CpRow k={ct('rulesTie')}>
          {tieLines(ct, r).map((line) => <span key={line} class="cps-line">{line}</span>)}
        </CpRow>
        <CpRow k={ct('rulesWalkover')}>
          <span class="cps-line">
            {ct('rulesWoScore', { for: wo.scoreFor, against: wo.scoreAgainst })}
            {'　'}{wo.countInGoalStats ? ct('rulesWoGoalsIn') : ct('rulesWoGoalsOut')}
          </span>
          <span class="cps-line">
            {wo.penaltyPoints < 0
              ? ct('rulesWoPointsNeg', { award: wo.awardPoints, penalty: -wo.penaltyPoints })
              : ct('rulesWoPoints', { award: wo.awardPoints, penalty: wo.penaltyPoints })}
          </span>
          {wo.note ? <span class="cps-cap cps-pre">{wo.note}</span> : null}
        </CpRow>
      </dl>
    </CpCard>
  );
}

function RulesView({ env, cid }: { env: CpInjectedEnv; cid: string }): JSX.Element {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  const { route } = useLocation();
  const [data, setData] = useState<RulesData | null>(null);
  const [fail, setFail] = useState<CpLoadFail | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (env.actor.authPending) return undefined;
    let alive = true;
    setFail(null);
    void (async () => {
      const [competition, divisions] = await Promise.all([
        env.repo.getCompetition(cid),
        env.repo.listDivisions(cid),
      ]);
      if (alive) setData({ competition, divisions });
    })().catch((err: unknown) => {
      if (alive) setFail(loadFailOf(err));
    });
    return () => {
      alive = false;
    };
  }, [cid, env.actor.authPending, env.repo, tick]);

  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;
  const back = () => route(`/competitions/${cid}`);
  if (fail) {
    return <CpLoadFailed title={ct('cpRulesTitle')} fail={fail} onRetry={() => setTick((n) => n + 1)} />;
  }
  if (env.actor.authPending || !data) return <div class="cps-root"><PageSpinner /></div>;
  const competition = data.competition;
  if (!competition) {
    return <CpLoadFailed title={ct('cpRulesTitle')} fail="missing" />;
  }
  const now = env.now ?? Date.now();
  return (
    <CpFrame title={ct('cpRulesTitle')} context={competition.name} onBack={back}>
      <CpCard>
        <dl class="cps-rows">
          <RegPeriodRow ct={ct} competition={competition} now={now} />
          <CpRow k={ct('matchPeriod')}>
            <span class="cps-line">{formatInAppDates(competition)}</span>
          </CpRow>
        </dl>
      </CpCard>
      {data.divisions.map((division) => <DivisionRules key={division.dvId} ct={ct} division={division} />)}
    </CpFrame>
  );
}

export default function CompetitionRulesPage(): JSX.Element {
  const injected = useInjectedEnv();
  const routed = useRoute();
  const cid = injected?.route?.cid ?? routed.params?.cid ?? '';
  if (injected) return <RulesView env={injected} cid={cid} />;
  return (
    <LiveBoundary>
      {(actor, repo) => <RulesView env={{ actor, repo, actions: liveCpActions, route: { cid } }} cid={cid} />}
    </LiveBoundary>
  );
}
