// 賽事第 2 步與第 3 步 Callable。三支：cpHost、cpEntry、cpParticipant。每個動作一支有型別的函式。
// 欄位照契約 §2、§6。多送的鍵伺服器會回 UNKNOWN_FIELD，所以這裡只組契約列出的鍵，略過 undefined。
// 錯誤從 details.reason 轉成 { reason, params }；沒有 reason 時 reason 為 UNKNOWN。
//
// mock：VITE_CALLABLE_MODE=mock 時走 registerCpMock，不連 Functions（與 src/data/callables.ts 相同判斷）。
// ASSUMPTION: 模擬器模式仍呼叫 getCpFirebase() 接上的本機 Functions，不沿用主站 callFn 的
// 「emulator 一律禁止」擋板。那道擋板是為了避免打到正式 Functions；這裡的實例在模擬器模式已接到本機。
// ASSUMPTION: 更新的四個時間在型別裡包成 schedule，送出時攤成四個欄位，不送 schedule 這個鍵。

import type { CompetitionCategory, CompetitionCover, CompetitionOrgs, DivisionInput, PaymentStatusWrite, ReportReason, Venue } from './types';
import type { RichDoc } from '@/ui/rich-text';
import { getCpFirebase } from './cp-firebase';
import { tallyCall } from '@/core/tally';
import type { HighlightItem, LiveLink } from '../live-link/platforms';

export type CpCallableName = 'cpHost' | 'cpEntry' | 'cpParticipant';

export interface CpCallErrorShape {
  reason: string;
  params: Record<string, unknown>;
}

export class CpCallError extends Error implements CpCallErrorShape {
  readonly reason: string;
  readonly params: Record<string, unknown>;

