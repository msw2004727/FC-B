// 測試與 harness 用這個 context 注入假資料。有注入時不呼叫 useViewer、不連線。
// 正式頁沒有注入，改掛 LiveBoundary（各自的頁面裡）。

import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { CpActions } from './actions';
import type { CpClub } from './access';
import type { AudiencePorts } from './data/audience';
import type { CheerPorts } from './data/cheer-repo';
import type { FanPorts } from './data/fan-live';
import type { CompetitionsRepo } from './data/cp-repo';
import type { UploadedCover } from './data/cover-upload';
import type {
  CompetitionCategory,
  CompetitionCover,
  CompetitionDoc,
  DivisionDoc,
  EntryDoc,
  EntryPrivateDoc,
  RosterPublicDoc,
  StaffDoc,
  MatchDoc,
  StandingDoc,
  SummaryEntry,
} from './data/types';
import type { DivisionDraft, VenueDraft } from './payload';
import type { ClubKeysPort } from './club-member-keys';
import type { EntryUnitsPort } from './data/entry-units';
import type { ManageSource, ManageTab } from './data/manage-list';

export interface CpActor {
  uid: string | null;
  authPending: boolean;
  /**
   * true＝已登入但角色還沒確定（users 文件還沒讀到、完整 viewer 也還沒到），role 暫時是最小 viewer 的 'user'。
   * users 文件讀到就不再 pending，role 改用已確定的角色，不等球隊掃描（顧問 11-20）。省略＝已定案（測試與 harness）。
   */
  rolePending?: boolean;
  role: string;
  displayName: string | null;
  repClubs: readonly CpClub[];
  /**
   * true＝代表清單還在讀。空陣列這時不代表沒有俱樂部。
   * ASSUMPTION: 省略＝已定案（測試與 harness 的清單是同步的）。
   */
  repClubsPending?: boolean;
  /** 我所屬的俱樂部 id（含代表）。用來決定看不看得到「登錄名單」。 */
  memberClubIds: readonly string[];
  /**
   * 主辦賽事開關（canHostCompetition，顧問 §3.612）。false＝藏建立入口、建賽頁顯示「你目前不能主辦賽事」。
   * 省略＝true（測試與 harness 維持舊行為）。伺服器 createCompetition 另行守門。
   */
  canHost?: boolean;
}

export interface CpBundle {
  competition: CompetitionDoc | null;
  divisions: DivisionDoc[];
  entries: EntryDoc[];
  roster: RosterPublicDoc[];
  privates: EntryPrivateDoc[];
  staff: StaffDoc | null;
  /** 名單頁：我在這場賽事的名單列 id（cpMine 的 plIds）。省略當空。 */
  myPlIds?: readonly string[];
}

/** harness 要首屏就有內容（截圖不等非同步）。正式頁不帶。 */
export interface CpPreview {
  menuOpen?: boolean;
  reportOpen?: boolean;
  rejectOpen?: boolean;
  lockDialog?: boolean;
  unlockOpen?: boolean;
  /** 建賽精靈起點。 */
  wizardStep?: 1 | 2 | 3 | 'done';
  wizardClub?: boolean;
  wizardError?: boolean;
  /** 登錄表單預填，對齊已同意的預覽。 */
  prefillForm?: boolean;
  selfMinor?: boolean;
  repAdult?: boolean;
  /** 代填成年而且已經填了暱稱。 */
  repNick?: boolean;
  /** 主辦管理一開始顯示的分頁。鎖定／解鎖預覽仍強制已核准。 */
  manageTab?: 'pending' | 'approved' | 'rejected';
  /** 詳情頁管理員：首屏打開下架對話框。 */
  moderateOpen?: boolean;
  /** 詳情頁管理員：首屏展開檢舉紀錄。 */
  reportsOpen?: boolean;
  /** 詳情頁刪除確認框：首屏打開。ack＝已勾；armed 省略時照 0.6 秒計時；error＝顯示這個錯誤碼。 */
  deleteDialog?: { ack: boolean; armed?: boolean; error?: string };
  /** 詳情頁延期／取消確認框：首屏打開。 */
  statusDialog?: { choice?: 'published' | 'postponed' | 'cancelled'; reason?: string; ack?: boolean; armed?: boolean; error?: string };
  /** 詳情頁退回籌備確認框：首屏打開。ack＝已勾；error＝顯示這個錯誤碼。 */
  unpublishDialog?: { ack?: boolean; error?: string };
  /** 詳情頁退回籌備處理中：首屏就是這個進度。auto＝自動續跑中（繼續處理鈕轉圈）。 */
  unpublishProgress?: { processed: number; total: number; auto?: boolean };
}

export interface CpScheduleSnapshot {
  summary: SummaryEntry[];
  standings: StandingDoc[];
}

export interface WizardSeed {
  name: string;
  hostType: 'personal' | 'club';
  hostTeamId: string;
  feeNote: string;
  /** 公開聯絡文字。省略當空白。 */
  contactNote?: string;
  /** 省略＝聯賽。 */
  category?: CompetitionCategory;
  /** 省略＝沒選過，照主辦身分帶預設。 */
  sportTag?: string;
  regOpen: string;
  regClose: string;
  firstMatch: string;
  lastMatch: string;
  venues: VenueDraft[];
  divisions: DivisionDraft[];
  /** 已上傳好的封面（預覽與測試用）。省略＝沒選。 */
  cover?: CompetitionCover | null;
}

