// 俱樂部「活動」頁籤的清單：俱樂部專屬活動、俱樂部團報的活動、參加的站內賽事（站長 12-22，一張清單加角標）。
// 本檔不做可見性檢查：傳進來的活動必須先過 getVisibleEvents，否則會列出不該看到的活動。
import { parseEventStartMs } from '@/core/event-time';
import type { CompetitionDoc } from '@/features/competitions/data/types';
import type { EventDoc } from '@/features/events/data/types';
import { normalizeTeamReservationSummaries } from '@/features/events/data/signup-restrictions';
import { isTeamEventForTeam, isTeamEventInFuture } from './team-detail-model';
import type { TeamDoc } from './types';

export type ClubActivityKind = 'own' | 'group' | 'comp';
export type ClubCompStatus = 'upcoming' | 'live' | 'postponed';

/** 一次最多讀幾場賽事文件，與投影 active 的上限（functions-cp ACTIVE_LIST_MAX）相同；投影由遠到近排，少讀會漏掉最近的。 */
export const CLUB_COMP_DOC_READS = 10;

export interface ClubCompRow {
  cid: string;
  name: string;
  /** null＝還沒讀到、讀不到，或沒有日期。 */
  startMs: number | null;
  cover: string;
  status: ClubCompStatus | null;
  place: string;
}

export type ClubActivityRow =
  | { kind: 'own' | 'group'; startMs: number | null; event: EventDoc }
  | { kind: 'comp'; startMs: number | null; comp: ClubCompRow };

/** 少數舊俱樂部的 data.id 與文件 id 不同，團報兩種都可能寫，所以兩個都比（完全相等）。 */
function teamIdsOf(team: Pick<TeamDoc, 'id' | '_docId'>): Set<string> {
  return new Set([team.id, team._docId].map((v) => String(v ?? '').trim()).filter(Boolean));
}

/** 本俱樂部團報、尚未開始的活動；同時是本隊專屬活動的不列（只算一次，標「專屬」）。 */
export function getTeamGroupEvents(
  team: Pick<TeamDoc, 'id' | '_docId'> | null | undefined,
  teamId: string | null | undefined,
  visibleEvents: readonly EventDoc[],
  now: Date = new Date(),
): EventDoc[] {
  if (!team) return [];
  const ids = teamIdsOf(team);
  if (!ids.size) return [];
  return visibleEvents.filter((e) =>
    isTeamEventInFuture(e, now)
    && !isTeamEventForTeam(e, teamId)
    && normalizeTeamReservationSummaries(e).some((s) => ids.has(s.teamId) && (s.reservedSlots > 0 || s.usedSlots > 0)));
}

/** null＝不存在或沒有權限看（下架、改內部、刪除，投影還沒跟上），不列；沒有鍵＝還沒讀或暫時讀不到，只列名稱。 */
export type ClubCompDocs = ReadonlyMap<string, CompetitionDoc | null>;

function isDenied(err: unknown): boolean {
  return !!err && typeof err === 'object' && String((err as { code?: unknown }).code ?? '').endsWith('permission-denied');
}

/** 讀清單裡各場賽事的文件；單場失敗不影響其他場，也不會往外拋。 */
export async function loadClubCompDocs(cids: readonly string[]): Promise<ClubCompDocs> {
  const out = new Map<string, CompetitionDoc | null>();
  const targets = [...new Set(cids)].slice(0, CLUB_COMP_DOC_READS);
  if (!targets.length) return out;
  try {
    const { getCompetitionsRepo } = await import('@/features/competitions/data/cp-repo');
    const repo = getCompetitionsRepo();
    await Promise.all(targets.map(async (cid) => {
      try {
        out.set(cid, await repo.getCompetition(cid));
      } catch (err) {
        if (isDenied(err)) out.set(cid, null);
        // 其他（例如斷網）：不記，畫面只列名稱
      }
    }));
  } catch {
    // 賽事程式載入失敗：全部只列名稱
  }
  return out;
}

/** 投影還沒跟上（剛下架、改成非公開、退回籌備）時，管理員仍讀得到文件；一律不列。 */
function isListable(doc: CompetitionDoc): boolean {
  return !doc.hidden && doc.deletingAt == null && doc.visibility === 'public'
    && (doc.status === 'published' || doc.status === 'postponed');
}

const TAIPEI_OFFSET = 8 * 3_600_000;
const DAY = 86_400_000;

/** null＝已結束：末場那天的台北午夜過後就算，不等主辦按結束（投影的 active 只看有沒有按結束）。 */
function compStatus(doc: CompetitionDoc, now: number): ClubCompStatus | null {
  const lastDayEnd = doc.lastMatchAt - ((doc.lastMatchAt + TAIPEI_OFFSET) % DAY) + DAY;
  if (doc.endedAt != null || now >= lastDayEnd) return null;
  if (doc.status === 'postponed') return 'postponed';
  return now < doc.firstMatchAt ? 'upcoming' : 'live';
}

export function buildClubCompRows(
  active: ReadonlyArray<{ cid: string; name: string }>,
  docs: ClubCompDocs,
  now: number,
): ClubCompRow[] {
  const rows: ClubCompRow[] = [];
  for (const { cid, name } of active) {
    const doc = docs.get(cid);
    if (doc === undefined) {
      rows.push({ cid, name, startMs: null, cover: '', status: null, place: '' });
      continue;
    }
    if (!doc || !isListable(doc)) continue;
    // 已結束的在「賽事」頁籤看
    const status = compStatus(doc, now);
    if (!status) continue;
    rows.push({
      cid,
      name: doc.name || name,
      startMs: doc.firstMatchAt > 0 ? doc.firstMatchAt : null,
      cover: doc.cover?.card ?? doc.cover?.url ?? '',
      status,
      place: doc.venues.find((v) => v.name.trim())?.name.trim() ?? '',
    });
  }
  return rows;
}

/** 依開始時間由近到遠；沒有日期的排最後，同時間維持專屬、團報、賽事的順序。 */
export function mergeClubActivities(
  own: readonly EventDoc[],
  group: readonly EventDoc[],
  comps: readonly ClubCompRow[],
): ClubActivityRow[] {
  const rows: ClubActivityRow[] = [
    ...own.map((event) => ({ kind: 'own' as const, startMs: parseEventStartMs(event.date), event })),
    ...group.map((event) => ({ kind: 'group' as const, startMs: parseEventStartMs(event.date), event })),
    ...comps.map((comp) => ({ kind: 'comp' as const, startMs: comp.startMs, comp })),
  ];
  return rows.sort((a, b) => {
    if (a.startMs === b.startMs) return 0;
    if (a.startMs === null) return 1;
    if (b.startMs === null) return -1;
    return a.startMs - b.startMs;
  });
}
