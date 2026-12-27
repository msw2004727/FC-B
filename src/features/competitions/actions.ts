// 畫面用的寫入接點。正式頁用 liveCpActions；測試與 harness 換上假的，不連 Functions。

import {
  cpEntryAddRosterByRep,
  cpEntryAssignSlot,
  cpEntryBulkAddRoster,
  cpEntryConfirmRoster,
  cpEntryJoinRoster,
  cpEntryLeaveRoster,
  cpEntryLockRosters,
  cpEntryRegister,
  cpEntryReview,
  cpEntryRevertReview,
  cpEntrySetPaymentStatus,
  cpEntryUnconfirmRoster,
  cpEntryUnlockRosters,
  cpEntryUpdateRosterNickname,
  cpEntryUpdateRosterPlayer,
  cpEntrySyncRosterName,
  cpHostClearSchedule,
  cpHostSwapSlots,
  cpHostShuffleSlots,
  cpHostResizeDivision,
  cpHostConfirmMatchResult,
  cpHostCreate,
  cpHostGenerateSchedule,
  cpHostDelete,
  cpHostSetStatus,
  cpEntryWithdraw,
  cpHostDeleteNotice,
  cpHostPostNotice,
  cpHostPublish,
  cpHostRecordResult,
  cpHostRescheduleMatch,
  cpHostSetMatchLive,
  cpHostSetMatchHighlights,
  cpHostShiftMatchDay,
  cpHostSwapMatches,
  cpHostCancelMatch,
  cpHostClearTieDecision,
  cpHostSetDivisionRules,
  cpHostEndCompetition,
  cpHostAssignStaff,
  cpHostExplainTie,
  cpHostRemoveStaff,
  cpHostResetMatch,
  cpHostResolveTie,
  cpHostRestoreCompetition,
  cpHostSetWalkover,
  cpHostUpdate,
  cpParticipantReport,
  cpHostCreateInvite,
  cpHostRevokeInvite,
  cpHostRotateInvite,
  cpHostAddCoHosts,
  cpHostLeaveCoHost,
  cpHostSwitchHostToClub,
  cpParticipantAcceptInvite,
  cpParticipantRecordView,
  cpParticipantRequestMyDataRemoval,
  cpHostModerate,
  cpHostReviewReport,
  type CpAcceptInviteResult,
  type CpAddCoHostsResult,
  type CpAssignSlotResult,
  type CpShuffleSlotsResult,
  type CpLeaveCoHostResult,
  type CpSwitchHostResult,
  type CpCreateInviteResult,
  type CpDataRemovalResult,
  type CpDeleteResult,
  type CpHostSetStatusInput,
  type CpModerateInput,
  type CpReviewStatus,
  type CpAddRosterByRepInput,
  type CpBulkAddRosterInput,
  type CpBulkAddRosterResult,
  type CpUnconfirmRosterResult,
  type CpUpdateRosterNicknameResult,
  type CpUpdateRosterPlayerInput,
  type StaffScoreRole,
  type CpForfeitSide,
  type CpGenerateScheduleInput,
  type CpGenerateScheduleResult,
  type CpHostCreateInput,
  type CpHostCreateResult,
  type CpHostUpdateInput,
  type CpJoinRosterInput,
  type CpPublishResult,
  type CpRegisterEntryInput,
  type CpReportInput,
  type CpReviewEntryInput,
  type CpRevertReviewResult,
  type TieMethod,
} from './data/cp-callables';
import type { CpLinkInput } from './data/cp-callables';
import type { HighlightItem, LiveLink } from './live-link/platforms';
import { CpCallError } from './data/cp-callables';
import type { PaymentStatusWrite } from './data/types';
import {
  cpEntryRecheckRosterAge,
  cpHostContinueWithdrawJob,
  cpHostRemoveDivision,
  cpHostUnpublish,
  cpHostSetRulesText,
  cpHostAddRulesFile,
  cpHostRemoveRulesFile,
  type CpContinueWithdrawJobResult,
  type CpRecheckRosterAgeResult,
  type CpRemoveDivisionResult,
  type CpUnpublishResult,
  type CpUpdateResult,
} from './data/cp-callables';
import type { RichDoc } from '@/ui/rich-text';

