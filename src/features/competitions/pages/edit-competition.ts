// 編輯賽事（站長 11-21：照活動系統，建立與編輯共用建賽精靈同一份表單）。
// 這裡放純函式：讀到的賽事與組別 → 預填表單值、依狀態鎖哪些欄位、後端錯誤欄位 → 畫面欄位。
// 送出只送有變的鍵在 payload.ts#buildUpdateInput；權限與入口在 access.ts#canEditCompetition。

import { shownCover } from '../data/cover';
import { sportTagOf } from '../data/present';
import { NO_ORGS, type CompetitionDoc, type CompetitionOrgs, type DivisionDoc, type StaffRole } from '../data/types';
import { isPrimaryHostView } from '../delete-access';
import { toDatetimeLocalValue } from '../format';
import type { DivisionDraft, EditDraft, VenueDraft } from '../payload';

/** 編輯頁讀到的資料（報隊管理同一批讀取：賽事根文件＋組別）。 */
export interface EditSource {
  cid: string;
  competition: CompetitionDoc;
  divisions: readonly DivisionDoc[];
  isAdmin: boolean;
  /** 自己在這場的 staff 角色（EditGate 已讀）：編輯頁協辦人區判斷主辦／協辦用，+0 讀。 */
  staffRoles?: readonly string[];
}

function venueDraft(venue: CompetitionDoc['venues'][number]): VenueDraft {
  return {
    name: venue.name,
    address: venue.address ?? '',
    ...(venue.lat != null ? { lat: venue.lat } : {}),
    ...(venue.lng != null ? { lng: venue.lng } : {}),
    ...(venue.mapPlaceId ? { mapPlaceId: venue.mapPlaceId } : {}),
    ...(venue.mapProvider ? { mapProvider: venue.mapProvider } : {}),
  };
}

/** 組別文件 → 表單列。年齡沒限制時加減器留建賽預設值（不送）。 */
export function divisionDraft(division: DivisionDoc): DivisionDraft {
  const hasMin = division.minAge != null;
  const hasMax = division.maxAge != null;
  return {
    dvId: division.dvId,
    name: division.name,
    playersOnField: division.playersOnField,
    maxTeams: division.maxTeams,
    rosterMin: division.rosterMin,
    rosterMax: division.rosterMax,
    limitAge: hasMin || hasMax,
    // 只有 max→max、只有 min→min、兩者→range、都沒有→max（預設，limitAge:false 時不會送）
    ageMode: hasMin && hasMax ? 'range' : hasMin ? 'min' : 'max',
    minAge: division.minAge ?? 8,
    maxAge: division.maxAge ?? 12,
    requireRealName: division.requireRealName,
    allowDupJersey: division.allowDupJersey,
    feePerTeam: division.feePerTeam,
  };
}

/** 預填值：取消時拿來比對「有沒有改過」，送出時拿來比對要送哪些鍵。 */
export function editDraftOf(source: EditSource): EditDraft & { hostTeamId: string; orgs: CompetitionOrgs } {
  const c = source.competition;
  return {
    name: c.name,
    category: c.category,
    sportTag: sportTagOf(c),
    hostType: c.hostType === 'club' ? 'club' : 'personal',
    hostTeamId: c.hostTeamId ?? '',
    hostDisplay: c.hostDisplay ?? '',
    feeNote: c.feeNote ?? '',
    contactNote: c.contactNote ?? '',
    regOpen: toDatetimeLocalValue(c.regOpenAt),
    regClose: toDatetimeLocalValue(c.regCloseAt),
    firstMatch: toDatetimeLocalValue(c.firstMatchAt),
    lastMatch: toDatetimeLocalValue(c.lastMatchAt),
    venues: c.venues.length > 0 ? c.venues.map(venueDraft) : [{ name: '', address: '' }],
    divisions: source.divisions.map(divisionDraft),
    cover: shownCover(c, source.isAdmin),
    orgs: c.orgs ?? NO_ORGS,
  };
}

/** 賽事 id 格式（後端 context.ts CID_RE）。?edit= 不合格直接顯示不能編輯，不拿去讀、也不組網址。 */
export function isCompetitionId(cid: string): boolean {
  return /^cp_[A-Za-z0-9]{20}$/.test(cid);
}

/** 前端先鎖的欄位（後端仍是最後防線）。 */
export interface EditLocks {
  /** 首場已過且不是管理員：四個時間停用（後端 COMPETITION_STARTED）。 */
  times: boolean;
  /** 名單已鎖定：組別只能改名稱，增刪與規則停用（後端 ROSTERS_LOCKED）。 */
  namesOnly: boolean;
  /**
   * 已排賽程：既有場地不能刪、不能改名稱／地址／座標，只能在最後新增（後端 update 不擋）。
   * 場次文件存 venueIdx＋venueName，改期與撞場檢查都用 idx：刪中間場地後面場次會錯位，改名場次仍顯示舊名。
   */
  venues: boolean;
  /** 首場已過（含管理員）：任何組別異動（規則、新增、刪除）都擋（後端 COMPETITION_STARTED）。 */
  started: boolean;
}

