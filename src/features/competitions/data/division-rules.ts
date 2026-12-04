// 組別比賽規則：讀組別文件解析成一份完整規則，規則頁顯示與主辦改規則共用。純函式。
// 與後端 functions-cp/src/engine/rules.ts 的 resolveRules（legacyBase＋overlay）等價；
// 預設值對齊 engine/rules.ts blank() 與 engine/tally.ts DEFAULT_POINTS／DEFAULT_WALKOVER。
// 改規則（cpHost setDivisionRules）要送整份規則：伺服器整段覆寫 division.rules，缺一段就回 FIELD_REQUIRED，
// 所以先解析出完整規則，只換主辦改的積分、同分排序與棄權，其餘原值送回（值沒變，不觸發 RULES_LOCKED）。

export type RulesPlayers = 5 | 7 | 8 | 9 | 11;
export type TiePreset = 'h2hFirst' | 'goalDiffFirst' | 'feda2026' | 'youth' | 'fifa2026' | 'custom';

export interface ResolvedDivisionRules {
  playersOnField: RulesPlayers;
  squad: { note: string | null };
  time: { periods: 1 | 2; halfMinutes: number; halftime: { enabled: boolean; minutes: number }; note: string | null };
  timeout: {
    enabled: boolean;
    per: 'half' | 'match' | 'period';
    count: number;
    seconds: number;
    stopsClock: boolean;
    extraTimeCount: number;
    note: string | null;
  };
  substitution: { mode: 'unlimitedReturn' | 'limitedCount'; maxCount: number | null; note: string | null };
  points: { win: number; draw: number; loss: number; note: string | null };
  tieBreak: { preset: TiePreset; criteria: string[]; h2hScope: 'miniLeagueThenRestart'; note: string | null };
  draw: { roundRobin: 'allowDraw'; knockout: 'pendingStep5'; note: string | null };
  walkover: {
    scoreFor: number;
    scoreAgainst: number;
    awardPoints: number;
    penaltyPoints: number;
    countInGoalStats: boolean;
    note: string | null;
  };
  late: { graceMin: number | null; note: string | null };
  suspension: { enabled: boolean; yellowThreshold: number; yellowBanMatches: number; directRedBanMatches: number; note: string | null };
  fairPlay: { yellow: number; secondYellow: number; directRed: number; yellowThenRed: number; note: string | null };
  mercy: { enabled: boolean; cap: number; note: string | null };
  equipment: {
    shinGuards: 'unset' | 'required' | 'notRequired';
    sameColorKit: 'unset' | 'required' | 'notRequired';
    jerseyNumber: 'unset' | 'required' | 'notRequired';
    note: string | null;
  };
  appeal: { windowMin: number | null; depositTwd: number | null; note: string | null };
}

/** 解析需要的組別欄位：上場人數、schedule.ranking、schedule.matchMinutes、rules 原文。 */
export interface DivisionRulesSource {
  playersOnField: unknown;
  ranking: unknown;
  matchMinutes: unknown;
  rules: unknown;
}

const PLAYERS: readonly RulesPlayers[] = [5, 7, 8, 9, 11];
const CRITERIA = [
  'points', 'headToHeadPoints', 'headToHeadGoalDiff', 'headToHeadGoalsFor', 'headToHeadWins',
  'goalDiff', 'goalsFor', 'goalsAgainstAsc', 'wins', 'fairPlay', 'seed', 'drawLots', 'manual',
];
/** engine/formats.ts RR_FEDA_DEFAULT。 */
export const H2H_CRITERIA = ['points', 'headToHeadPoints', 'headToHeadGoalDiff', 'headToHeadGoalsFor', 'goalDiff', 'goalsFor', 'goalsAgainstAsc', 'fairPlay', 'manual'];
export const GOAL_DIFF_CRITERIA = ['points', 'goalDiff', 'goalsFor', 'headToHeadPoints', 'manual'];
const PRESET_CRITERIA: ReadonlyArray<[Exclude<TiePreset, 'custom'>, readonly string[]]> = [
  ['h2hFirst', H2H_CRITERIA],
  ['goalDiffFirst', GOAL_DIFF_CRITERIA],
  ['feda2026', ['points', 'headToHeadPoints', 'goalDiff', 'goalsFor', 'goalsAgainstAsc', 'drawLots']],
  ['youth', ['points', 'headToHeadPoints', 'headToHeadGoalDiff', 'goalDiff', 'goalsFor', 'manual']],
  ['fifa2026', ['points', 'headToHeadPoints', 'headToHeadGoalDiff', 'headToHeadGoalsFor', 'goalDiff', 'goalsFor', 'fairPlay', 'drawLots']],
];
const EQUIP = ['unset', 'required', 'notRequired'] as const;

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function intIn(v: unknown, min: number, max: number): number | undefined {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) return undefined;
  return v;
}

