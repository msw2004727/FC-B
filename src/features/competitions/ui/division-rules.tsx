// 賽事規則頁的組別規則（站長 12-03 重新設計，選 B）：數字小格（隊數、名單、年齡）＋是非小格（真名、午休）
// ＋積分記分板＋同分排序步驟＋棄權記分板。記分板淺色、深色都是深底（站長 12-03 選定）。
// 每一項都帶 data-cp-rule（項目）、data-k（標籤）、data-v（值），測試照這三個讀，不綁版面。

import type { ComponentChildren, JSX } from 'preact';
import type { CompetitionsT } from '../i18n';
import { resolveDivisionRules, type ResolvedDivisionRules } from '../data/division-rules';
import { criterionKey, rankingRuleKeys } from '../data/tie-present';
import type { DivisionDoc } from '../data/types';
import { CakeIcon, CupIcon, FlagIcon, IdCardIcon, NoIcon, RankIcon, RosterIcon, ShieldIcon, TrophyIcon, YesIcon } from './rule-icons';

export function rulesOf(division: DivisionDoc): ResolvedDivisionRules {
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

/** 同分排序的每一步（編號由圓點畫，文字不帶編號）。 */
export function tieSteps(ct: CompetitionsT, r: ResolvedDivisionRules): string[] {
  if (r.tieBreak.preset === 'h2hFirst' || r.tieBreak.preset === 'goalDiffFirst') {
    return rankingRuleKeys(r.tieBreak.preset).map((key) => ct(key));
  }
  return r.tieBreak.criteria.flatMap((criterion) => {
    const key = criterionKey(criterion);
    return key ? [ct(key)] : [];
  });
}

interface Facts {
  teams: string;
  roster: string;
  age: { on: boolean; text: string };
  realName: { on: boolean; text: string };
  rest: { on: boolean; text: string; k: string };
  steps: string[];
  r: ResolvedDivisionRules;
  woPoints: string;
  woGoals: { on: boolean; text: string };
}

/**
 * 「中午休息」格：舊午休寫時間；休息／活動時段（站長 12-08）只有一段、或每段起訖都相同（例如舊午休轉成每天一段）時寫那段時間，
 * 其餘寫段數（Opus 交叉審 P3-7）。
 * 有新格式時段時格名改「休息時段」（不再只是午休）。
 */
function restOf(ct: CompetitionsT, division: DivisionDoc): { on: boolean; text: string; k: string } {
  const segs = division.schedBreaks ?? [];
  if (segs.length > 0 && segs.every((b) => b.start === segs[0]!.start && b.end === segs[0]!.end)) return { on: true, text: `${segs[0]!.start}–${segs[0]!.end}`, k: ct('rulesBreakSegs') };
  if (segs.length > 1) return { on: true, text: ct('rulesBreakSegN', { n: segs.length }), k: ct('rulesBreakSegs') };
  const brk = division.schedBreak;
  return { on: !!brk, text: brk ? `${brk.start}–${brk.end}` : ct('rulesBreakNone'), k: ct('schedBreak') };
}

function factsOf(ct: CompetitionsT, division: DivisionDoc): Facts {
  const r = rulesOf(division);
  const wo = r.walkover;
  return {
    teams: ct('rulesTeams', { n: division.maxTeams }),
    roster: ct('rulesRosterRange', { min: division.rosterMin, max: division.rosterMax }),
    age: { on: division.minAge != null || division.maxAge != null, text: ageText(ct, division.minAge, division.maxAge) },
    realName: { on: division.requireRealName, text: division.requireRealName ? ct('rulesRealNameYes') : ct('rulesRealNameNo') },
    rest: restOf(ct, division),
    steps: tieSteps(ct, r),
    r,
    woPoints: wo.penaltyPoints < 0
      ? ct('rulesWoPointsNeg', { award: wo.awardPoints, penalty: -wo.penaltyPoints })
      : ct('rulesWoPoints', { award: wo.awardPoints, penalty: wo.penaltyPoints }),
    woGoals: { on: wo.countInGoalStats, text: wo.countInGoalStats ? ct('rulesWoGoalsIn') : ct('rulesWoGoalsOut') },
  };
}

/** 是非與「有／沒有設定」的值：有＝主色（是非項加勾），沒有＝淡字＋斜線圈。 */
function State({ on, text, check, size = 16 }: { on: boolean; text: string; check?: boolean; size?: number }): JSX.Element {
  return (
    <>
      {on ? (check ? <YesIcon size={size} /> : null) : <NoIcon size={size} />}
      {text}
    </>
  );
}

function Steps({ steps }: { steps: string[] }): JSX.Element {
  return <ol class="cpr-steps" data-v>{steps.map((step, i) => <li key={i}>{step}</li>)}</ol>;
}

function Tile({ rule, icon, k, children, on }: { rule: string; icon: JSX.Element; k: string; children: ComponentChildren; on?: boolean }): JSX.Element {
  return (
    <div class="cpr-tile" data-cp-rule={rule}>
      <span class="cpr-f" data-k>{icon}{k}</span>
      <b class={`cpr-tv cpr-f${on == null ? '' : on ? ' cpr-on' : ' cpr-off'}`} data-v>{children}</b>
    </div>
  );
}

function Sec({ icon, k }: { icon: JSX.Element; k: string }): JSX.Element {
  return <h3 class="cpr-sec cpr-f" data-k>{icon}{k}</h3>;
}

export function DivisionRulesBody({ ct, division }: { ct: CompetitionsT; division: DivisionDoc }): JSX.Element {
  const f = factsOf(ct, division);
  const { r } = f;
  // 站長 12-07 定案：背號重複卡不論允許與否都顯示（同排慣例，不允許＝⊘ 不允許）。
  const dupOn = division.allowDupJersey === true;
  return (
    <>
      <div class="cpr-tiles">
        <Tile rule="teams" icon={<ShieldIcon size={16} />} k={ct('maxTeams')}>{f.teams}</Tile>
        <Tile rule="roster" icon={<RosterIcon size={16} />} k={ct('rulesRoster')}>{f.roster}</Tile>
        <Tile rule="age" icon={<CakeIcon size={16} />} k={ct('rulesAge')} on={f.age.on}><State {...f.age} /></Tile>
      </div>
      {/* 第二排三格：中間「中午休息」要放得下 12:00–13:00，欄寬讓它取內容寬（360 寬實量）。
          行內是因為賽事 CSS 已到 check:cp-css 上限；瘦身卡完成後收回 CSS。 */}
      <div class="cpr-tiles" style="grid-template-columns:minmax(0,1fr) minmax(min-content,1fr) minmax(0,1fr)">
        <Tile rule="realName" icon={<IdCardIcon size={16} />} k={ct('rulesRealName')} on={f.realName.on}><State {...f.realName} check /></Tile>
        <Tile rule="rest" icon={<CupIcon size={16} />} k={f.rest.k} on={f.rest.on}><State on={f.rest.on} text={f.rest.text} /></Tile>
        <Tile rule="dupJersey" icon={<RosterIcon size={16} />} k={ct('rulesJersey')} on={dupOn}><State on={dupOn} text={dupOn ? ct('rulesDupYes') : ct('rulesDupNo')} check /></Tile>
      </div>
      <div data-cp-rule="points">
        <Sec icon={<TrophyIcon size={16} />} k={ct('rulesPoints')} />
        <div class="d2-sb cpr-sb">
          <div class="d2-cells" data-v>
            {([['colWon', r.points.win], ['colDrawn', r.points.draw], ['colLost', r.points.loss]] as const).map(([key, n]) => (
              <div class="d2-cell" key={key}>
                <span class="d2-cell__k">{ct(key)}</span>
                <span class="d2-cell__v"><span class="d2-num">{n}</span></span>
              </div>
            ))}
          </div>
        </div>
        {r.points.note ? <p class="cps-note cps-pre" style="margin-top:8px">{r.points.note}</p> : null}
      </div>
      <div data-cp-rule="tie">
        <Sec icon={<RankIcon size={16} />} k={ct('rulesTie')} />
        <Steps steps={f.steps} />
      </div>
      <div data-cp-rule="walkover">
        <Sec icon={<FlagIcon size={16} />} k={ct('rulesWalkover')} />
        <div class="cpr-wo cpr-f">
          {/* 規則頁 B P3①：比分上方標「判」（與積分板同一種小標，CSS 0 B）；讀屏念整句，不只念「2:0」 */}
          <div class="d2-sb cpr-sb">
            <div class="d2-cells" data-v role="img" aria-label={ct('rulesWoScoreAria', { for: r.walkover.scoreFor, against: r.walkover.scoreAgainst })}>
              <div class="d2-cell">
                <span class="d2-cell__k">{ct('rulesWoJudge')}</span>
                <span class="d2-cell__v"><span class="d2-num">{r.walkover.scoreFor}:{r.walkover.scoreAgainst}</span></span>
              </div>
            </div>
          </div>
          <div>
            <p class="cps-note">{f.woPoints}</p>
            <p class={`cps-note cpr-f${f.woGoals.on ? '' : ' cpr-off'}`}><State {...f.woGoals} check size={14} /></p>
          </div>
        </div>
        {r.walkover.note ? <p class="cps-note cps-pre" style="margin-top:8px">{r.walkover.note}</p> : null}
      </div>
    </>
  );
}
