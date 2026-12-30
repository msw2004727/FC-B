// 賽事第 2 步讀取模型。欄位照後端契約 §3；根文件沒有 hostUid。
// 文件 id 是 Firestore 文件名稱，不是儲存欄位。
import type { HighlightItem, LiveLink, SummaryLiveLink } from '../live-link/platforms';

export type HostType = 'personal' | 'club';
export type CompetitionSport = 'football';
export type CompetitionTimezone = 'Asia/Taipei';
export type MapProvider = 'google' | 'manual';
export type CompetitionStatus = 'draft' | 'published' | 'postponed' | 'cancelled';
export type PlayersOnField = 5 | 7 | 8 | 9 | 11;
export type EntryStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';
export type PaymentStatus = 'none' | 'pending' | 'paid' | 'refunded';
/** setPaymentStatus 只接受這兩個值（契約 §6）。讀取模型的 paymentStatus 較寬。 */
export type PaymentStatusWrite = 'none' | 'paid';
export type RosterPositionCode = 'GK' | 'DF' | 'MF' | 'FW' | 'custom';
export type ReportReason = 'impersonation' | 'fake' | 'inappropriate' | 'privacy' | 'other';
/** 主辦身分只有 host／coHost。沒有 creator 角色（契約 §4，站長選乙）。 */
export type StaffRole = 'host' | 'coHost';
export type MineRole = 'host' | 'coHost' | 'rep' | 'player';
/** 根文件 category。缺值視為 league（categoryOf）。 */
export type CompetitionCategory = 'league' | 'cup' | 'friendly';
export type MatchStatus =
  | 'scheduled'
  | 'postponed'
  | 'live'
  | 'halftime'
  | 'finished'
  | 'confirmed'
  | 'walkover'
  | 'cancelled';
/** 手動裁定或抽籤登錄。列上 decidedBy 與此相同。 */
export type TieDecisionMethod = 'host' | 'drawLots';
/** 積分排序捷徑。省略時畫面用對戰優先（h2hFirst）。 */
export type StandingRanking = 'h2hFirst' | 'goalDiffFirst';
export type MatchSideName = 'home' | 'away';
/** 公告作者。host 占主辦 20 則；system 另計，不占這 20 則。 */
export type NoticeKind = 'host' | 'system';

/** 賽事根文件 notices 的一則。沒有這個欄位時讀成空陣列。 */
export interface CompetitionNotice {
  id: string;
  text: string;
  kind: NoticeKind;
  /** 伺服器時鐘，毫秒。 */
  at: number;
  /** 稽核雜湊。不寫 uid。 */
  by: string | null;
}

export interface Venue {
  name: string;
  address?: string;
  lat?: number;
  lng?: number;
  mapPlaceId?: string;
  mapProvider?: MapProvider;
}

export interface DivisionInput {
  dvId?: string;
  name: string;
  playersOnField: PlayersOnField;
  maxTeams: number;
  rosterMin: number;
  rosterMax: number;
  minAge?: number;
  maxAge?: number;
  requireRealName?: boolean;
  allowDupJersey?: boolean;
  feePerTeam?: number;
}

/** 贊助商分級（站長 12-08）：title＝冠名、major＝主要；沒有這鍵＝一般贊助。 */
export type SponsorTier = 'title' | 'major';
export interface Sponsor {
  name: string;
  tier?: SponsorTier;
}
/** 各類筆數與名稱長度上限（與 functions-cp validate.ts 的 LIMITS.orgs* 相同）。 */
export const ORG_LIMITS = Object.freeze({ co: 10, guide: 10, sponsors: 40, nameMax: 30, titleMax: 3 });
/** 主辦以外的單位（站長 12-08）：協辦方、指導單位、贊助商，各自照主辦輸入的順序。舊賽事沒有這欄。 */
export interface CompetitionOrgs {
  co: string[];
  guide: string[];
  sponsors: Sponsor[];
}
/** 三類都空（表單預設值；不可變，編輯一律產生新陣列）。 */
export const NO_ORGS: CompetitionOrgs = Object.freeze({ co: [], guide: [], sponsors: [] }) as unknown as CompetitionOrgs;

