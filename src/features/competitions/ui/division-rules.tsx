// 賽事規則頁的組別規則（站長 12-03 重新設計）：A＝圖示清單＋狀態，B＝數字小格＋記分板分區。
// 每一項都帶 data-cp-rule（項目）、data-k（標籤）、data-v（值），測試照這三個讀，不綁版面。
// 暫時開關：網址帶 ?rulesDesign=b 看 B，其餘看 A；站長選定後刪掉另一個與開關。

import type { ComponentChildren, JSX } from 'preact';
import type { CompetitionsT } from '../i18n';
import { resolveDivisionRules, type ResolvedDivisionRules } from '../data/division-rules';
import { criterionKey, rankingRuleKeys } from '../data/tie-present';
import type { DivisionDoc } from '../data/types';
import { CakeIcon, CupIcon, FlagIcon, IdCardIcon, NoIcon, RankIcon, RosterIcon, ShieldIcon, TrophyIcon, YesIcon } from './rule-icons';

export type RulesDesign = 'a' | 'b';

/** 預覽用暫時開關（只為截圖給站長選）。 */
export function rulesDesign(): RulesDesign {
  try {
    return new URLSearchParams(location.search).get('rulesDesign') === 'b' ? 'b' : 'a';
  } catch {
    return 'a';
  }
}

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
function tieSteps(ct: CompetitionsT, r: ResolvedDivisionRules): string[] {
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
  rest: { on: boolean; text: string };
  steps: string[];
  r: ResolvedDivisionRules;
  woPoints: string;
  woGoals: { on: boolean; text: string };
}

function factsOf(ct: CompetitionsT, division: DivisionDoc): Facts {
  const r = rulesOf(division);
  const wo = r.walkover;
  return {
    teams: ct('rulesTeams', { n: division.maxTeams }),
    roster: ct('rulesRosterRange', { min: division.rosterMin, max: division.rosterMax }),
    age: { on: division.minAge != null || division.maxAge != null, text: ageText(ct, division.minAge, division.maxAge) },
    realName: { on: division.requireRealName, text: division.requireRealName ? ct('rulesRealNameYes') : ct('rulesRealNameNo') },
    rest: {
      on: !!division.schedBreak,
      text: division.schedBreak ? `${division.schedBreak.start}–${division.schedBreak.end}` : ct('rulesBreakNone'),
    },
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
  return <ol class="cpr-steps" data-v>{steps.map((step) => <li key={step}>{step}</li>)}</ol>;
}

function PointsLine({ ct, r }: { ct: CompetitionsT; r: ResolvedDivisionRules }): JSX.Element {
  return (
    <span class="cpr-v cpr-f" data-v>
      <i>{ct('colWon')}</i><b>{r.points.win}</b>
      <i>{ct('colDrawn')}</i><b>{r.points.draw}</b>
      <i>{ct('colLost')}</i><b>{r.points.loss}</b>
    </span>
  );
}

// ── 方向 A：圖示清單 ─────────────────────────────────────────

function ItemA({ rule, icon, k, children, on }: { rule: string; icon: JSX.Element; k: string; children: ComponentChildren; on?: boolean }): JSX.Element {
  return (
    <div class="cpr-i" data-cp-rule={rule}>
      <span class="cpr-k cpr-f" data-k>{icon}{k}</span>
      <span class={`cpr-v cpr-f${on == null ? '' : on ? ' cpr-on' : ' cpr-off'}`} data-v>{children}</span>
    </div>
  );
}

function RulesA({ ct, division }: { ct: CompetitionsT; division: DivisionDoc }): JSX.Element {
  const f = factsOf(ct, division);
  const { r } = f;
  return (
    <div class="d2-lines">
      <ItemA rule="teams" icon={<ShieldIcon />} k={ct('maxTeams')}>{f.teams}</ItemA>
      <ItemA rule="roster" icon={<RosterIcon />} k={ct('rulesRoster')}>{f.roster}</ItemA>
      <ItemA rule="age" icon={<CakeIcon />} k={ct('rulesAge')} on={f.age.on}><State {...f.age} /></ItemA>
      <ItemA rule="realName" icon={<IdCardIcon />} k={ct('rulesRealName')} on={f.realName.on}><State {...f.realName} check /></ItemA>
      <ItemA rule="rest" icon={<CupIcon />} k={ct('schedBreak')} on={f.rest.on}><State {...f.rest} /></ItemA>
      <div class="cpr-blk" data-cp-rule="points">
        <div class="cpr-i">
          <span class="cpr-k cpr-f" data-k><TrophyIcon />{ct('rulesPoints')}</span>
          <PointsLine ct={ct} r={r} />
        </div>
        {r.points.note ? <p class="cps-note cps-pre cpr-sub">{r.points.note}</p> : null}
      </div>
      <div class="cpr-blk" data-cp-rule="tie">
        <span class="cpr-k cpr-f" data-k><RankIcon />{ct('rulesTie')}</span>
        <div class="cpr-sub"><Steps steps={f.steps} /></div>
      </div>
      <div class="cpr-blk" data-cp-rule="walkover">
        <div class="cpr-i">
          <span class="cpr-k cpr-f" data-k><FlagIcon />{ct('rulesWalkover')}</span>
          <span class="cpr-v" data-v>{ct('rulesWoScore', { for: r.walkover.scoreFor, against: r.walkover.scoreAgainst })}</span>
        </div>
        <div class="cpr-sub">
          <p class="cps-note">{f.woPoints}</p>
          <p class={`cps-note cpr-f${f.woGoals.on ? '' : ' cpr-off'}`}><State {...f.woGoals} check size={14} /></p>
          {r.walkover.note ? <p class="cps-note cps-pre">{r.walkover.note}</p> : null}
        </div>
      </div>
    </div>
  );
}

// ── 方向 B：數字小格＋記分板 ─────────────────────────────────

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

function RulesB({ ct, division }: { ct: CompetitionsT; division: DivisionDoc }): JSX.Element {
  const f = factsOf(ct, division);
  const { r } = f;
  return (
    <>
      <div class="cpr-tiles">
        <Tile rule="teams" icon={<ShieldIcon size={16} />} k={ct('maxTeams')}>{f.teams}</Tile>
        <Tile rule="roster" icon={<RosterIcon size={16} />} k={ct('rulesRoster')}>{f.roster}</Tile>
        <Tile rule="age" icon={<CakeIcon size={16} />} k={ct('rulesAge')} on={f.age.on}><State {...f.age} /></Tile>
      </div>
      <div class="cpr-tiles">
        <Tile rule="realName" icon={<IdCardIcon size={16} />} k={ct('rulesRealName')} on={f.realName.on}><State {...f.realName} check /></Tile>
        <Tile rule="rest" icon={<CupIcon size={16} />} k={ct('schedBreak')} on={f.rest.on}><State {...f.rest} /></Tile>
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
          <div class="d2-sb cpr-sb" data-v>
            <span class="d2-cell__v"><span class="d2-num">{r.walkover.scoreFor}:{r.walkover.scoreAgainst}</span></span>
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

export function DivisionRulesBody({ ct, division, design }: { ct: CompetitionsT; division: DivisionDoc; design: RulesDesign }): JSX.Element {
  return design === 'b' ? <RulesB ct={ct} division={division} /> : <RulesA ct={ct} division={division} />;
}
