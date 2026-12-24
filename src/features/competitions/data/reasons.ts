// reason → i18n 鍵。契約 §5 全部列出；未知 reason 回通用失敗鍵。
// 畫面不得顯示英文代碼，呼叫端用這個鍵拿繁中文案。
//
// ASSUMPTION: 契約只逐字指定「俱樂部資料同步中」、「名稱包含不允許的字詞」、
// 「名單已鎖定，不能再修改」與其他一律「操作失敗，請稍後再試」。
// 其餘 reason 的句子依代碼語意撰寫，七語先放同一份繁中。
// BIRTHDAY_REQUIRED 的「導去補生日」是下一張卡的畫面行為，文案用「請先補上生日」。

export const CP_REASON_CODES = [
  'INTERNAL_PERIOD',
  'INTERNAL_COMPETITION',
  'NOT_HOST',
  'NOT_CREATOR',
  'NOT_PRIMARY_HOST',
  'NOT_CLUB_REP',
  'NOT_CLUB_MEMBER',
  'CLUB_SYNC_PENDING',
  'BANNED_WORD',
  'HOST_QUOTA_ACTIVE',
  'HOST_QUOTA_30D',
  'FEE_NOT_ALLOWED',
  'PAYMENT_NOT_ALLOWED',
  'CLUB_QUOTA_ACTIVE',
  'REG_NOT_OPEN',
  'REG_CLOSED',
  'ENTRY_EXISTS',
  'ENTRY_RETRY_LIMIT',
  'DIVISION_FULL',
  'DIVISION_APPROVED_FULL',
  'ROSTER_FULL',
  'ROSTER_SIZE',
  'ROSTERS_LOCKED',
  'COMPETITION_STARTED',
  'BIRTHDAY_REQUIRED',
  'BIRTHDAY_INVALID',
  'AGE_NOT_ELIGIBLE',
  'REAL_NAME_REQUIRED',
  'GUARDIAN_CONSENT_REQUIRED',
  'MINOR_PUBLIC_NAME',
  'PRIVACY_ACK_REQUIRED',
  'ALREADY_IN_ROSTER',
  'NUMBER_TAKEN',
  'PLAYER_DUPLICATE',
  'TEAM_NAME_MISMATCH',
  'REPORT_RATE_LIMITED',
  'SCHEDULE_ORDER',
  'SCHEDULE_PAST',
  'FIELD_REQUIRED',
  'FIELD_LENGTH',
  'FIELD_RANGE',
  // 第 3 步（契約 §2）。UNKNOWN_FIELD 仍走通用失敗鍵，不另列。
  'SCHEDULE_UNPLACED',
  'REV_CONFLICT',
  'COMPETITION_ENDED',
  'SCHEDULE_EXISTS',
  'SCORE_MISMATCH',
  // match-host 會丟的代碼。七語文案都先放繁中。
  'RESULTS_EXIST',
  'ROSTERS_NOT_LOCKED',
  'MATCH_STATE',
  'MATCH_NOT_STARTED',
  'MATCH_NOT_SCHEDULED',
  'TEAMS_RANGE',
  'TOO_MANY_MATCHES',
  'SCHEDULE_OUT_OF_RANGE',
  'NOTHING_TO_RESET',
  'SCHEDULE_REQUIRED',
  'STATUS_NOT_EDITABLE',
  'MATCH_NOT_FOUND',
  'DIVISION_NOT_FOUND',
  // Opus 複審 P3：使用者看得到的其餘 match-host 代碼。FIELD_TYPE、FIELD_FORMAT 各自有句子。
  'COMPETITION_HIDDEN',
  'COMPETITION_DELETING',
  // 刪除賽事（host.ts deleteCompetition）。
  'DELETE_AFTER_START',
  'DELETE_FAILED',
  'MATCH_CORRUPT',
  'SCHEDULE_REPLACE_TOO_LARGE',
  'TIMELINE_TOO_LONG',
  // §3.272 F1 取消、結束、恢復。
  'NOT_ADMIN',
  'COMPETITION_NOT_ENDED',
  'RESTORE_NOT_ALLOWED',
  // §3.272 F3 同分裁定與查詢。FIELD_FORMAT 以前走通用文案，契約有列，這裡改對到自己的句子。
  'TIE_NOT_PENDING',
  'TIE_DECISION_EXISTS',
  'TIE_NOT_SAME_POINTS',
  'TIE_NO_DECISION',
  'STANDING_NOT_FOUND',
  'STANDING_CORRUPT',
  'TEAM_NOT_IN_STANDING',
  'BAD_ID',
  'FIELD_ENUM',
  'FIELD_FORMAT',
  // §3.272 F2 賽程彈性、F4 公告與聯絡。對照契約錯誤表。
  'SCHEDULE_CONFLICT',
  'SCHEDULE_DAY_TOO_LARGE',
  'NOTHING_TO_SHIFT',
  'NOTICE_LIMIT',
  'NOTICE_NOT_FOUND',
  'FIELD_TYPE',
  // 第 4 步指派（K2）。COMPETITION_CLOSED 保留原句（STATUS_NOT_EDITABLE 12-13 改成發布提示，不共用）。
  'STAFF_NOT_FOUND',
  'STAFF_PROTECTED',
  'FORBIDDEN',
  'COMPETITION_CLOSED',
  // 第 4 步 K11 邀請、K12 下架與檢舉處理。
  'INVITE_LIMIT',
  'INVITE_NOT_FOUND',
  'INVITE_NOT_OPEN',
  'INVITE_INVALID',
  'INVITE_REVOKED',
  'INVITE_USED',
  'INVITE_EXPIRED',
  // 12-08 換新連結：同一張邀請換連結次數上限。
  'INVITE_ROTATE_LIMIT',
  'NO_CHANGE',
  'REPORT_NOT_FOUND',
  // 賽事封面圖（cpHost create／update 的 cover 欄；field 是 cover、cover.url 或 cover.thumb）。
  'COVER_URL_NOT_ALLOWED',
  // 編輯賽事（host.ts updateCompetition 的組別清單）。
  'DIVISION_HAS_ENTRIES',
  'DIVISION_RULES_LOCKED',
  'DIVISION_BELOW_APPROVED',
  // 主辦賽事開關關閉（host.ts createCompetition，顧問 §3.612）。文案與建賽頁 hostDisabled 同一句。
  'HOST_DISABLED',
  // CP-PO-05／08：延期取消、撤隊、球員退出
  'STATUS_TRANSITION',
  'NOT_ROSTER_OWNER',
  'NICK_EDIT_LIMIT',
  'NICKNAME_NOT_ALLOWED',
  'ENTRY_STATE',
  'PLAYER_NOT_FOUND',
  'COMPETITION_NOT_OPEN',
  // 本人移除賽事資料（cpParticipant requestMyDataRemoval，設計 §4.11）。
  'REMOVAL_RATE_LIMITED',
  // 一致性盤點 #7／文案盤點 A9：後端會回、使用者看得到但原本走通用失敗的代碼。
  'ENTRY_NOT_APPROVED',
  'NOT_DRAFT',
  'DIVISION_REQUIRED',
  'PENALTY_MISMATCH',
  'ENTRY_NOT_FOUND',
  'COMPETITION_NOT_FOUND',
  'ALREADY_HOST',
  'ALREADY_COHOST',
  'COHOST_LIMIT',
  'INVITE_ISSUER_GONE',
  'REASON_REQUIRED',
  'SIGN_IN_REQUIRED',
  'HOST_PERMISSION_UNAVAILABLE',
  'SCHEDULE_SPAN',
  'SCHEDULE_TOO_FAR',
  'DIVISION_NAME_DUPLICATE',
  'LIVE_LINK_NOT_ALLOWED',
  'LIVE_LINK_DUP',
  'LIVE_CHANGED',
  'FIELD_DUPLICATE',
  // 觀眾直播（cpParticipant shareFanLive／reportFanLive、cpHost removeFanLive）。
  'FAN_LIVE_DISABLED',
  'ACCOUNT_UNAVAILABLE',
  'FAN_LIVE_OFF',
  'FAN_LIVE_NO_KICKOFF',
  'FAN_LIVE_TOO_EARLY',
  'FAN_LIVE_TOO_LATE',
  'FAN_LIVE_BLOCKED',
  'FAN_LIVE_SELF_REPORT',
  'FAN_LIVE_EDIT_LIMIT',
  'FAN_LIVE_DAILY_LIMIT',
  'FAN_LIVE_TOO_FAST',
  'FAN_LIVE_FULL',
  'FAN_LIVE_DUP',
  'FAN_LIVE_NOT_FOUND',
  // 籤位模型 S1：對戰隊伍還沒抽籤（recordResult／setWalkover／confirmMatchResult／cancelMatch，設計書 sched-slot §2.7）。
  'TEAMS_PENDING',
  // 籤位模型 S2：鎖定＝抽籤補位（cpEntry lockRosters）、編輯賽事擋有賽程的組（cpHost update，設計書 sched-slot §2.3、§3.5）。
  'ENTRIES_PENDING',
  'SLOTS_UNFILLED',
  'DIVISION_SCHEDULED',
  // 籤位模型 S3：對調籤位
  'SCHEDULE_CHANGED',
  'SLOTS_NOT_FILLED',
  'SLOT_HAS_RESULT',
  // 俱樂部小組第二段（cpEntry registerEntry／joinRoster／管理報隊）：以小組報名與教練報的隊。七語都放同一份繁中（顧問 §3.444）。
  'SUBGROUP_NOT_FOUND',
  'NOT_SUBGROUP_MEMBER',
  'NOT_CLUB_STAFF',
  'SUBGROUP_REMOVED',
  'NOT_ENTRY_MANAGER',
  'MAIN_DB_UNAVAILABLE',
  // 第二段：俱樂部報名的重複檢查保底查詢超量（resource-exhausted）。
  'ENTRY_SCAN_LIMIT',
  // 賽事規則頁：主辦改組別規則（cpHost setDivisionRules）。
  'RULES_LOCKED',
  'STANDINGS_MISMATCH',
  // 共同主辦直接新增／退出（cpHost addCoHosts／leaveCoHost）
  'COHOST_SELF',
  'COHOST_IS_HOST',
  'USER_NOT_FOUND',
  'COHOST_TARGET_NO_ACCESS',
  'COHOST_ADD_RATE',
  'COHOST_ADD_COMP_LIMIT',
  'NOT_COHOST',
  // 個人主辦改成俱樂部主辦（cpHost switchHostToClub）
  'HOST_ALREADY_CLUB',
  // FC-B：無年齡限制的組別收到生日／未成年同意；名單需調整；收緊影響；批次退件；刪組。
  'BIRTHDAY_NOT_NEEDED',
  'GUARDIAN_NOT_NEEDED',
  'FILL_NOT_ALLOWED',
  'ROSTER_NEEDS_FIX',
  'ROSTERS_NEED_FIX',
  // 鎖定名單：已核准隊伍名單人數未達組別下限（站長 12-09，顧問 §3.1520）
  'ROSTERS_SHORT',
  'TIGHTEN_ACK_REQUIRED',
  'TIGHTEN_SCAN_LIMIT',
  'ACK_REQUIRED',
  'DIVISION_LAST',
  'WITHDRAW_IN_PROGRESS',
  // 預貼籤位、取消核准／取消拒絕（cpEntry assignSlot／revertReview）。
  'PRESLOT_CHANGED',
  'SLOT_MODE_REQUIRED',
  'DIVISION_REMOVING',
  'CLUB_NOT_FOUND',
  // 補充規則（cpHost setRulesText／addRulesFile／removeRulesFile）
  'RICH_INVALID',
  'URL_NOT_ALLOWED',
  'TOO_MANY',
  'FILE_NOT_PDF',
  'FILE_TOO_LARGE',
  'FILE_UNSAFE',
  'FILE_NOT_FOUND',
  'BAD_PATH',
  'BAD_BUCKET',
  'STORAGE_UNAVAILABLE',
] as const;

export type CpReasonCode = (typeof CP_REASON_CODES)[number];

const CODE_SET: ReadonlySet<string> = new Set(CP_REASON_CODES);

/** 未知 reason（含 Callable 轉出來的 UNKNOWN）用的鍵。 */
export const CP_REASON_FALLBACK_KEY = 'competitions.reason.UNKNOWN';

/** 已知 reason 回 competitions.reason.<CODE>；其他回通用失敗鍵。 */
export function cpReasonKey(reason: string): string {
  if (CODE_SET.has(reason)) return `competitions.reason.${reason}`;
  return CP_REASON_FALLBACK_KEY;
}