/** 賽事封面的 Firebase Storage 下載網址（同一個 images/competitions/c_… 資料夾）。 */
export interface CompetitionCover {
  url: string;
  thumb: string;
  /** 清單卡用的 800×300（顧問設計稿「卡片縮圖與載入策略」第 5 節）；選填，新上傳一律有，舊賽事沒有。 */
  card?: string;
}

/** 根文件。沒有 hostUid（主辦身分在 staff/{uid}.roles）。 */
export interface CompetitionDoc {
  id: string;
  /** 瀏覽次數（cpParticipant recordView 計：每人每天一次，站長 12-11）。缺欄或格式不對是 0。 */
  viewCount?: number;
  name: string;
  /** 記分規則，只有足球。畫面上的運動看 sportTag。 */
  sport: CompetitionSport;
  /** 運動標籤（站長 12-23）。舊賽事沒有；讀取用 present.ts#sportTagOf，缺值視為足球。 */
  sportTag?: string;
  hostType: HostType;
  hostTeamId: string | null;
  hostDisplay: string | null;
  visibility: string;
  status: CompetitionStatus;
  statusReason: string | null;
  hidden: boolean;
  /**
   * 封面圖（主辦上傳，選填；url 1200×450、thumb 224×168、card 800×300 選填）。舊文件沒有這欄。
   * 下架時主辦仍讀得到，畫面用 data/cover.ts#shownCover 判斷要不要畫。
   */
  cover?: CompetitionCover | null;
  /** 管理員下架原因（2～200 字）。恢復後是 null；舊文件沒有這欄。一般人讀不到下架的根文件。 */
  hiddenReason?: string | null;
  /** 下架時間（毫秒）。恢復後是 null。 */
  hiddenAt?: number | null;
  /**
   * 刪除到一半的封鎖時間（毫秒）。deleteCompetition 先寫 hidden＋deletingAt 再刪子集合，根文件最後才刪；
   * 有值代表上次中途失敗，主辦／管理員可再按一次續刪。舊文件沒有這欄。
   */
  deletingAt?: number | null;
  /** 補充規則最後更新時間（毫秒）。沒有＝沒有 texts/rules，不讀。 */
  rulesTextAt?: number | null;
  regOpenAt: number;
  regCloseAt: number;
  firstMatchAt: number;
  lastMatchAt: number;
  endedAt: number | null;
  /**
   * confirm：全部場次解決後由觸發器寫，沒有 endReason。
   * host：主辦手動結束。auto：每日自動結束（本步只允許管理員恢復）。
   */
  endedBy: 'confirm' | 'host' | 'auto' | null;
  /** 只在手動結束時有原因。恢復時清成 null。 */
  endReason: string | null;
  rostersLockedAt: number | null;
  ageBasisAt: number | null;
  timezone: string;
  venues: Venue[];
  feeNote: string | null;
  liveLinks: string[];
  /** 主辦關閉觀眾分享直播才是 false；沒有這個鍵＝開放。 */
  fanLive?: false;
  /** 公開聯絡文字。沒有或空白讀成 null。 */
  contactNote: string | null;
  /** 協辦方、指導單位、贊助商（站長 12-08）。三類都空時不放這個鍵。 */
  orgs?: CompetitionOrgs;
  /** 沒有這個欄位時是空陣列（舊賽事）。 */
  notices: CompetitionNotice[];
  /**
   * 第一次把末場往後延之前的原本 lastMatchAt。
   * 沒有時，60 天上限從目前 lastMatchAt 算。
   */
  lastMatchOriginAt: number | null;
  stateVersion: number;
  /** 缺值視為 league。讀取時已用 categoryOf 補上，不會是 undefined。 */
  category: CompetitionCategory;
  /**
   * 批次退件中被實體刪除的組別（含名字快照）。有報隊文件的組別走 removeDivision 時寫進來，
   * 報隊清單用它在「已移除的組別」顯示原組別名稱。沒有就不放這個鍵。
   */
  removedDivisions?: Array<{ dvId: string; name: string }>;
  /**
   * 第一次發布的時間（毫秒）。再次發布不改（另寫 republishedAt），退回籌備也保留；
   * 所以 draft＋有這欄＝發布過又退回（畫面寫「暫不公開」）。沒發布過不放這個鍵。
   */
  publishedAt?: number;
  /** 批次退件工作：removeDivision 建立、continueWithdrawJob 續跑；null 表示已結束或沒有。 */
  withdrawJob?: { id: string; cause: 'divisionRemoved' | 'unpublished' | 'rulesTightened' } | null;
}