export interface CpActions {
  create(input: CpHostCreateInput): Promise<CpHostCreateResult>;
  /** 編輯已建立的賽事。分類可以改，只送有改的鍵。dryRun 只回受影響清單、不寫入；ackAffected 表示已知悉受影響隊伍。 */
  update(input: CpHostUpdateInput): Promise<CpUpdateResult>;
  /** 有報隊的組別走這支（批次退件），不允許用 update 清單省略；ack 必為 true。 */
  removeDivision(input: { cid: string; dvId: string; ack: true }): Promise<CpRemoveDivisionResult>;
  /** 續跑批次退件工作；回 done:true 表示處理完，false 表示還有下批。 */
  continueWithdrawJob(input: { cid: string }): Promise<CpContinueWithdrawJobResult>;
  /** 退回籌備：改回 draft 並退件所有報隊（只限主辦與管理員）；ack 必為 true。job.done 為 false 時用 continueWithdrawJob 續跑。 */
  unpublish(input: { cid: string; ack: true }): Promise<CpUnpublishResult>;
  /** 重新核對報隊名單的年齡（收緊規則後用）。 */
  recheckRosterAge(input: { cid: string; enId: string }): Promise<CpRecheckRosterAgeResult>;
  publish(input: { cid: string }): Promise<CpPublishResult>;
  registerEntry(input: CpRegisterEntryInput): Promise<unknown>;
  review(input: CpReviewEntryInput): Promise<unknown>;
  /** 預貼籤位（鎖定前；slot null＝清除）。 */
  assignSlot(input: { cid: string; dvId: string; enId: string; slot: number | null; ver: number }): Promise<CpAssignSlotResult>;
  /** 取消核准／取消拒絕：回到待審（鎖定前、首場前）。 */
  revertReview(input: { cid: string; enId: string }): Promise<CpRevertReviewResult>;
  joinRoster(input: CpJoinRosterInput): Promise<unknown>;
  addRosterByRep(input: CpAddRosterByRepInput): Promise<unknown>;
  /** 一鍵報名／手動勾選：代表把俱樂部或小組成員一次加進報隊名單（跳過原因只回六種）。 */
  bulkAddRoster(input: CpBulkAddRosterInput): Promise<CpBulkAddRosterResult>;
  leaveRoster(input: { cid: string; plId: string }): Promise<unknown>;
  updateRosterNickname(input: { cid: string; plId: string; nickname: string | null }): Promise<CpUpdateRosterNicknameResult>;
  syncRosterName(input: { cid: string; plId: string }): Promise<{ cid: string; plId: string; changed: boolean }>;
  /** 名單內編輯（代表與報隊教練）：背號、暱稱、位置、備註，只送有改的鍵。 */
  updateRosterPlayer(input: CpUpdateRosterPlayerInput): Promise<{ ok: true }>;
  confirmRoster(input: { cid: string; enId: string }): Promise<unknown>;
  /** changed:false＝原本就未確認，仍算成功。 */
  unconfirmRoster(input: { cid: string; enId: string }): Promise<CpUnconfirmRosterResult>;
  lockRosters(input: { cid: string }): Promise<unknown>;
  unlockRosters(input: { cid: string; reason: string; clearSchedule?: boolean }): Promise<unknown>;
  setPaymentStatus(input: { cid: string; enId: string; paymentStatus: PaymentStatusWrite }): Promise<unknown>;
  report(input: CpReportInput): Promise<unknown>;
  generateSchedule(input: CpGenerateScheduleInput): Promise<CpGenerateScheduleResult>;
  clearSchedule(input: { cid: string; dvId: string }): Promise<unknown>;
  swapSlots(input: { cid: string; dvId: string; slotA: number; slotB: number; version: number }): Promise<{ dvId: string; version: number }>;
  shuffleSlots(input: { cid: string; dvId: string; phase: 'pre' | 'drawn'; ver: number }): Promise<CpShuffleSlotsResult>;
  resizeDivision(input: { cid: string; dvId: string; maxTeams: number; clearSchedule?: boolean }): Promise<{ dvId: string; maxTeams: number; cleared: number }>;
  rescheduleMatch(input: {
    cid: string;
    mtId: string;
    expectedRev: number;
    kickoffAt: number | null;
    venueIdx: number | null;
    force?: boolean;
  }): Promise<unknown>;
  setMatchLive(input: { cid: string; mtId: string; links: CpLinkInput[]; expected: LiveLink[] }): Promise<unknown>;
  setMatchHighlights(input: { cid: string; mtId: string; items: CpLinkInput[]; expected: HighlightItem[] }): Promise<unknown>;
  shiftMatchDay(input: {
    cid: string;
    fromDate: string;
    toDate: string;
    reason: string;
    force?: boolean;
  }): Promise<unknown>;
  swapMatches(input: {
    cid: string;
    mtIdA: string;
    mtIdB: string;
    expectedRevA: number;
    expectedRevB: number;
    reason: string;
    force?: boolean;
  }): Promise<unknown>;
  postNotice(input: { cid: string; text: string }): Promise<{ noticeId: string }>;
  deleteNotice(input: { cid: string; noticeId: string }): Promise<unknown>;
  recordResult(input: {
    cid: string;
    mtId: string;
    expectedRev: number;
    score: { home: number; away: number };
    confirm: boolean;
    checkGoals?: boolean;
  }): Promise<unknown>;
  confirmMatchResult(input: { cid: string; mtId: string; expectedRev: number; checkGoals?: boolean }): Promise<unknown>;
  setWalkover(input: {
    cid: string;
    mtId: string;
    expectedRev: number;
    forfeitSide: CpForfeitSide;
    reason: string;
  }): Promise<unknown>;
  resetMatch(input: { cid: string; mtId: string; expectedRev: number; reason: string }): Promise<unknown>;
  cancelMatch(input: { cid: string; mtId: string; expectedRev: number; reason: string }): Promise<unknown>;
  endCompetition(input: { cid: string; reason: string }): Promise<unknown>;
  restoreCompetition(input: { cid: string; reason: string }): Promise<unknown>;
  resolveTie(input: {
    cid: string;
    dvId: string;
    groupId?: string;
    order: string[];
    method: TieMethod;
    reason: string;
    expectedVersion: number;
  }): Promise<unknown>;
  setDivisionRules(input: { cid: string; dvId: string; rules: Record<string, unknown>; reason?: string; allowDupJersey?: boolean }): Promise<unknown>;
  setRulesText(input: { cid: string; doc: RichDoc | null; expectedRev: number }): Promise<{ rev: number }>;
  addRulesFile(input: { cid: string; bucket: string; tmpPath: string; name: string; expectedRev: number }): Promise<{ rev: number; file: { id: string; name: string; size: number; at: number } }>;
  removeRulesFile(input: { cid: string; fileId: string; expectedRev: number }): Promise<{ rev: number }>;
  clearTieDecision(input: {
    cid: string;
    dvId: string;
    groupId?: string;
    teamIds?: string[];
    reason: string;
    expectedVersion: number;
  }): Promise<unknown>;
  explainTie(input: { cid: string; dvId: string; groupId?: string; teamIds: string[] }): Promise<unknown>;
  assignStaff(input: {
    cid: string;
    uid: string;
    roles: readonly StaffScoreRole[];
    matchIds: readonly string[];
    expiresAt?: number;
  }): Promise<unknown>;
  removeStaff(input: { cid: string; uid: string; roles?: readonly string[] }): Promise<unknown>;
  // 以下五支是第 4 步 K11／K12。必填（PM 11-20：cp-open-b 合併後 screen-fixtures 的 idleActions 已補上，取代原本選填＋missingAction）。
  createInvite(input: {
    cid: string;
    roles: readonly StaffScoreRole[];
    matchIds: readonly string[];
    expiresAt?: number;
  }): Promise<CpCreateInviteResult>;
  revokeInvite(input: { cid: string; ivId: string }): Promise<unknown>;
  /** 換新連結（舊連結作廢，不占額度）。 */
  rotateInvite(input: { cid: string; ivId: string }): Promise<CpCreateInviteResult>;
  /** 主辦直接把會員加為共同主辦（1～5 位）。 */
  addCoHosts(input: { cid: string; uids: readonly string[] }): Promise<CpAddCoHostsResult>;
  /** 共同主辦本人退出。 */
  leaveCoHost(input: { cid: string }): Promise<CpLeaveCoHostResult>;
  /** 個人主辦改成俱樂部主辦（單向）。 */
  switchHostToClub(input: { cid: string; hostTeamId: string }): Promise<CpSwitchHostResult>;
  acceptInvite(input: { cid: string; ivId: string; code: string }): Promise<CpAcceptInviteResult>;
  recordView(input: { cid: string }): Promise<{ cid: string; counted: boolean }>;
  moderate(input: CpModerateInput): Promise<unknown>;
  reviewReport(input: { cid: string; reportId: string; status: CpReviewStatus }): Promise<unknown>;
  /** 刪除整場賽事（cpHost delete）。刪到一半失敗時再呼叫一次即續刪。 */
  deleteCompetition(input: { cid: string }): Promise<CpDeleteResult>;
  /** 賽事延期、取消、延期後恢復（cpHost setStatus）。 */
  setCompetitionStatus(input: CpHostSetStatusInput): Promise<unknown>;
  /** 代表撤回報名（cpEntry withdrawEntry），連同這隊名單一併移除。 */
  withdrawEntry(input: { cid: string; enId: string }): Promise<unknown>;
  /** 本人移除自己的賽事資料（cpParticipant requestMyDataRemoval，設計 §4.11）。 */
  requestMyDataRemoval(): Promise<CpDataRemovalResult>;
}