export interface CpInjectedEnv {
  actor: CpActor;
  repo: CompetitionsRepo;
  actions: CpActions;
  /** 權限判斷用的現在。省略則用 Date.now()。 */
  now?: number;
  route?: { cid?: string; enId?: string; uid?: string; mtId?: string };
  /** 觀眾監聽與射手榜。省略且沒有 bundle 時，正式頁才連 Firestore。 */
  audience?: AudiencePorts;
  /** 參賽隊伍支持（站長 12-10）。省略且沒有 bundle 時，正式頁才連 Firestore；null＝不顯示支持鈕。 */
  cheer?: CheerPorts | null;
  /** 觀眾直播。省略且沒有 bundle 時，正式頁才連線；null＝不顯示觀眾直播。 */
  fan?: FanPorts | null;
  bundle?: CpBundle;
  /** 注入時詳情不打網路，賽程與積分榜用這份。省略當空。 */
  schedule?: CpScheduleSnapshot;
  /** 主辦賽程管理。有注入就不打 listMatches。 */
  matches?: readonly MatchDoc[];
  preview?: CpPreview;
  wizardSeed?: WizardSeed;
  /** 接受邀請頁與檢舉的登入。省略時用站內既有的 signIn（LINE 登入，回跳到目前網址）。 */
  signIn?: () => Promise<void>;
  /** 封面上傳（裁好的 data URL → 原圖、縮圖、卡片圖三個下載網址）。省略時動態載入 data/cover-upload.ts 傳到 Storage；測試與 harness 換假的。 */
  coverUpload?: (dataUrl: string) => Promise<UploadedCover>;
  /** 站內清單本機快照（data/list-snapshot.ts）。省略＝注入環境不讀不寫快照；正式頁一律開。 */
  listSnapshot?: CpListSnapshotPorts;
  /**
   * 俱樂部成員雙鍵換算（顧問 §3.846，club-member-keys.ts）：文件 id → [文件 id, 自訂 id]。
   * 省略＝只用文件 id 一把、不讀網路（測試與 harness）；正式頁一律帶 loadClubMemberKeys。
   */
  clubKeys?: ClubKeysPort;
  /**
   * 以小組報名（俱樂部小組第三段）：教練俱樂部清單與報名彈窗的小組。
   * 省略＝不讀、彈窗維持只有俱樂部報名（測試與 harness）；正式詳情頁帶 data/entry-units.ts 的 liveEntryUnits。
   */
  entryUnits?: EntryUnitsPort;
  /** 自己的 users 文件（生日、LINE 暱稱、身分）。名單頁的名字補正用；省略＝不讀、不補正（測試與 harness）。正式頁一律帶 loadMyRosterProfile。 */
  myRosterProfile?: (uid: string) => Promise<MyRosterProfile>;
  /**
   * 登錄頁的俱樂部背號提示（主站 teams.memberMatchData，data/club-jersey.ts）。
   * 省略＝不讀、不提示（測試與 harness 可換假的）；正式登錄頁帶 loadClubJersey。
   */
  clubJersey?: (uid: string, teamId: string) => Promise<number | null>;
  /** 補充規則 PDF 上傳到暫存（data/rules-pdf-upload.ts）。省略時正式頁動態載入該檔；測試換假的。onProgress 給 0～100。 */
  rulesPdfUpload?: (uid: string, file: File, onProgress: (percent: number) => void) => Promise<{ bucket: string; tmpPath: string }>;
  /** 編輯補充規則時 @俱樂部 的搜尋（data/club-search.ts）。省略時正式頁動態載入該檔；測試換假的。 */
  clubSearch?: (query: string) => Promise<Array<{ id: string; name: string; sub?: string }>>;
  /** 抽屜賽事管理頁的分頁來源。省略＝注入環境不出清單；正式頁走 data/manage-source.ts。 */
  manageSource?: ManageSource;
  /** harness：一進頁停在哪個分頁。 */
  manageTab?: ManageTab;
}

/** 與 rep-clubs.ts 的 MyRosterProfile 相同形狀（放這裡避免 env ↔ rep-clubs 循環 import）。 */
export interface MyRosterProfile {
  birthday: string | null;
  lineDisplayName: string | null;
  displayName: string | null;
  role: string | null;
  stealth: boolean;
}

/** 站內清單快照的守門來源。confirmedUid：登入模組確認的帳號（未定 undefined、沒登入 null）。 */
export interface CpListSnapshotPorts {
  confirmedUid: () => string | null | undefined;
}

const CpEnvContext = createContext<CpInjectedEnv | null>(null);

export function CpEnvProvider({ value, children }: { value: CpInjectedEnv; children: ComponentChildren }) {
  return <CpEnvContext.Provider value={value}>{children}</CpEnvContext.Provider>;
}

export function useInjectedEnv(): CpInjectedEnv | null {
  return useContext(CpEnvContext);
}