/** 補充規則 PDF 附件（texts/rules.files 一項）。 */
export interface RulesFile { id: string; name: string; size: number; at: number; bucket: string }
/** competitions/{cid}/texts/rules。doc 不可信，交給 RichTextView／編輯器自己過濾。 */
export interface RulesTextDoc { doc: unknown; files: RulesFile[]; rev: number; updatedAt: number | null }

export interface DivisionDoc {
  dvId: string;
  name: string;
  playersOnField: PlayersOnField;
  maxTeams: number;
  rosterMin: number;
  rosterMax: number;
  minAge: number | null;
  maxAge: number | null;
  requireRealName: boolean;
  /** 同隊允許重複背號（站長 12-07）；文件缺值讀成 false（不允許）。 */
  allowDupJersey: boolean;
  feePerTeam: number;
  entryCount: number;
  approvedCount: number;
  order: number;
  /**
   * divisions.schedule.ranking。沒有賽程、或缺欄，是 null。
   * 進行中與已結束首屏不讀組別時，這個欄位不在手上。
   */
  ranking: StandingRanking | null;
  /**
   * divisions.schedule.matchCount：上次產生的場次數（clearSchedule 會刪掉 schedule，回 0）。
   * 只給「產生賽程會取代 N 場」用；沒讀到組別或舊資料是 undefined。
   */
  scheduledMatches?: number;
  /**
   * 籤位模型 S2：divisions.schedule.mode === 'slot'（S2 起產生的賽程）。沒有賽程或舊賽程是 false／undefined；
   * 舊賽程視為已補位（設計書 sched-slot §6）。
   */
  slotMode?: boolean;
  /** 籤位模型 S2：divisions.schedule.draw 存在＝這組已抽籤補位。slotMode 且沒有 draw＝待抽籤。 */
  slotDrawn?: boolean;
  /** divisions.schedule.seed：上次產生用的 seed。排賽程「沿用目前對戰」帶回去，對戰組合與輪次不變。沒有賽程或格式不對是 null。 */
  schedSeed?: number | null;
  /** divisions.schedule.legs、schedule.slotCount：判斷「沿用目前對戰」是否還成立（賽制、隊數改了就不能沿用）。沒有是 null。 */
  schedLegs?: 1 | 2 | null;
  schedSlots?: number | null;
  /** 籤位模型 S3：divisions.schedule.version（對調籤位的樂觀鎖）。沒有賽程是 0。 */
  schedVersion?: number;
  /** 籤位模型 S3：schedule.draw.slots（index 0＝籤位 1，值是 enId）。沒抽籤或格式不對是空陣列。 */
  drawSlots?: string[];
  /** 預貼籤位：divisions.preSlots（鍵 '1'..'16'→enId）。鎖定前主辦指定；沒有或格式不對是 {}。 */
  preSlots?: Record<string, string>;
  /** divisions.preSlotsVer（預貼籤位的樂觀鎖），缺欄 0。 */
  preSlotsVer?: number;
  /** 籤位模型 S3（1b）：divisions.schedule.breakStart／breakEnd（HH:MM）。沒存是 null。排賽程頁切到這組時帶入。 */
  schedBreak?: { start: string; end: string } | null;
  /** 休息／活動時段（站長 12-08）：divisions.schedule.breaks，依日期、開始排序。沒存是空陣列。 */
  schedBreaks?: SchedBreak[];
  /** 規則頁：divisions.rules 原文與 schedule.matchMinutes。交給 resolveDivisionRules 補預設；沒讀到組別是 undefined。 */
  rulesRaw?: Record<string, unknown> | null;
  matchMinutes?: number | null;
  /** 後端已套用的年齡規則版本；沒有是舊資料。收緊規則掃描時用。 */
  ageRuleVer?: number;
  /** 後端批次刪組期間存在；只收布林。畫面看到就停用該組操作。 */
  removingAt?: boolean;
}

