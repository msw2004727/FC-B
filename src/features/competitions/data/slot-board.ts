// 賽程管理籤位區（站長 12-09）：每組一張籤位表，點籤位換成另一支已核准隊伍、整組隨機抽籤。
// 鎖定前讀 divisions.preSlots（寫 cpEntry assignSlot），鎖定後讀 draw.slots（寫 cpHost swapSlots）；
// 兩份都是報隊管理籤位標籤讀的同一份資料，所以兩頁自動一致。全部只用頁面已讀到的資料。

import type { DivisionDoc, EntryDoc, MatchDoc } from './types';
import { SLOT_MAX } from './slot-lock';

/** pre＝鎖定前（預貼籤位）；drawn＝鎖定後、已補位。 */
export type SlotPhase = 'pre' | 'drawn';

export interface SlotCell {
  n: number;
  /** 這格目前的隊伍；鎖定前可能是 null（未指定）。 */
  entry: EntryDoc | null;
  /** 鎖定後：這個籤位有場次已有結果（或進行中），不能換。 */
  locked: boolean;
}

export interface SlotBoard {
  phase: SlotPhase;
  cells: SlotCell[];
  /** 可以隨機抽籤（鎖定後：本組沒有任何結果）。 */
  canShuffle: boolean;
}

/** 可改籤位的場次狀態（後端 EDITABLE_SCHEDULE）。 */
const EDITABLE = new Set(['scheduled', 'postponed']);

type BoardDivision = Pick<DivisionDoc, 'dvId' | 'maxTeams' | 'slotMode' | 'slotDrawn' | 'drawSlots' | 'preSlots' | 'removingAt' | 'approvedCount'>;

/**
 * 這組的籤位表；不給改的情況回 null（不畫）：
 * 不是籤位模式、籤位數不在 2～16、刪組中、鎖定但還沒補位、鎖定前但首場已開始。
 */
export function slotBoardOf(
  division: BoardDivision,
  approved: readonly EntryDoc[],
  matches: readonly MatchDoc[],
  opts: { locked: boolean; started: boolean },
): SlotBoard | null {
  const n = division.maxTeams;
  if (division.slotMode !== true || n < 2 || n > SLOT_MAX || division.removingAt === true) return null;
  const mine = approved.filter((row) => row.dvId === division.dvId && row.status === 'approved');
  const byId = new Map(mine.map((row) => [row.id, row]));
  if (!opts.locked) {
    if (opts.started) return null;
    const cells: SlotCell[] = Array.from({ length: n }, (_, i) => ({ n: i + 1, entry: null, locked: false }));
    const seen = new Set<string>();
    for (const [key, id] of Object.entries(division.preSlots ?? {})) {
      const k = Number(key);
      const row = byId.get(id);
      const cell = cells[k - 1];
      if (!row || !cell || cell.entry || seen.has(id)) continue;
      cell.entry = row;
      seen.add(id);
    }
    return { phase: 'pre', cells, canShuffle: mine.length > 0 };
  }
  const draw = division.drawSlots ?? [];
  if (division.slotDrawn !== true || draw.length !== n) return null;
  const done = new Set<number>();
  for (const match of matches) {
    if (match.divisionId !== division.dvId || EDITABLE.has(match.status)) continue;
    for (const side of [match.home, match.away]) if (side.slot != null) done.add(side.slot);
  }
  const cells = draw.map((id, i) => ({ n: i + 1, entry: byId.get(id) ?? null, locked: done.has(i + 1) }));
  return { phase: 'drawn', cells, canShuffle: done.size === 0 };
}

/** 某隊目前在第幾格（沒有＝null）。 */
export function slotOfEntry(board: SlotBoard, enId: string): number | null {
  return board.cells.find((cell) => cell.entry?.id === enId)?.n ?? null;
}

/**
 * 籤位對調後，就地換本組場次上的隊伍（0 額外讀；與後端 swapSlots 同規則：籤位與主客不動，只換隊伍）。
 * next[i]＝籤位 i+1 的新隊伍。
 */
export function applySlotTeams(
  matches: readonly MatchDoc[],
  dvId: string,
  next: ReadonlyMap<number, EntryDoc>,
): MatchDoc[] {
  const side = (s: MatchDoc['home']): MatchDoc['home'] => {
    const row = s.slot != null ? next.get(s.slot) : undefined;
    return row ? { ...s, teamId: row.id, name: row.name } : s;
  };
  return matches.map((match) => {
    if (match.divisionId !== dvId) return match;
    const home = side(match.home);
    const away = side(match.away);
    if (home === match.home && away === match.away) return match;
    return { ...match, home, away, teamIds: [home.teamId ?? '', away.teamId ?? ''].filter(Boolean) };
  });
}