  constructor(reason: string, params: Record<string, unknown>) {
    super(reason);
    this.name = 'CpCallError';
    this.reason = reason;
    this.params = params;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function readDetails(err: unknown): Record<string, unknown> | null {
  if (!isRecord(err)) return null;
  const direct = err.details;
  if (isRecord(direct)) return direct;
  const custom = err.customData;
  if (isRecord(custom) && isRecord(custom.details)) return custom.details;
  return null;
}

/** 從 Callable 錯誤取出 { reason, params }。未知錯誤 reason 為 UNKNOWN、params 為空。 */
export function toCpCallError(err: unknown): CpCallError {
  if (err instanceof CpCallError) return err;
  const details = readDetails(err);
  const reason = typeof details?.reason === 'string' ? details.reason.trim() : '';
  if (!reason) return new CpCallError('UNKNOWN', {});
  const params: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(details ?? {})) {
    if (key !== 'reason') params[key] = value;
  }
  return new CpCallError(reason, params);
}

export type CpMockHandler = (data: Record<string, unknown>) => unknown | Promise<unknown>;

const mocks = new Map<string, CpMockHandler>();

export function registerCpMock(name: CpCallableName, action: string, handler: CpMockHandler): void {
  mocks.set(`${name}:${action}`, handler);
}

export function clearCpMocks(): void {
  mocks.clear();
}

function isMockMode(): boolean {
  return import.meta.env.VITE_CALLABLE_MODE === 'mock';
}

function payload(action: string, fields: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { action };
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

async function mockTransport(name: CpCallableName, data: Record<string, unknown>): Promise<unknown> {
  const action = typeof data.action === 'string' ? data.action : '';
  const handler = mocks.get(`${name}:${action}`);
  if (!handler) throw new Error(`[cp] 未註冊的 mock：${name}.${action}`);
  return handler(data);
}

async function liveTransport(name: CpCallableName, data: Record<string, unknown>): Promise<unknown> {
  const [{ httpsCallable }, ctx] = await Promise.all([
    import('firebase/functions'),
    getCpFirebase(),
  ]);
  const callable = httpsCallable(ctx.functions, name);
  const result = await callable(data);
  return result.data;
}

async function callAction<T>(name: CpCallableName, data: Record<string, unknown>): Promise<T> {
  const mock = isMockMode();
  const transport = mock ? mockTransport : liveTransport;
  const run = async (): Promise<T> => {
    try {
      return await transport(name, data) as T;
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('[cp] 未註冊的 mock')) throw err;
      throw toCpCallError(err);
    }
  };
  return mock ? run() : tallyCall(name, data, run);
}

export interface CpScheduleInput {
  regOpenAt: number;
  regCloseAt: number;
  firstMatchAt: number;
  lastMatchAt: number;
}

interface CpHostCommon {
  name: string;
  sport: 'football';
  timezone: 'Asia/Taipei';
  regOpenAt: number;
  regCloseAt: number;
  firstMatchAt: number;
  lastMatchAt: number;
  venues: Venue[];
  liveLinks: string[];
  divisions: DivisionInput[];
  /** 建賽精靈步驟 1 會送。不送時伺服器把缺值當 league。 */
  category?: CompetitionCategory;
  /** 運動標籤（SPORTS 的 key）。不送時伺服器不寫，讀取當足球。 */
  sportTag?: string;
  /** 公開聯絡文字。空白不送，伺服器寫 null。 */
  contactNote?: string;
  /**
   * 封面圖下載網址（url、thumb，card 選填）。沒選封面時不帶這個鍵（不是帶 null）：尚未支援封面的舊 cpHost 收到 cover 鍵會整筆回
   * UNKNOWN_FIELD，前端比後端先上時一般建賽才不會失敗。
   */
  cover?: CompetitionCover;
  /** 協辦方／指導單位／贊助商（站長 12-08）。三類都空時不帶這個鍵（同 cover：舊 cpHost 收到會回 UNKNOWN_FIELD）。 */
  orgs?: CompetitionOrgs;
}

export type CpHostCreateInput = CpHostCommon & (
  | { hostType: 'personal' }
  | { hostType: 'club'; hostTeamId: string; feeNote?: string }
);

export interface CpHostCreateResult {
  cid: string;
  dvIds: string[];
}

/** cpHost create。個人主辦不送 hostTeamId／feeNote／hostDisplay；俱樂部不送 hostDisplay。 */
export function cpHostCreate(input: CpHostCreateInput): Promise<CpHostCreateResult> {
  const common = {
    name: input.name,
    sport: input.sport,
    timezone: input.timezone,
    regOpenAt: input.regOpenAt,
    regCloseAt: input.regCloseAt,
    firstMatchAt: input.firstMatchAt,
    lastMatchAt: input.lastMatchAt,
    venues: input.venues,
    liveLinks: input.liveLinks,
    divisions: input.divisions,
    category: input.category,
    sportTag: input.sportTag,
    contactNote: input.contactNote,
    cover: input.cover,
    orgs: input.orgs,
  };
  if (input.hostType === 'club') {
    return callAction('cpHost', payload('create', {
      ...common,
      hostType: 'club',
      hostTeamId: input.hostTeamId,
      feeNote: input.feeNote,
    }));
  }
  return callAction('cpHost', payload('create', {
    ...common,
    hostType: 'personal',
  }));
}

// 後端 update 只收 name／hostDisplay／四個時間／venues／feeNote／liveLinks／divisions／category／contactNote／sportTag。
// 主辦類型、俱樂部、記分規則（sport）、時區建立後不能改，多帶會被整筆拒絕（Flash 交叉審 P2）。
// category 是卡 A 新增的欄位；不送時不帶這個鍵。
// contactNote 送 null 或空字串，伺服器寫 null。不送這個鍵就不動原本的文字。
// cover：物件＝換新、null＝移除、不送＝不動（已結束／已取消只能單獨送 { cid, cover: null }）。
// orgs（站長 12-08）：物件＝整份換新、null＝清空、不送＝不動。
export interface CpHostUpdateInput {
  cid: string;
  name?: string;
  hostDisplay?: string;
  schedule?: CpScheduleInput;
  venues?: Venue[];
  feeNote?: string;
  liveLinks?: string[];
  divisions?: DivisionInput[];
  category?: CompetitionCategory;
  /** 運動標籤。只收清單內的值，不能送 null。 */
  sportTag?: string;
  contactNote?: string | null;
  cover?: CompetitionCover | null;
  /** 協辦方／指導單位／贊助商：物件＝整份換新、null＝清空、不送＝不動。 */
  orgs?: CompetitionOrgs | null;
  /** 只掃描受影響的隊伍、不寫入；回 affected 給收緊預覽。 */
  dryRun?: boolean;
  /** 收緊規則影響到已報名隊伍時必須帶 true，否則後端回 TIGHTEN_ACK_REQUIRED。 */
  ackAffected?: boolean;
}

/** 批次退件工作狀態（removeDivision 建立、continueWithdrawJob 續跑）。 */
export interface CpWithdrawJobInfo { id: string; done: boolean; processed: number }

/** dryRun 回傳：受影響的報隊與需要調整的球員數。 */
export interface CpTightenAffected { dvId: string; enId: string; name: string; players: number }

/** cpHost update 的回傳：dryRun 或收緊流程帶 affected；removeDivision 走 job。 */
export interface CpUpdateResult { cid: string; dryRun?: true; affected?: CpTightenAffected[]; job?: CpWithdrawJobInfo }

export interface CpCidResult {
  cid: string;
}

export function cpHostUpdate(input: CpHostUpdateInput): Promise<CpUpdateResult> {
  const { schedule, ...rest } = input;
  return callAction<CpUpdateResult>('cpHost', payload('update', {
    ...rest,
    regOpenAt: schedule?.regOpenAt,
    regCloseAt: schedule?.regCloseAt,
    firstMatchAt: schedule?.firstMatchAt,
    lastMatchAt: schedule?.lastMatchAt,
  }));
}

export interface CpPublishResult {
  cid: string;
  status: 'published';
}

export function cpHostPublish(input: { cid: string }): Promise<CpPublishResult> {
  return callAction('cpHost', payload('publish', { cid: input.cid }));
}

export type CpHostSetStatusInput = { cid: string; status: 'published' } | {
  cid: string;
  status: 'postponed' | 'cancelled';
  reason: string;
};

export interface CpStatusResult {
  cid: string;
  status: 'published' | 'postponed' | 'cancelled';
}

export function cpHostSetStatus(input: CpHostSetStatusInput): Promise<CpStatusResult> {
  return callAction('cpHost', payload('setStatus', {
    cid: input.cid,
    status: input.status,
    reason: 'reason' in input ? input.reason : undefined,
  }));
}

export interface CpDeleteResult {
  cid: string;
  deleted: true;
}

export function cpHostDelete(input: { cid: string }): Promise<CpDeleteResult> {
  return callAction('cpHost', payload('delete', { cid: input.cid }));
}

interface CpRegisterEntryBase {
  cid: string;
  dvId: string;
  teamId: string;
  contactName?: string;
  contactPhone?: string;
}

/**
 * 俱樂部報名：可帶 teamName，不帶小組欄位。
 * 小組報名（俱樂部小組第二段契約 §2.1）：subgroupId＋subgroupGen 一起帶，不得帶 teamName（隊名後端自組）。
 */
export type CpRegisterEntryInput =
  | (CpRegisterEntryBase & { teamName?: string; subgroupId?: never; subgroupGen?: never })
  | (CpRegisterEntryBase & { subgroupId: string; subgroupGen: number; teamName?: never });

export function cpEntryRegister(input: CpRegisterEntryInput): Promise<unknown> {
  return callAction('cpEntry', payload('registerEntry', { ...input }));
}

export type CpReviewEntryInput = {
  cid: string;
  enId: string;
  decision: 'approve';
} | {
  cid: string;
  enId: string;
  decision: 'reject';
  reason: string;
};

export function cpEntryReview(input: CpReviewEntryInput): Promise<unknown> {
  return callAction('cpEntry', payload('reviewEntry', {
    cid: input.cid,
    enId: input.enId,
    decision: input.decision,
    reason: 'reason' in input ? input.reason : undefined,
  }));
}

export function cpEntryWithdraw(input: { cid: string; enId: string }): Promise<unknown> {
  return callAction('cpEntry', payload('withdrawEntry', { ...input }));
}

export interface CpJoinRosterInput {
  cid: string;
  enId: string;
  /** 背號 0～999 或 null（不要背號）。joinRoster 省略這個鍵＝伺服器自動帶入俱樂部背號；addRosterByRep 省略視同 null。 */
  number?: number | null;
  position?: 'GK' | 'DF' | 'MF' | 'FW' | 'custom';
  positionText?: string;
  nickname?: string;
  realName?: string;
  guardianConsent?: boolean;
  privacyAck: true;
}

export function cpEntryJoinRoster(input: CpJoinRosterInput): Promise<unknown> {
  return callAction('cpEntry', payload('joinRoster', { ...input }));
}

export interface CpAddRosterByRepInput extends CpJoinRosterInput {
  realName: string;
  birthday?: string;
}

export function cpEntryAddRosterByRep(input: CpAddRosterByRepInput): Promise<unknown> {
  return callAction('cpEntry', payload('addRosterByRep', { ...input }));
}

/**
 * 一鍵報名／手動勾選（cpEntry bulkAddRoster，functions-cp entry.ts）。不帶年齡數字或生日。
 * 站長 12-09 起：未成年、生日不明、年齡不符、要求真名、沒有名字照樣加入，added[].attn 標要留意的地方；
 * NEEDS_PROXY 只剩舊後端會回（前後端分開上線的相容）。
 */
export type CpBulkSource = 'bulk-club' | 'bulk-group' | 'manual-pick';
export type CpBulkSkipReason = 'NEEDS_PROXY' | 'ALREADY_JOINED' | 'ALREADY_IN_ROSTER' | 'NOT_MEMBER' | 'SELF_LEFT' | 'ROSTER_FULL';
/** NOT_MEMBER 的細分（新後端才有）：帳號無法加入（不存在或停權，不區分）／不是本俱樂部或小組成員。 */
export type CpBulkNotMemberDetail = 'ACCOUNT_UNAVAILABLE' | 'NOT_CLUB_MEMBER';
/** 已加入但要留意（順序固定）。 */
export type CpBulkAttn = 'minor' | 'birthdayMissing' | 'ageMismatch' | 'realName' | 'noName';
export interface CpBulkAddRosterInput {
  cid: string;
  enId: string;
  uids: readonly string[];
  source: CpBulkSource;
  privacyAck: true;
}
export interface CpBulkAddRosterResult {
  cid: string;
  enId: string;
  mode: 'bulk' | 'manual';
  /** number：俱樂部背號；沒有背號或同隊已被佔用時是 null。 */
  added: Array<{ uid: string; plId: string; number: number | null; attn?: CpBulkAttn[] }>;
  skipped: Array<{ uid: string; reason: CpBulkSkipReason; detail?: CpBulkNotMemberDetail }>;
}

export function cpEntryBulkAddRoster(input: CpBulkAddRosterInput): Promise<CpBulkAddRosterResult> {
  return callAction<CpBulkAddRosterResult>('cpEntry', payload('bulkAddRoster', { ...input, uids: [...input.uids] }));
}

/**
 * 名單內編輯（cpEntry updateRosterPlayer：代表、該俱樂部教練、主辦、協辦、管理員；本人只送 number／nickname，站長 12-09）。只送有改的鍵；
 * number 0～999 或 null；nickname／note 空字串或 null＝清空；position 為 custom 時要帶 positionText。
 */
export interface CpUpdateRosterPlayerInput {
  cid: string;
  plId: string;
  number?: number | null;
  nickname?: string | null;
  position?: 'GK' | 'DF' | 'MF' | 'FW' | 'custom' | null;
  positionText?: string | null;
  note?: string | null;
  /** 只給批量加入的列（後端 FILL_NOT_ALLOWED）：真名不公開；未成年列公開名改成遮字。 */
  realName?: string;
  /** 只收 true，只給未成年列，且要有真名（REAL_NAME_REQUIRED）。 */
  guardianConsent?: true;
}
export function cpEntryUpdateRosterPlayer(input: CpUpdateRosterPlayerInput): Promise<{ ok: true }> {
  return callAction<{ ok: true }>('cpEntry', payload('updateRosterPlayer', { ...input }));
}

export function cpEntryLeaveRoster(input: { cid: string; plId: string }): Promise<unknown> {
  return callAction('cpEntry', payload('leaveRoster', { ...input }));
}

export interface CpUpdateRosterNicknameResult { cid: string; plId: string; changed: boolean; displayName: string }
export function cpEntryUpdateRosterNickname(input: { cid: string; plId: string; nickname: string | null }): Promise<CpUpdateRosterNicknameResult> {
  return callAction<CpUpdateRosterNicknameResult>('cpEntry', payload('updateRosterNickname', { ...input }));
}
export function cpEntrySyncRosterName(input: { cid: string; plId: string }): Promise<{ cid: string; plId: string; changed: boolean }> {
  return callAction<{ cid: string; plId: string; changed: boolean }>('cpEntry', payload('syncRosterName', { ...input }));
}

export function cpEntryConfirmRoster(input: { cid: string; enId: string }): Promise<unknown> {
  return callAction('cpEntry', payload('confirmRoster', { ...input }));
}

/**
 * 代表把已確認的名單改回未確認（名單鎖定後後端回 ROSTERS_LOCKED）。
 * changed:false 表示原本就未確認：後端不寫入也不記稽核，但仍算成功（顧問 §3.1031）。
 */
export interface CpUnconfirmRosterResult { cid: string; enId: string; rosterConfirmed: false; changed: boolean }
export function cpEntryUnconfirmRoster(input: { cid: string; enId: string }): Promise<CpUnconfirmRosterResult> {
  return callAction<CpUnconfirmRosterResult>('cpEntry', payload('unconfirmRoster', { ...input }));
}

/** 預貼籤位（cpEntry assignSlot）：slot null＝清除。成功回最新 map 與版本；別的主辦剛改過回 PRESLOT_CHANGED {ver}。 */
export interface CpAssignSlotResult { dvId: string; preSlots: Record<string, string>; ver: number }
export function cpEntryAssignSlot(input: { cid: string; dvId: string; enId: string; slot: number | null; ver: number }): Promise<CpAssignSlotResult> {
  return callAction<CpAssignSlotResult>('cpEntry', payload('assignSlot', {
    cid: input.cid,
    dvId: input.dvId,
    enId: input.enId,
    slot: input.slot,
    ver: input.ver,
  }));
}

/** 取消核准／取消拒絕（cpEntry revertReview）：回到待審。取消核准時若有預貼籤位會一併釋出（releasedSlot）。 */
export interface CpRevertReviewResult { cid: string; enId: string; dvId: string; status: 'pending'; from: 'approved' | 'rejected'; releasedSlot?: number }
export function cpEntryRevertReview(input: { cid: string; enId: string }): Promise<CpRevertReviewResult> {
  return callAction<CpRevertReviewResult>('cpEntry', payload('revertReview', {
    cid: input.cid,
    enId: input.enId,
  }));
}

/**
 * 籤位模型 S2：鎖定＝抽籤補位，可重複呼叫（已鎖定時接續補位）。pending 後端永遠回 []；
 * 「已鎖定但還有組待抽籤」要看組別文件（slotMode 且沒有 draw）。錯誤 ENTRIES_PENDING、SLOTS_UNFILLED {dvId, approved, slots}、ROSTERS_SHORT {teams, names, more}。
 */
export interface CpLockRostersResult { cid: string; locked: true; filled: string[]; pending: string[] }
export function cpEntryLockRosters(input: { cid: string }): Promise<CpLockRostersResult> {
  return callAction<CpLockRostersResult>('cpEntry', payload('lockRosters', { ...input }));
}

/**
 * clearSchedule 只對舊賽程（沒有 schedule.mode）有意義：舊模式組有場次時前端跳 1L 清空說明、用戶確認才帶 true；
 * 籤位模式的組解鎖一律只清對戰隊伍（籤位模型 S2）。沒帶而有舊模式場次，後端回 SCHEDULE_EXISTS。
 */
export function cpEntryUnlockRosters(input: { cid: string; reason: string; clearSchedule?: boolean }): Promise<unknown> {
  return callAction('cpEntry', payload('unlockRosters', { ...input }));
}

/** 主辦標示已繳費。線上支付本身不實作，只留這支接點。 */
export function cpEntrySetPaymentStatus(input: {
  cid: string;
  enId: string;
  paymentStatus: PaymentStatusWrite;
}): Promise<unknown> {
  return callAction('cpEntry', payload('setPaymentStatus', { ...input }));
}

export type CpReportInput = {
  cid: string;
  reason: Exclude<ReportReason, 'other'>;
  detail?: string;
} | {
  cid: string;
  reason: 'other';
  detail: string;
};

export function cpParticipantReport(input: CpReportInput): Promise<unknown> {
  return callAction('cpParticipant', payload('reportCompetition', { ...input }));
}

export type CpRanking = 'h2hFirst' | 'goalDiffFirst';
export type CpForfeitSide = 'home' | 'away';

export interface CpScheduleDay {
  date: string;
  start: string;
  end: string;
}

/** generateSchedule。dryRun 只預覽，不寫。seed 相同則伺服器排出的賽程相同。 */
export interface CpGenerateScheduleInput {
  cid: string;
  dvId: string;
  legs: 1 | 2;
  ranking?: CpRanking;
  matchMinutes: number;
  bufferMinutes?: number;
  minRestMinutes?: number;
  days: CpScheduleDay[];
  venueIdx: number[];
  seed?: number;
  dryRun?: boolean;
  /** 籤位模型 S3（1b 併入）：中午休息 HH:MM，兩個都給或都不給。 */
  breakStart?: string;
  breakEnd?: string;
  /** 休息／活動時段（站長 12-08）。與 breakStart／breakEnd 互斥。 */
  breaks?: Array<{ date: string; start: string; end: string; label: string }>;
}

/** 預覽逐場清單一列（籤位模型 S3）。h／a 已補位時帶隊名 n，未補位只有籤位 sl。 */
export interface CpPreviewRow {
  no: number;
  r: number;
  at: number;
  vi: number;
  h: { sl: number; n?: string };
  a: { sl: number; n?: string };
}

/** dryRun 回預覽（場數、天數、未排數）。正式寫入的其他欄位由呼叫端另外看。 */
/** 與後端 match-host.ts generateSchedule 回傳一致（預覽與正式都回同一形狀，dryRun 標示是否寫入）。 */
export interface CpGenerateScheduleResult {
  dvId: string;
  /** 正式產生時帶回這個 seed，結果與預覽相同 */
  seed: number;
  matchCount: number;
  unplacedCount: number;
  /** 用到的日期（YYYY-MM-DD）。後端是字串陣列，不是天數。 */
  daysUsed: string[];
  perTeam: number;
  /** 籤位數 N＝這組的報隊上限（籤位模型 S2）。 */
  teamCount: number;
  /** 目前已核准隊數（試算提示「目前核准 6／8」）。 */
  approved?: number;
  /** 正式產生時有沒有同時補位（賽事已鎖定才會）。 */
  filled?: boolean;
  dryRun: boolean;
  /** 籤位模型 S3：每天場數（有午休才帶 am／pm）。只有 dryRun 帶，舊後端沒有。 */
  perDay?: Array<{ date: string; n: number; am?: number; pm?: number }>;
  /** 籤位模型 S3：逐場清單（最多 200 列）。只有 dryRun 帶，舊後端沒有。 */
  rows?: CpPreviewRow[];
  /** 休息／活動時段（站長 12-08）：後端清理後的段（名稱已清理），只有 dryRun 且有送 breaks 時帶。 */
  breaks?: Array<{ date: string; start: string; end: string; label: string }>;
}

export function cpHostGenerateSchedule(input: CpGenerateScheduleInput): Promise<CpGenerateScheduleResult> {
  return callAction('cpHost', payload('generateSchedule', {
    cid: input.cid,
    dvId: input.dvId,
    legs: input.legs,
    ranking: input.ranking,
    matchMinutes: input.matchMinutes,
    bufferMinutes: input.bufferMinutes,
    minRestMinutes: input.minRestMinutes,
    days: input.days,
    venueIdx: input.venueIdx,
    seed: input.seed,
    dryRun: input.dryRun,
    breakStart: input.breakStart,
    breakEnd: input.breakEnd,
    breaks: input.breaks,
  }));
}

/** 籤位模型 S3：對調同組兩個籤位的隊伍（已鎖定、已補位、兩籤位都沒有結果）。version＝組別 schedule.version。 */
export function cpHostSwapSlots(input: { cid: string; dvId: string; slotA: number; slotB: number; version: number }): Promise<{ dvId: string; version: number }> {
  return callAction('cpHost', payload('swapSlots', input));
}

/** 隨機抽籤（站長 12-09）：鎖定前重排預貼籤位（phase 'pre'、ver＝preSlotsVer），鎖定後重抽 draw（phase 'drawn'（ver＝schedule.version，本組有結果回 RESULTS_EXIST）。 */
export type CpShuffleSlotsResult =
  | { dvId: string; phase: 'pre'; preSlots: Record<string, string>; ver: number }
  | { dvId: string; phase: 'drawn'; slots: string[]; ver: number };
export function cpHostShuffleSlots(input: { cid: string; dvId: string; phase: 'pre' | 'drawn'; ver: number }): Promise<CpShuffleSlotsResult> {
  return callAction<CpShuffleSlotsResult>('cpHost', payload('shuffleSlots', input));
}

/** 籤位模型 S3：改隊數（未鎖定）。這組有賽程時要帶 clearSchedule:true，後端同交易清空。 */
export function cpHostResizeDivision(input: { cid: string; dvId: string; maxTeams: number; clearSchedule?: boolean }): Promise<{ dvId: string; maxTeams: number; cleared: number }> {
  return callAction('cpHost', payload('resizeDivision', input));
}

export function cpHostClearSchedule(input: { cid: string; dvId: string }): Promise<unknown> {
  return callAction('cpHost', payload('clearSchedule', { cid: input.cid, dvId: input.dvId }));
}

/** kickoffAt 為 null 時伺服器把場次改成 postponed。force 只在真的要略過撞期時送 true。 */
export function cpHostRescheduleMatch(input: {
  cid: string;
  mtId: string;
  expectedRev: number;
  kickoffAt: number | null;
  venueIdx: number | null;
  force?: boolean;
}): Promise<unknown> {
  return callAction('cpHost', payload('rescheduleMatch', {
    cid: input.cid,
    mtId: input.mtId,
    expectedRev: input.expectedRev,
    kickoffAt: input.kickoffAt,
    venueIdx: input.venueIdx,
    force: input.force ? true : undefined,
  }));
}

/** 主辦送出的一筆連結：網址＋選填名稱。 */
export interface CpLinkInput {
  url: string;
  name?: string;
}

/** 場次直播連結（站長 12-09）：空陣列＝清除，不動 rev。expected＝打開面板時讀到的清單，和現值不同回 LIVE_CHANGED。 */
export function cpHostSetMatchLive(input: { cid: string; mtId: string; links: CpLinkInput[]; expected: LiveLink[] }): Promise<unknown> {
  return callAction('cpHost', payload('setMatchLive', { cid: input.cid, mtId: input.mtId, links: input.links, expected: input.expected }));
}

/** 場次精華（只收 YouTube）。整個賽事結束後仍可改；expected 必填。 */
export function cpHostSetMatchHighlights(input: { cid: string; mtId: string; items: CpLinkInput[]; expected: HighlightItem[] }): Promise<unknown> {
  return callAction('cpHost', payload('setMatchHighlights', { cid: input.cid, mtId: input.mtId, items: input.items, expected: input.expected }));
}

/** 整天順延。fromDate／toDate 是台北 YYYY-MM-DD。原因只進稽核。 */
export function cpHostShiftMatchDay(input: {
  cid: string;
  fromDate: string;
  toDate: string;
  reason: string;
  force?: boolean;
}): Promise<unknown> {
  return callAction('cpHost', payload('shiftMatchDay', {
    cid: input.cid,
    fromDate: input.fromDate,
    toDate: input.toDate,
    reason: input.reason,
    force: input.force ? true : undefined,
  }));
}

/** 兩場對調開賽時間與場地。同一場不送，由畫面先擋。 */
export function cpHostSwapMatches(input: {
  cid: string;
  mtIdA: string;
  mtIdB: string;
  expectedRevA: number;
  expectedRevB: number;
  reason: string;
  force?: boolean;
}): Promise<unknown> {
  return callAction('cpHost', payload('swapMatches', {
    cid: input.cid,
    mtIdA: input.mtIdA,
    mtIdB: input.mtIdB,
    expectedRevA: input.expectedRevA,
    expectedRevB: input.expectedRevB,
    reason: input.reason,
    force: input.force ? true : undefined,
  }));
}

export interface CpPostNoticeResult {
  noticeId: string;
}

/** 主辦公告。純文字，伺服器上限 300 個碼位。系統公告不走這支。 */
export function cpHostPostNotice(input: { cid: string; text: string }): Promise<CpPostNoticeResult> {
  return callAction('cpHost', payload('postNotice', { cid: input.cid, text: input.text }));
}

/** 依 id 刪除。手動與系統都可以刪。 */
export function cpHostDeleteNotice(input: { cid: string; noticeId: string }): Promise<unknown> {
  return callAction('cpHost', payload('deleteNotice', { cid: input.cid, noticeId: input.noticeId }));
}

export function cpHostRecordResult(input: {
  cid: string;
  mtId: string;
  expectedRev: number;
  score: { home: number; away: number };
  confirm: boolean;
  /** 比分與進球紀錄不符時先擋下（SCORE_MISMATCH、canOverride）；主辦確認後不帶再送。 */
  checkGoals?: boolean;
}): Promise<unknown> {
  return callAction('cpHost', payload('recordResult', { ...input }));
}

export function cpHostConfirmMatchResult(input: {
  cid: string;
  mtId: string;
  expectedRev: number;
  checkGoals?: boolean;
}): Promise<unknown> {
  return callAction('cpHost', payload('confirmMatchResult', { ...input }));
}

export function cpHostSetWalkover(input: {
  cid: string;
  mtId: string;
  expectedRev: number;
  forfeitSide: CpForfeitSide;
  reason: string;
}): Promise<unknown> {
  return callAction('cpHost', payload('setWalkover', { ...input }));
}

export function cpHostResetMatch(input: {
  cid: string;
  mtId: string;
  expectedRev: number;
  reason: string;
}): Promise<unknown> {
  return callAction('cpHost', payload('resetMatch', { ...input }));
}

/**
 * 改組別規則（rules-host.ts setDivisionRules）。rules 是整份規則（resolveDivisionRules → rulesInputOf）。
 * 這組已有確認或棄權場次、且計分有變時伺服器要求 reason（2～100，回 REASON_REQUIRED），並發公告。
 */
export function cpHostSetDivisionRules(input: {
  cid: string;
  dvId: string;
  rules: Record<string, unknown>;
  reason?: string;
  /** 同隊允許重複背號（站長 12-07）：只在有變時帶；缺鍵＝不動。 */
  allowDupJersey?: boolean;
}): Promise<{ dvId: string; recomputed: boolean; warnings: string[] }> {
  return callAction('cpHost', payload('setDivisionRules', { ...input }));
}

/**
 * 覆寫補充規則文字（functions-cp rules-text-host.ts setRulesText）。doc 為 null＝刪除文字。
 * 寫入後回 { rev }；下一次寫入要帶最新的 expectedRev。
 */
export function cpHostSetRulesText(input: {
  cid: string;
  doc: RichDoc | null;
  expectedRev: number;
}): Promise<{ rev: number }> {
  return callAction('cpHost', payload('setRulesText', { ...input }));
}

/**
 * 新增補充規則 PDF 附件（functions-cp rules-file-host.ts addRulesFile）。
 * bucket／tmpPath 由前端先上傳暫存後帶入；成功回 { rev, file }。
 */
export function cpHostAddRulesFile(input: {
  cid: string;
  bucket: string;
  tmpPath: string;
  name: string;
  expectedRev: number;
}): Promise<{ rev: number; file: { id: string; name: string; size: number; at: number } }> {
  return callAction('cpHost', payload('addRulesFile', { ...input }));
}

/** 移除補充規則 PDF 附件（functions-cp rules-file-host.ts removeRulesFile）。成功回 { rev }。 */
export function cpHostRemoveRulesFile(input: {
  cid: string;
  fileId: string;
  expectedRev: number;
}): Promise<{ rev: number }> {
  return callAction('cpHost', payload('removeRulesFile', { ...input }));
}

export function cpHostRecalcStandings(input: { cid: string; dvId: string }): Promise<unknown> {
  return callAction('cpHost', payload('recalcStandings', { cid: input.cid, dvId: input.dvId }));
}

/** 原因 2～100。可取消：scheduled、postponed、finished。 */
export function cpHostCancelMatch(input: {
  cid: string;
  mtId: string;
  expectedRev: number;
  reason: string;
}): Promise<unknown> {
  return callAction('cpHost', payload('cancelMatch', { ...input }));
}

/** 原因 2～100。不改場次。已有 endedAt 時伺服器拒絕。 */
export function cpHostEndCompetition(input: { cid: string; reason: string }): Promise<unknown> {
  return callAction('cpHost', payload('endCompetition', { cid: input.cid, reason: input.reason }));
}

/** 只有管理員。原因 2～100。 */
export function cpHostRestoreCompetition(input: { cid: string; reason: string }): Promise<unknown> {
  return callAction('cpHost', payload('restoreCompetition', { cid: input.cid, reason: input.reason }));
}

export type TieMethod = 'host' | 'drawLots';

/** 原因 1～200。order 必須剛好是目前某一群待裁定。 */
export function cpHostResolveTie(input: {
  cid: string;
  dvId: string;
  groupId?: string;
  order: string[];
  method: TieMethod;
  reason: string;
  expectedVersion: number;
}): Promise<unknown> {
  return callAction('cpHost', payload('resolveTie', { ...input }));
}

/** teamIds：同組超過一筆裁定時指定撤哪一群；只有一筆不送。 */
export function cpHostClearTieDecision(input: {
  cid: string;
  dvId: string;
  groupId?: string;
  teamIds?: string[];
  reason: string;
  expectedVersion: number;
}): Promise<unknown> {
  return callAction('cpHost', payload('clearTieDecision', { ...input }));
}

/** 唯讀。teamIds 至少兩隊，而且積分必須相同。 */
export function cpHostExplainTie(input: {
  cid: string;
  dvId: string;
  groupId?: string;
  teamIds: string[];
}): Promise<unknown> {
  return callAction('cpHost', payload('explainTie', { ...input }));
}

export type StaffScoreRole = 'scorer' | 'referee';

/** 指派記分員或裁判。roles 為 1～2 個記分角色。省略 expiresAt 由伺服器給到期。 */
export function cpHostAssignStaff(input: {
  cid: string;
  uid: string;
  roles: readonly StaffScoreRole[];
  matchIds: readonly string[];
  expiresAt?: number;
}): Promise<unknown> {
  return callAction('cpHost', payload('assignStaff', {
    cid: input.cid,
    uid: input.uid,
    roles: input.roles,
    matchIds: input.matchIds,
    expiresAt: input.expiresAt,
  }));
}

/** 移除記分角色。省略 roles 時伺服器拿掉 scorer 與 referee，主辦身分留著。 */
export function cpHostRemoveStaff(input: {
  cid: string;
  uid: string;
  roles?: readonly string[];
}): Promise<unknown> {
  return callAction('cpHost', payload('removeStaff', {
    cid: input.cid,
    uid: input.uid,
    roles: input.roles,
  }));
}

/** 規格上的動作名稱。與 cpHostAssignStaff／cpHostRemoveStaff 同一支。 */
export const assignStaff = cpHostAssignStaff;
export const removeStaff = cpHostRemoveStaff;

// ── 第 4 步 K11 邀請記分員、K12 管理員下架與檢舉處理 ──

export interface CpCreateInviteResult {
  ivId: string;
  /** 22 字一次性代碼。只在這次回傳出現，不得寫進 log、錯誤回報或儲存。 */
  code: string;
  /** 毫秒。 */
  expiresAt: number;
}

/** 建立記分邀請。roles 1～2 個、matchIds 0～100 個；省略 expiresAt 由伺服器給（末場＋7 天）。 */
export function cpHostCreateInvite(input: {
  cid: string;
  roles: readonly StaffScoreRole[];
  matchIds: readonly string[];
  expiresAt?: number;
}): Promise<CpCreateInviteResult> {
  return callAction('cpHost', payload('createInvite', {
    cid: input.cid,
    roles: input.roles,
    matchIds: input.matchIds,
    expiresAt: input.expiresAt,
  }));
}

export function cpHostRevokeInvite(input: { cid: string; ivId: string }): Promise<{ ivId: string; status: 'revoked' }> {
  return callAction('cpHost', payload('revokeInvite', { cid: input.cid, ivId: input.ivId }));
}

/** 換新連結：同一張 open 邀請重發代碼，舊連結失效，不占邀請額度（伺服器 staff-host.ts rotateInvite）。 */
export function cpHostRotateInvite(input: { cid: string; ivId: string }): Promise<CpCreateInviteResult> {
  return callAction('cpHost', payload('rotateInvite', { cid: input.cid, ivId: input.ivId }));
}

export interface CpAddCoHostsResult { cid: string; added: number; already: number; coHostCount: number }
/** 主辦直接把會員加為共同主辦（1～5 位，伺服器 staff-host.ts addCoHosts）。 */
export function cpHostAddCoHosts(input: { cid: string; uids: readonly string[] }): Promise<CpAddCoHostsResult> {
  return callAction('cpHost', payload('addCoHosts', { cid: input.cid, uids: input.uids }));
}

export interface CpLeaveCoHostResult { cid: string; roles: string[]; deleted: boolean; revokedInviteIds: string[] }
/** 共同主辦本人退出（伺服器 leaveCoHost）。 */
export function cpHostLeaveCoHost(input: { cid: string }): Promise<CpLeaveCoHostResult> {
  return callAction('cpHost', payload('leaveCoHost', { cid: input.cid }));
}

export interface CpSwitchHostResult { cid: string; hostType: 'club'; hostTeamId: string; hostDisplay: string; revokedInviteIds: string[] }
/** 個人主辦改成俱樂部主辦（單向，伺服器 host.ts switchHostToClub）。 */
export function cpHostSwitchHostToClub(input: { cid: string; hostTeamId: string }): Promise<CpSwitchHostResult> {
  return callAction('cpHost', payload('switchHostToClub', { cid: input.cid, hostTeamId: input.hostTeamId }));
}

export interface CpRemoveDivisionResult { cid: string; dvId: string; job: CpWithdrawJobInfo }
/** 有報隊的組別走這支（host.ts removeDivision）；ack 必為 true，否則後端回 ACK_REQUIRED。 */
export function cpHostRemoveDivision(input: { cid: string; dvId: string; ack: true }): Promise<CpRemoveDivisionResult> {
  return callAction('cpHost', payload('removeDivision', { cid: input.cid, dvId: input.dvId, ack: input.ack }));
}

export interface CpUnpublishResult { cid: string; status: 'draft'; entries: number; job: CpWithdrawJobInfo | null }
/** 退回籌備（host.ts unpublishCompetition）：只限主辦與管理員；ack 必為 true。entries＝要退件的報隊數（重送續跑時是 0）；job 是 null 表示沒有報隊、不用退件。 */
export function cpHostUnpublish(input: { cid: string; ack: true }): Promise<CpUnpublishResult> {
  return callAction('cpHost', payload('unpublish', { cid: input.cid, ack: input.ack }));
}

export interface CpContinueWithdrawJobResult { cid: string; done: boolean; processed: number }
/** 續跑批次退件工作；回 done:true 表示處理完，false 表示還有下批。 */
export function cpHostContinueWithdrawJob(input: { cid: string }): Promise<CpContinueWithdrawJobResult> {
  return callAction('cpHost', payload('continueWithdrawJob', { cid: input.cid }));
}

export interface CpRecheckRosterAgeResult { cid: string; enId: string; updated: number; needsProxy: string[] }
/** 重新核對報隊名單的年齡（cpEntry recheckRosterAge）。 */
export function cpEntryRecheckRosterAge(input: { cid: string; enId: string }): Promise<CpRecheckRosterAgeResult> {
  return callAction('cpEntry', payload('recheckRosterAge', { cid: input.cid, enId: input.enId }));
}

export interface CpAcceptInviteResult {
  cid: string;
  roles: string[];
  matchCount: number;
}

/** 瀏覽次數（站長 12-11）：伺服器每人每賽事台北同一天只算一次；counted＝這次有加 1。 */
export function cpParticipantRecordView(input: { cid: string }): Promise<{ cid: string; counted: boolean }> {
  return callAction('cpParticipant', payload('recordView', { cid: input.cid }));
}

/** 接受邀請。code 只放在 Callable 本文，不放網址查詢字串。 */
export function cpParticipantAcceptInvite(input: { cid: string; ivId: string; code: string }): Promise<CpAcceptInviteResult> {
  return callAction('cpParticipant', payload('acceptInvite', { cid: input.cid, ivId: input.ivId, code: input.code }));
}

export interface CpDataRemovalResult {
  status: 'done' | 'partial' | 'waiting';
  processed: number;
  /** 還不能完全移除的賽事（同一場可能因多個原因列多筆）。 */
  waiting: Array<{ cid: string; reason: string }>;
}

/** 本人移除自己的賽事資料（設計 §4.11）。不帶 uid，伺服器只認登入者；confirm 固定 REMOVE。 */
export function cpParticipantRequestMyDataRemoval(): Promise<CpDataRemovalResult> {
  return callAction('cpParticipant', payload('requestMyDataRemoval', { confirm: 'REMOVE' }));
}

export interface CpAdminRemovalComp {
  cid: string;
  name: string;
  roles: string[];
  phase: 'roster_open' | 'started' | 'ended';
  /** 現在會做的各項計數（鍵見畫面對照表；0 不顯示）。 */
  now: Record<string, number>;
  later: { reasons: string[]; until: string } | null;
}

/** cpHost adminRemoveUserData 試算回傳（設計 §4.8）。不含 uid 原文。 */
export interface CpAdminRemovalDryRun {
  dryRun: true;
  subject: string;
  reasonCode: CpAdminRemovalReason;
  generatedAt: string;
  confirmToken: string;
  expiresAt: string;
  competitions: CpAdminRemovalComp[];
  totals: { competitions: number; writesNow: number; writesLater: number };
  irreversible: string[];
  warnings: string[];
  /** 固定說明，一定要顯示（後端新版才有；沒有就不畫）。 */
  limitations?: string[];
}

export type CpAdminRemovalReason = 'subject_request' | 'account_deleted';

/** 管理員試算（任何管理員）。只讀，伺服器只寫一筆確認碼。 */
export function cpHostAdminRemovalDryRun(input: { uid: string; reasonCode: CpAdminRemovalReason }): Promise<CpAdminRemovalDryRun> {
  return callAction('cpHost', payload('adminRemoveUserData', { uid: input.uid, reasonCode: input.reasonCode, dryRun: true }));
}

/** 管理員執行（只有 super_admin，伺服器另擋）。要帶試算給的確認碼。 */
export function cpHostAdminRemovalRun(input: {
  uid: string;
  reasonCode: CpAdminRemovalReason;
  confirmToken: string;
}): Promise<CpDataRemovalResult> {
  return callAction('cpHost', payload('adminRemoveUserData', {
    uid: input.uid,
    reasonCode: input.reasonCode,
    dryRun: false,
    confirmToken: input.confirmToken,
  }));
}

export type CpModerateInput = { cid: string; hidden: true; reason: string } | { cid: string; hidden: false };

/** 管理員下架（帶原因）或恢復（不帶 reason，帶了伺服器回 UNKNOWN_FIELD）。 */
export function cpHostModerate(input: CpModerateInput): Promise<{ cid: string; hidden: boolean }> {
  return callAction('cpHost', payload('moderate', input.hidden
    ? { cid: input.cid, hidden: true, reason: input.reason }
    : { cid: input.cid, hidden: false }));
}

export type CpReviewStatus = 'open' | 'resolved' | 'dismissed';

export function cpHostReviewReport(input: {
  cid: string;
  reportId: string;
  status: CpReviewStatus;
}): Promise<{ cid: string; reportId: string; status: CpReviewStatus }> {
  return callAction('cpHost', payload('reviewReport', {
    cid: input.cid,
    reportId: input.reportId,
    status: input.status,
  }));
}

/** 觀眾直播：分享（已分享過就是更換）。 */
export function cpParticipantShareFanLive(input: { cid: string; mtId: string; url: string }): Promise<{ f: string; id: string; n: string; count: number }> {
  return callAction('cpParticipant', payload('shareFanLive', { ...input }));
}

/** 本人撤回自己那筆。 */
export function cpParticipantWithdrawFanLive(input: { cid: string; mtId: string }): Promise<{ removed: boolean; count: number }> {
  return callAction('cpParticipant', payload('withdrawFanLive', { ...input }));
}

export function cpParticipantReportFanLive(input: { cid: string; mtId: string; f: string; reason: ReportReason; detail?: string }): Promise<unknown> {
  return callAction('cpParticipant', payload('reportFanLive', { ...input }));
}

/** 主辦方移除一筆（對方這場不能再分享）。 */
export function cpHostRemoveFanLive(input: { cid: string; mtId: string; f: string }): Promise<{ removed: boolean; count: number }> {
  return callAction('cpHost', payload('removeFanLive', { ...input }));
}

/** 整個賽事的觀眾分享開關。 */
export function cpHostSetFanLiveOpen(input: { cid: string; open: boolean }): Promise<unknown> {
  return callAction('cpHost', payload('setFanLiveOpen', { ...input }));
}