export interface EntryDoc {
  id: string;
  dvId: string;
  teamId: string;
  name: string;
  status: EntryStatus;
  rosterCount: number;
  rosterConfirmed: boolean;
  /** https 網址或 null。不是 https 的值讀成 null。沒有 coverImage。 */
  teamLogo: string | null;
  /** 小組隊的小組名快照（俱樂部小組第二段 §3.1）。俱樂部報名與舊報隊沒有這欄。顯示隊名時小組段不縮。 */
  subgroupName?: string;
  /** 小組隊的小組 id（名單頁批量新增用來找小組成員）。俱樂部報名與舊報隊沒有這欄。 */
  subgroupId?: string;
  /** 誰報的（第二段 §3.1）：'rep' 代表、'coach' 教練。舊報隊沒有這欄＝代表報的。公開文件不放 uid。 */
  regRole?: 'rep' | 'coach';
  /** 收緊規則後待調整；只在 pending／approved 有意義。代表看到就顯示待調整橫列。 */
  fixNeeded?: boolean;
}

export interface EntryPrivateDoc {
  id: string;
  teamId: string;
  contactName: string | null;
  contactPhone: string | null;
  paymentStatus: PaymentStatus;
  reviewNote: string | null;
  /** 報隊者 uid 與身分（教練管理自己報的隊用；有值才帶）。只在前端比對是不是自己，畫面不顯示。 */
  registeredByUid?: string;
  regRole?: 'rep' | 'coach';
}

export type CpRosterRole = 'host' | 'coHost' | 'referee' | 'scorer';
export const CP_ROSTER_ROLES: readonly CpRosterRole[] = ['host', 'coHost', 'referee', 'scorer'];

/** 公開名單投影：displayName、number、position、positionText、isMinor。 */
export interface RosterPublicDoc {
  id: string;
  enId: string;
  displayName: string;
  number: number | null;
  position: RosterPositionCode | null;
  positionText: string | null;
  isMinor: boolean;
  /** 原始暱稱快照（伺服器向 LINE 取得；舊資料、未成年、代填沒有）。 */
  originalName?: string | null;
  /** 本人改的暱稱；沒改是 null。 */
  nickname?: string | null;
  /** 原始暱稱來源：line＝LINE 暱稱；profile＝退路（會員顯示名）。畫面不顯示。 */
  nameSource?: 'line' | 'profile' | null;
  /** 身分快照（伺服器寫；舊資料沒有 → 當 user）。 */
  role?: string | null;
  /** 本賽事職務快照（伺服器觸發器寫，固定順序 host→coHost→referee→scorer；沒有就沒有欄位）。 */
  cpRoles?: CpRosterRole[];
  /** 這一隊所屬俱樂部的職位快照（伺服器寫；主席＞經理＞教練取最高一個；沒有就沒有欄位）。 */
  clubRole?: 'captain' | 'leader' | 'coach' | null;
}

/**
 * 名單私密文件。
 * ASSUMPTION: 契約只寫查詢條件 uid，沒有列出其他欄位，這裡不自創。
 */
export interface RosterPrivateDoc {
  id: string;
  uid: string;
}