/**
 * 這場賽事有沒有已排的場次，不另讀：場次只由 generateSchedule 建立，同一筆交易寫 divisions.schedule（ranking 必填
 * h2hFirst／goalDiffFirst）；clearSchedule 刪場次時同一筆交易刪掉 schedule。所以組別文件 ranking 有值＝這組有場次。
 */
export function hasSchedule(divisions: readonly DivisionDoc[]): boolean {
  return divisions.some((division) => division.ranking != null);
}

export function editLocks(source: EditSource, now: number): EditLocks {
  const started = now >= source.competition.firstMatchAt;
  return {
    times: !source.isAdmin && started,
    namesOnly: source.competition.rostersLockedAt != null,
    venues: hasSchedule(source.divisions),
    started,
  };
}

/**
 * 這個組別已有報隊（entryCount > 0）：只鎖「人制與報名費」（後端 DIVISION_RULES_LOCKED），
 * 年齡與真名可改（走收緊預覽）；整組刪除走 removeDivision（後端 DIVISION_HAS_ENTRIES）。
 */
export function divisionTaken(source: EditSource, dvId: string | undefined): DivisionDoc | null {
  if (!dvId) return null;
  const row = source.divisions.find((division) => division.dvId === dvId);
  return row && row.entryCount > 0 ? row : null;
}

/**
 * 這個組別已排賽程（同 hasSchedule：ranking 有值，或 schedule.matchCount > 0）：不能改隊數、上場人數，也不能刪
 * （後端 update 看 divisions.schedule 存在就回 DIVISION_SCHEDULED，籤位模型 S2）。
 */
export function divisionScheduled(source: EditSource, dvId: string | undefined): boolean {
  if (!dvId) return false;
  const row = source.divisions.find((division) => division.dvId === dvId);
  return row != null && (row.ranking != null || (row.scheduledMatches ?? 0) > 0);
}

/**
 * 能不能刪組（畫面垃圾桶）：管理員或主辦（含俱樂部代表）；協辦一律不行（後端 NOT_PRIMARY_HOST）。
 * 有報隊的組走 removeDivision、無報隊的組走 update 清單省略，權限判斷都先用這支。
 */
export function canDeleteDivision(source: EditSource, repClubIds: readonly string[]): boolean {
  if (source.isAdmin) return true;
  return isPrimaryHostView({
    hostType: source.competition.hostType,
    hostTeamId: source.competition.hostTeamId,
    staffRoles: (source.staffRoles ?? []) as readonly StaffRole[],
    repClubIds,
  });
}

/** 該組別文件是否正在批次退件中（removingAt）：畫面停用該組操作。 */
export function isDivisionRemoving(source: EditSource, dvId: string | undefined): boolean {
  if (!dvId) return false;
  const row = source.divisions.find((division) => division.dvId === dvId);
  return row?.removingAt === true;
}

/**
 * 後端 update 的欄位 → 畫面欄位（fieldSpot 認得的路徑）。
 * schedule（整段時程）：已開賽落在報名開始（整張時間卡的第一欄）、新賽期沒涵蓋場次落在首場；
 * divisions.N（某一組的規則）落在那一組名稱。divisions（整份清單，例如 ROSTERS_LOCKED、DIVISION_HAS_ENTRIES）不對到
 * 任何一組，照原樣回傳，畫面顯示整頁錯誤（落在第 1 組名稱會誤導成是那一組的問題）。
 */
export function editErrorField(reason: string, field: string | undefined): string | undefined {
  if (field === 'schedule') return reason === 'SCHEDULE_OUT_OF_RANGE' ? 'firstMatchAt' : 'regOpenAt';
  const row = field ? /^divisions\.(\d+)$/.exec(field) : null;
  // DIVISION_SCHEDULED（有賽程的組改了隊數或上場人數）：落在那一組的隊數下面，句子同加減器旁的提示
  if (row) return reason === 'DIVISION_SCHEDULED' ? `divisions.${row[1]}.maxTeams` : `divisions.${row[1]}.name`;
  return field;
}

/**
 * 這次改動有沒有可能「收緊」有報隊的組別（定稿 4.2 tightenFlags 的前端對照）：有才需要先 dryRun 預覽；
 * 沒有就直接存，省一次 Callable（後端沒有 affected 時同樣直接放行）。只看有報隊（entryCount > 0）的既有組別。
 */
export function needsTightenPreview(source: EditSource, divisions: readonly DivisionDraft[]): boolean {
  return divisions.some((next) => {
    const old = next.dvId ? source.divisions.find((row) => row.dvId === next.dvId) : undefined;
    if (!old || old.entryCount <= 0) return false;
    const oldHas = old.minAge != null || old.maxAge != null;
    const nextMin = next.limitAge && next.ageMode !== 'max' ? next.minAge : null;
    const nextMax = next.limitAge && next.ageMode !== 'min' ? next.maxAge : null;
    const nextHas = nextMin != null || nextMax != null;
    const age = nextHas && (!oldHas
      || (nextMin != null && (old.minAge == null || nextMin > old.minAge))
      || (nextMax != null && (old.maxAge == null || nextMax < old.maxAge)));
    const realName = !old.requireRealName && next.requireRealName;
    return age || realName || next.rosterMax < old.rosterMax || next.rosterMin > old.rosterMin;
  });
}