function oneOf<T extends string | number>(v: unknown, allowed: readonly T[]): T | undefined {
  return (allowed as readonly unknown[]).includes(v) ? v as T : undefined;
}

/** 伺服器寫入前已清理過補充說明，這裡只收非空字串。 */
function readNote(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s.length > 0 ? s : null;
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

export function inferPreset(criteria: readonly string[]): TiePreset {
  for (const [preset, list] of PRESET_CRITERIA) {
    if (sameList(criteria, list)) return preset;
  }
  return 'custom';
}

function criteriaValid(v: unknown): v is string[] {
  if (!Array.isArray(v) || v.length < 1 || v.length > CRITERIA.length) return false;
  const seen = new Set<string>();
  for (const item of v) {
    if (typeof item !== 'string' || !CRITERIA.includes(item) || seen.has(item)) return false;
    seen.add(item);
  }
  return v[0] === 'points';
}

function blank(playersOnField: RulesPlayers, periods: 1 | 2, halfMinutes: number, halftimeMin: number): ResolvedDivisionRules {
  return {
    playersOnField,
    squad: { note: null },
    time: { periods, halfMinutes, halftime: { enabled: halftimeMin > 0, minutes: halftimeMin }, note: null },
    timeout: { enabled: false, per: 'half', count: 1, seconds: 60, stopsClock: true, extraTimeCount: 0, note: null },
    substitution: { mode: 'unlimitedReturn', maxCount: null, note: null },
    points: { win: 3, draw: 1, loss: 0, note: null },
    tieBreak: { preset: 'h2hFirst', criteria: [...H2H_CRITERIA], h2hScope: 'miniLeagueThenRestart', note: null },
    draw: { roundRobin: 'allowDraw', knockout: 'pendingStep5', note: null },
    walkover: { scoreFor: 2, scoreAgainst: 0, awardPoints: 3, penaltyPoints: 0, countInGoalStats: true, note: null },
    late: { graceMin: null, note: null },
    suspension: { enabled: false, yellowThreshold: 2, yellowBanMatches: 1, directRedBanMatches: 1, note: null },
    fairPlay: { yellow: -1, secondYellow: -3, directRed: -4, yellowThenRed: -5, note: null },
    mercy: { enabled: false, cap: 7, note: null },
    equipment: { shinGuards: 'unset', sameColorKit: 'unset', jerseyNumber: 'unset', note: null },
    appeal: { windowMin: null, depositTwd: null, note: null },
  };
}

function overlay(base: ResolvedDivisionRules, rules: Record<string, unknown>): void {
  if (isRecord(rules.squad)) base.squad.note = readNote(rules.squad.note);

  const time = isRecord(rules.time) ? rules.time : null;
  if (time) {
    const periods = oneOf(time.periods, [1, 2] as const);
    if (periods != null) base.time.periods = periods;
    const halfMax = base.time.periods === 1 ? 180 : 90;
    const half = intIn(time.halfMinutes, 5, halfMax);
    if (half != null) base.time.halfMinutes = half;
    else if (base.time.halfMinutes > halfMax) base.time.halfMinutes = 20;
    const ht = isRecord(time.halftime) ? time.halftime : null;
    if (base.time.periods === 1) {
      base.time.halftime = { enabled: false, minutes: 0 };
    } else if (ht && typeof ht.enabled === 'boolean') {
      const minutes = intIn(ht.minutes, 0, 30) ?? 0;
      base.time.halftime = ht.enabled ? { enabled: true, minutes } : { enabled: false, minutes: 0 };
    }
    base.time.note = readNote(time.note);
  }

  const timeout = isRecord(rules.timeout) ? rules.timeout : null;
  if (timeout) {
    if (typeof timeout.enabled === 'boolean') base.timeout.enabled = timeout.enabled;
    const per = oneOf(timeout.per, ['half', 'match', 'period'] as const);
    if (per) base.timeout.per = per;
    const count = intIn(timeout.count, 0, 5);
    if (count != null) base.timeout.count = count;
    const seconds = intIn(timeout.seconds, 30, 180);
    if (seconds != null) base.timeout.seconds = seconds;
    if (typeof timeout.stopsClock === 'boolean') base.timeout.stopsClock = timeout.stopsClock;
    const extra = intIn(timeout.extraTimeCount, 0, 3);
    if (extra != null) base.timeout.extraTimeCount = extra;
    base.timeout.note = readNote(timeout.note);
  }

  const sub = isRecord(rules.substitution) ? rules.substitution : null;
  if (sub) {
    const mode = oneOf(sub.mode, ['unlimitedReturn', 'limitedCount'] as const);
    if (mode === 'unlimitedReturn') base.substitution = { mode, maxCount: null, note: readNote(sub.note) };
    else if (mode === 'limitedCount') {
      const max = intIn(sub.maxCount, 1, 15);
      if (max != null) base.substitution = { mode, maxCount: max, note: readNote(sub.note) };
      else base.substitution.note = readNote(sub.note);
    } else base.substitution.note = readNote(sub.note);
  }

  const points = isRecord(rules.points) ? rules.points : null;
  if (points) {
    const win = intIn(points.win, 0, 20);
    const draw = intIn(points.draw, 0, 20);
    const loss = intIn(points.loss, -20, 20);
    if (win != null) base.points.win = win;
    if (draw != null) base.points.draw = draw;
    if (loss != null) base.points.loss = loss;
    base.points.note = readNote(points.note);
  }

  const tb = isRecord(rules.tieBreak) ? rules.tieBreak : null;
  if (tb) {
    if (criteriaValid(tb.criteria)) {
      base.tieBreak.criteria = [...tb.criteria];
      base.tieBreak.preset = inferPreset(tb.criteria);
    }
    base.tieBreak.note = readNote(tb.note);
  }

  if (isRecord(rules.draw)) base.draw.note = readNote(rules.draw.note);

  const wo = isRecord(rules.walkover) ? rules.walkover : null;
  if (wo) {
    const scoreFor = intIn(wo.scoreFor, 0, 99);
    const scoreAgainst = intIn(wo.scoreAgainst, 0, 99);
    const awardPoints = intIn(wo.awardPoints, -20, 20);
    const penaltyPoints = intIn(wo.penaltyPoints, -20, 20);
    if (scoreFor != null) base.walkover.scoreFor = scoreFor;
    if (scoreAgainst != null) base.walkover.scoreAgainst = scoreAgainst;
    if (awardPoints != null) base.walkover.awardPoints = awardPoints;
    if (penaltyPoints != null) base.walkover.penaltyPoints = penaltyPoints;
    if (typeof wo.countInGoalStats === 'boolean') base.walkover.countInGoalStats = wo.countInGoalStats;
    base.walkover.note = readNote(wo.note);
  }

  const late = isRecord(rules.late) ? rules.late : null;
  if (late) {
    if (late.graceMin == null) base.late.graceMin = null;
    else {
      const g = intIn(late.graceMin, 0, 60);
      if (g != null) base.late.graceMin = g;
    }
    base.late.note = readNote(late.note);
  }

  const sus = isRecord(rules.suspension) ? rules.suspension : null;
  if (sus) {
    if (typeof sus.enabled === 'boolean') base.suspension.enabled = sus.enabled;
    const yellowThreshold = intIn(sus.yellowThreshold, 1, 10);
    const yellowBanMatches = intIn(sus.yellowBanMatches, 1, 5);
    const directRedBanMatches = intIn(sus.directRedBanMatches, 1, 5);
    if (yellowThreshold != null) base.suspension.yellowThreshold = yellowThreshold;
    if (yellowBanMatches != null) base.suspension.yellowBanMatches = yellowBanMatches;
    if (directRedBanMatches != null) base.suspension.directRedBanMatches = directRedBanMatches;
    base.suspension.note = readNote(sus.note);
  }

  const fp = isRecord(rules.fairPlay) ? rules.fairPlay : null;
  if (fp) {
    const yellow = intIn(fp.yellow, -20, 0);
    const secondYellow = intIn(fp.secondYellow, -20, 0);
    const directRed = intIn(fp.directRed, -20, 0);
    const yellowThenRed = intIn(fp.yellowThenRed, -20, 0);
    if (yellow != null) base.fairPlay.yellow = yellow;
    if (secondYellow != null) base.fairPlay.secondYellow = secondYellow;
    if (directRed != null) base.fairPlay.directRed = directRed;
    if (yellowThenRed != null) base.fairPlay.yellowThenRed = yellowThenRed;
    base.fairPlay.note = readNote(fp.note);
  }

  const mercy = isRecord(rules.mercy) ? rules.mercy : null;
  if (mercy) {
    if (typeof mercy.enabled === 'boolean') base.mercy.enabled = mercy.enabled;
    const cap = intIn(mercy.cap, 1, 30);
    if (cap != null) base.mercy.cap = cap;
    base.mercy.note = readNote(mercy.note);
  }

  const eq = isRecord(rules.equipment) ? rules.equipment : null;
  if (eq) {
    const shinGuards = oneOf(eq.shinGuards, EQUIP);
    const sameColorKit = oneOf(eq.sameColorKit, EQUIP);
    const jerseyNumber = oneOf(eq.jerseyNumber, EQUIP);
    if (shinGuards) base.equipment.shinGuards = shinGuards;
    if (sameColorKit) base.equipment.sameColorKit = sameColorKit;
    if (jerseyNumber) base.equipment.jerseyNumber = jerseyNumber;
    base.equipment.note = readNote(eq.note);
  }

  const appeal = isRecord(rules.appeal) ? rules.appeal : null;
  if (appeal) {
    if (appeal.windowMin == null) base.appeal.windowMin = null;
    else {
      const w = intIn(appeal.windowMin, 0, 180);
      if (w != null) base.appeal.windowMin = w;
    }
    if (appeal.depositTwd == null) base.appeal.depositTwd = null;
    else {
      const d = intIn(appeal.depositTwd, 0, 100000);
      if (d != null) base.appeal.depositTwd = d;
    }
    base.appeal.note = readNote(appeal.note);
  }
}

/** 組別 → 完整規則。沒有 rules 時用舊文件預設（一節、無中場、schedule.matchMinutes 或 20 分、schedule.ranking）。 */
export function resolveDivisionRules(src: DivisionRulesSource): ResolvedDivisionRules {
  const preset = src.ranking === 'goalDiffFirst' ? 'goalDiffFirst' : 'h2hFirst';
  const minutes = intIn(src.matchMinutes, 5, 180);
  const out = blank(5, 1, minutes ?? 20, 0);
  out.tieBreak.preset = preset;
  out.tieBreak.criteria = [...(preset === 'goalDiffFirst' ? GOAL_DIFF_CRITERIA : H2H_CRITERIA)];
  const players = oneOf(src.playersOnField, PLAYERS);
  if (players != null) out.playersOnField = players;
  if (isRecord(src.rules)) overlay(out, src.rules);
  return out;
}

/** 主辦能改的部分。tiePreset 是 null＝維持原本的排序清單。 */
export interface RulesEdit {
  win: number;
  draw: number;
  loss: number;
  tiePreset: 'h2hFirst' | 'goalDiffFirst' | null;
  scoreFor: number;
  scoreAgainst: number;
  awardPoints: number;
  penaltyPoints: number;
  countInGoalStats: boolean;
  walkoverNote: string;
}

export function editOf(r: ResolvedDivisionRules): RulesEdit {
  return {
    win: r.points.win,
    draw: r.points.draw,
    loss: r.points.loss,
    tiePreset: r.tieBreak.preset === 'h2hFirst' || r.tieBreak.preset === 'goalDiffFirst' ? r.tieBreak.preset : null,
    scoreFor: r.walkover.scoreFor,
    scoreAgainst: r.walkover.scoreAgainst,
    awardPoints: r.walkover.awardPoints,
    penaltyPoints: r.walkover.penaltyPoints,
    countInGoalStats: r.walkover.countInGoalStats,
    walkoverNote: r.walkover.note ?? '',
  };
}

/** setDivisionRules 的 rules 欄：整份規則，只換掉 edit 的部分。 */
export function rulesInputOf(r: ResolvedDivisionRules, edit: RulesEdit): Record<string, unknown> {
  const criteria = edit.tiePreset == null
    ? [...r.tieBreak.criteria]
    : [...(edit.tiePreset === 'goalDiffFirst' ? GOAL_DIFF_CRITERIA : H2H_CRITERIA)];
  const note = edit.walkoverNote.trim();
  return {
    playersOnField: r.playersOnField,
    squad: { ...r.squad },
    time: { ...r.time, halftime: { ...r.time.halftime } },
    timeout: { ...r.timeout },
    substitution: { ...r.substitution },
    points: { win: edit.win, draw: edit.draw, loss: edit.loss, note: r.points.note },
    tieBreak: { preset: inferPreset(criteria), criteria, h2hScope: 'miniLeagueThenRestart', note: r.tieBreak.note },
    draw: { ...r.draw },
    walkover: {
      scoreFor: edit.scoreFor,
      scoreAgainst: edit.scoreAgainst,
      awardPoints: edit.awardPoints,
      penaltyPoints: edit.penaltyPoints,
      countInGoalStats: edit.countInGoalStats,
      note: note.length > 0 ? note : null,
    },
    late: { ...r.late },
    suspension: { ...r.suspension },
    fairPlay: { ...r.fairPlay },
    mercy: { ...r.mercy },
    equipment: { ...r.equipment },
    appeal: { ...r.appeal },
  };
}

export function sameEdit(a: RulesEdit, b: RulesEdit): boolean {
  return a.win === b.win && a.draw === b.draw && a.loss === b.loss && a.tiePreset === b.tiePreset
    && a.scoreFor === b.scoreFor && a.scoreAgainst === b.scoreAgainst && a.awardPoints === b.awardPoints
    && a.penaltyPoints === b.penaltyPoints && a.countInGoalStats === b.countInGoalStats
    && a.walkoverNote.trim() === b.walkoverNote.trim();
}

/** 報名狀態：還沒開始、報名中、已結束（截止或名單已鎖，且賽事還沒結束）。結束或取消後不標。 */
export type RegState = 'soon' | 'open' | 'closed' | null;

export function regStateOf(
  doc: { regOpenAt: number; regCloseAt: number; rostersLockedAt?: number | null; endedAt: number | null; status: string },
  done: boolean,
  now: number,
): RegState {
  if (done || doc.endedAt != null || doc.status === 'cancelled') return null;
  if (doc.rostersLockedAt != null || now >= doc.regCloseAt) return 'closed';
  if (now < doc.regOpenAt) return 'soon';
  return 'open';
}