/** 一隊名單的私密欄（名單頁批量新增與編輯球員用）：uid 代填列是 null；note 只有代表、報隊教練與本人讀得到。 */
export interface RosterPrivateOfEntry {
  id: string;
  uid: string | null;
  note: string | null;
  /** 補資料提醒用（站長 12-09）：真名只帶「有沒有填」，不把真名帶進畫面狀態。 */
  isMinor?: boolean;
  guardianConsent?: boolean | null;
  hasRealName?: boolean;
  ageEligible?: boolean | null;
  ageUnknown?: boolean;
  source?: string | null;
  /** 已去識別（removedAt）：不再提醒、也補不了。 */
  removed?: boolean;
}

/** cpMine/{uid}/items。roles 含 host／rep／player；host true 表示我發起的。 */
export interface CpMineItem {
  id: string;
  /** ASSUMPTION: 沒有 cid 欄位時用文件 id。 */
  cid: string;
  roles: MineRole[];
  host: boolean;
  /** 有名稱就不用再讀賽事文件。舊文件可能沒有這個欄。 */
  name?: string;
  /** 管理員下架時後端同步寫入的鏡像（只有布林，不含原因）。舊索引沒有這欄＝未知，當作未下架。 */
  hidden?: boolean;
  /** 缺值視為 league。讀取時已用 categoryOf 補上。 */
  category: CompetitionCategory;
  /** 賽事的運動標籤。舊索引沒有這欄，當足球。 */
  sportTag?: string;
  /** 我在這場賽事登錄的名單列 id（後端 prepareMine 的 plIds）。公開名單沒有 uid，靠這個認出自己那一列。只收非空字串；沒有就省略。 */
  plIds?: string[];
}

export interface LaunchDoc {
  isPublic: boolean;
  bannedWords: string[];
}

/**
 * 主辦身分。
 * ASSUMPTION: 契約 §3 寫在 staff/{uid}.roles，讀取表沒有獨立一列，仍做成一個讀取方法要用的型別。
 * roles 只收 host／coHost；文件若帶 creator 會在讀取時濾掉。
 */
export interface StaffDoc {
  uid: string;
  roles: StaffRole[];
  /**
   * 後端 K10 依加入先後配發，不回收。建賽主辦為 1。
   * 讀取只留正整數；缺欄、0、負數、小數、非數字都丟掉。
   */
  memberNo?: number;
}

/** 指派讀取用。含記分角色。與 StaffDoc 分開，既有 getStaff 仍只留 host／coHost。 */
export type StaffAssignmentRole = 'host' | 'coHost' | 'scorer' | 'referee';

export interface StaffAssignment {
  uid: string;
  roles: StaffAssignmentRole[];
  matchIds: string[];
  /** 沒有到期是 null。毫秒。 */
  expiresAt: number | null;
  /**
   * 後端 K10 依加入先後配發，不回收。建賽主辦為 1。
   * 讀取只留正整數；缺欄、0、負數、小數、非數字都丟掉。
   */
  memberNo?: number;
  /** 接受邀請時伺服器寫入的顯示名（≤30 字）。null 或缺值時畫面退回「成員 N」。 */
  displayName?: string | null;
}

/** 記分邀請（competitions/{cid}/invites/{ivId}）。主辦、共同主辦可讀。不含代碼，也不含 uid。 */
export type InviteStatus = 'open' | 'used' | 'revoked';

export interface InviteDoc {
  id: string;
  roles: ('scorer' | 'referee')[];
  matchIds: string[];
  /** 毫秒。 */
  expiresAt: number | null;
  status: InviteStatus;
  createdAt: number | null;
  usedAt: number | null;
  usedMemberNo: number | null;
  /** sha256(代碼) 小寫十六進位。只用來核對本機記住的代碼是否還是現行的（另一台裝置可能換過連結）。 */
  codeHash?: string | null;
}

/** 檢舉紀錄（competitions/{cid}/reports/{reportId}，只有管理員可讀）。刻意不帶 reporterUid。 */
export type ReportReviewStatus = 'open' | 'resolved' | 'dismissed';