export const liveCpActions: CpActions = {
  create: cpHostCreate,
  update: cpHostUpdate,
  publish: cpHostPublish,
  registerEntry: cpEntryRegister,
  review: cpEntryReview,
  assignSlot: cpEntryAssignSlot,
  revertReview: cpEntryRevertReview,
  joinRoster: cpEntryJoinRoster,
  addRosterByRep: cpEntryAddRosterByRep,
  bulkAddRoster: cpEntryBulkAddRoster,
  leaveRoster: cpEntryLeaveRoster,
  updateRosterNickname: cpEntryUpdateRosterNickname,
  syncRosterName: cpEntrySyncRosterName,
  updateRosterPlayer: cpEntryUpdateRosterPlayer,
  confirmRoster: cpEntryConfirmRoster,
  unconfirmRoster: cpEntryUnconfirmRoster,
  lockRosters: cpEntryLockRosters,
  unlockRosters: cpEntryUnlockRosters,
  setPaymentStatus: cpEntrySetPaymentStatus,
  report: cpParticipantReport,
  generateSchedule: cpHostGenerateSchedule,
  clearSchedule: cpHostClearSchedule,
  swapSlots: cpHostSwapSlots,
  shuffleSlots: cpHostShuffleSlots,
  resizeDivision: cpHostResizeDivision,
  rescheduleMatch: cpHostRescheduleMatch,
  setMatchLive: cpHostSetMatchLive,
  setMatchHighlights: cpHostSetMatchHighlights,
  shiftMatchDay: cpHostShiftMatchDay,
  swapMatches: cpHostSwapMatches,
  postNotice: cpHostPostNotice,
  deleteNotice: cpHostDeleteNotice,
  recordResult: cpHostRecordResult,
  confirmMatchResult: cpHostConfirmMatchResult,
  setWalkover: cpHostSetWalkover,
  resetMatch: cpHostResetMatch,
  cancelMatch: cpHostCancelMatch,
  endCompetition: cpHostEndCompetition,
  restoreCompetition: cpHostRestoreCompetition,
  resolveTie: cpHostResolveTie,
  setDivisionRules: cpHostSetDivisionRules,
  setRulesText: cpHostSetRulesText,
  addRulesFile: cpHostAddRulesFile,
  removeRulesFile: cpHostRemoveRulesFile,
  clearTieDecision: cpHostClearTieDecision,
  explainTie: cpHostExplainTie,
  assignStaff: cpHostAssignStaff,
  removeStaff: cpHostRemoveStaff,
  createInvite: cpHostCreateInvite,
  revokeInvite: cpHostRevokeInvite,
  rotateInvite: cpHostRotateInvite,
  addCoHosts: cpHostAddCoHosts,
  leaveCoHost: cpHostLeaveCoHost,
  switchHostToClub: cpHostSwitchHostToClub,
  removeDivision: cpHostRemoveDivision,
  continueWithdrawJob: cpHostContinueWithdrawJob,
  unpublish: cpHostUnpublish,
  recheckRosterAge: cpEntryRecheckRosterAge,
  acceptInvite: cpParticipantAcceptInvite,
  recordView: cpParticipantRecordView,
  moderate: cpHostModerate,
  reviewReport: cpHostReviewReport,
  deleteCompetition: cpHostDelete,
  setCompetitionStatus: cpHostSetStatus,
  withdrawEntry: cpEntryWithdraw,
  requestMyDataRemoval: cpParticipantRequestMyDataRemoval,
};