export interface ReportDoc {
  id: string;
  reason: ReportReason;
  detail: string | null;
  count: number;
  lastAt: number | null;
  status: ReportReviewStatus;
  reopened: boolean;
  /** 觀眾直播的檢舉才有下面四個（mtId、影片代號、當時暱稱）。 */
  kind?: 'fanLive';
  mtId?: string;
  vid?: string;
  nick?: string;
}

/** 邀請與檢舉清單上限（Rules：invites list limit ≤ 100）。 */
export const CP_INVITE_LIST_LIMIT = 30;
export const CP_REPORT_LIST_LIMIT = 50;

export interface MatchSide {
  /** 籤位模型：待定場次（籤位未補）teamId 是 null、name 是空字串，只有 slot。舊場次沒有 slot。 */
  teamId: string | null;
  name: string;
  slot?: number;
}

export interface MatchScore {
  home: number;
  away: number;
}

/** 契約 §1.2 的 result。winner／method 伺服器沒有逐項列舉，先照字串收。 */
export interface MatchResult {
  winner: string | null;
  method: string | null;
  homePoints: number;
  awayPoints: number;
}

export interface MatchClock {
  startedAt: number | null;
  pausedSec: number;
  running: boolean;
  period: string;
}

/**
 * 公開場次。時間是毫秒。penaltyScore 第 3 步一律 null（循環賽不收 PK）。
 * id 是文件 id（mt_…）。
 */
export interface MatchDoc {
  id: string;
  divisionId: string;
  stageId: string;
  groupId: string;
  round: number;
  matchNo: number;
  label: string | null;
  matchKey: string | null;
  kickoffAt: number | null;
  venueIdx: number | null;
  venueName: string | null;
  home: MatchSide;
  away: MatchSide;
  /** 兩邊都有隊伍才有兩筆；待定場次（籤位未補）是空陣列。 */
  teamIds: string[];
  score: MatchScore;
  penaltyScore: null;
  status: MatchStatus;
  rev: number;
  resetRev: number;
  lock: { locked: boolean };
  clockBase: MatchClock;
  finishedAt: number | null;
  confirmedAt: number | null;
  walkoverSide: MatchSideName | null;
  result: MatchResult | null;
  resultSource: 'host' | null;
  updatedAt: number | null;
  /** 取消當下寫入。2～100 字。沒有取消是 null。 */
  cancelReason: string | null;
  cancelledAt: number | null;
  /** 直播連結（站長 12-09）。沒有就沒有這個鍵。 */
  live?: LiveLink[];
  /** 精華（場次文件 hl）。沒有就沒有這個鍵。 */
  hl?: HighlightItem[];
}

/** 契約 §1.4／§7 的摘要條目。id 是摘要 map 的鍵。 */
export interface SummaryEntry {
  id: string;
  dv: string;
  r: number;
  no: number | null;
  k: number | null;
  v: string | null;
  /** 籤位模型：待定時 id、n 是空字串並帶籤位 sl。舊場次沒有 sl。 */
  h: { id: string; n: string; /** 摘要隊徽。沒有就不寫。 */ l?: string; sl?: number };
  a: { id: string; n: string; l?: string; sl?: number };
  s: [number, number];
  st: string;
  wo: string | null;
  /** 場地序號。沒有、或不是非負整數就不寫。 */
  vi?: number;
  /** 確認後改分時間（毫秒）。沒有就不寫。 */
  cx?: number;
  /** PK 比分。沒有就不寫。 */
  p?: [number, number];
  /**
   * 取消原因。摘要片欄位 cr。只有 st 為 cancelled 才有，最多 100 字。
   * 沒有、空白、或不是已取消就不寫。公開賽程與全部賽程都讀這個欄位。
   */
  cr?: string;
  /** 直播連結（摘要片欄位 lv）。沒有就不寫。 */
  lv?: SummaryLiveLink[];
  /** 精華數量（摘要片欄位 hn）。0 不寫。 */
  hn?: number;
  /** 觀眾直播數量。 */
  fn?: number;
}

/**
 * 積分列。對齊引擎 StandingRow：win／draw／loss。
 * 欄位名照後端：另留每列的 hasUnresolvedTie、tiedWith。
 * 缺數字視為 0。name 不是字串時是空字串。
 * hasUnresolvedTie 缺值或不是 true 就是 false。tiedWith 只留非空字串（隊伍 id），其他當空陣列。
 */
export interface StandingRow {
  teamId: string;
  name: string;
  played: number;
  win: number;
  draw: number;
  loss: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDiff: number;
  points: number;
  rank: number;
  /** 後端這一列還沒裁定同分。只有 === true 才標「同分」。 */
  hasUnresolvedTie: boolean;
  /** 與這一列同分、尚未裁定的隊伍 id。欄位名照後端 StandingRow。 */
  tiedWith: string[];
  /**
   * 這一版名次真的照裁定排時才有。沒套用就不寫。
   * 判斷「同分待裁定」以這個欄位優先：有值就不是待裁定，
   * 即使 hasUnresolvedTie 或 tieBreakTrace 仍含 unresolved@manual。
   */
  decidedBy: TieDecisionMethod | null;
}

/** standings/{dvId}__group__A。契約 §1.3。 */
export interface StandingDoc {
  id: string;
  divisionId: string;
  groupId: string;
  rows: StandingRow[];
  version: number;
  hasUnresolvedTie: boolean;
  /**
   * 後端寫在積分文件上的組名。可能缺。
   * 進行中／已結束不讀組別文件，組名只看這個欄位。
   */
  divisionName?: string;
  /**
   * 尚未撤銷的裁定。enabled 不是 true 時是 null。
   * 這一版有沒有套上名次，看列上的 decidedBy，不看這裡。
   */
  manualOverride: ManualOverride | null;
  /** 同組其他同分群的裁定。沒有就沒有這欄。 */
  moreOverrides?: ManualOverride[];
  /** 積分文件若自帶 ranking 就用。沒有是 null，改看組別。 */
  ranking: StandingRanking | null;
  updatedAt: number | null;
}

/** 積分文件 manualOverride。方式、原因、時間。by 不放到畫面上。 */
export interface ManualOverride {
  method: TieDecisionMethod | null;
  reason: string | null;
  /** decidedAt，沒有時退回 at。毫秒。 */
  at: number | null;
  /** 這筆裁定的隊伍（名次由前到後）。更舊的資料沒有。 */
  order?: string[];
}

/**
 * 契約 §3 的筆數上限，加上第 3 步。
 * 場次讀取上限 100：對齊已部署 asia-main Rules matches list `request.query.limit <= 100`（firestore.asia-main.rules:579）。
 *   原為 240（契約觸發器「該組 ≤ 240」），比 Rules 大，整個查詢被拒、賽程管理與指派頁讀取失敗（11-20 模擬器走查發現）。
 *   代價：單一賽事超過 100 場時只讀到前 100 場；之後改分頁或 Rules 放寬再提高（列入對外前待辦）。
 * 摘要片 ≤ 14 天（計畫書）。積分榜對齊組別上限 8。隊徽對齊報隊 ≤ 32。
 */
export const CP_READ_LIMIT = {
  mine: 50,
  publicList: 30,
  hostTeam: 50,
  divisions: 8,
  entries: 100,
  roster: 60,
  private: 100,
  matches: 100,
  summary: 14,
  standings: 8,
  crest: 32,
  /** 籤位模型 S3：排賽程頁籤位表，本組核准報隊（≤16 籤位，多 1 保險）。顧問 §3.1159。 */
  slotEntries: 17,
} as const;

/** 一段休息／活動時段。date YYYY-MM-DD，start／end HH:MM，label 主辦自填（1～10 字）。 */
export interface SchedBreak { date: string; start: string; end: string; label: string }
