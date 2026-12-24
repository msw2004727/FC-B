// 賽事列表 v2 的站內卡片。組卡本身不發查詢。
// 進行中的今天場次由呼叫端帶 todayByCid（頁面只對畫面上的進行中卡各讀一次當日摘要片）。
// 已結束不顯示冠軍。沒有場次資料就留空，膠囊仍顯示階段。
// ASSUMPTION: 同一場賽事公開清單與我的清單都有時，以公開文件為準
// （公開文件是最新根文件，我的索引名稱可能過期）。
// ASSUMPTION: 卡片日期用首場到末場（比賽期間）。同一年的結束日省略年份。地點用第一個有名稱的場地。
// ASSUMPTION: 距開賽是台北日曆日差，不是滿 24 小時才算一天。
// ASSUMPTION: 沒有時間的「我的賽事」階段未知，只在「全部」出現（站長 12-09 四類篩選取代 11-22 的未結束／階段篩選）。
// ASSUMPTION: 只看我的關閉時是公開、cpMine、代表俱樂部主辦的聯集，以 cid 去重。打開時只留後兩者。
// ASSUMPTION: 排序先放「真的在進行中」（進行中且沒有整場延期或取消），其餘照首場時間新到舊；
// 沒有時間的排後面，再用 cid 固定順序（站長 11-20 定案，取代原本只看首場新到舊）。
// 站長 11-22 起每一張都是記分板卡（原本 pickInAppBoard 只挑一張移到第一張，已移除）；順序照 compareCards 不變（進行中最上面）。

import type { CompetitionCategory, CompetitionDoc, SummaryEntry } from './types';
import { categoryOf, sportTagOf, competitionPhase, type CompetitionPhase } from './present';
import { listImage, shownCover } from './cover';
import { formatTaipeiShort, taipeiParts } from '../format';

export type InAppTab = 'all' | CompetitionCategory;

/**
 * 列表四類（站長 12-09）：板底色與狀態篩選共用，取代 11-22 的「招募中／預熱中／進行中／已結束」篩選。
 * 招募中、預熱中、延期都算尚未開始；整場取消獨立成一類，不再混在已結束。全部表示不篩。
 */
export type InAppListStatus = 'live' | 'upcoming' | 'done' | 'cancelled';
export type InAppStatusFilter = 'all' | InAppListStatus;

export type InAppStatusLine =
  | { kind: 'deadline'; date: string }
  | { kind: 'opens'; date: string }
  | { kind: 'warm'; days: number }
  | { kind: 'live'; count: number; time: string }
  | { kind: 'today'; count: number };

export interface InAppListCard {
  cid: string;
  name: string;
  category: CompetitionCategory;
  /** 運動（SPORTS 的 key），給運動選單篩選。 */
  sport: string;
  phase: CompetitionPhase | null;
  /** `2027/01/09 – 01/10`。只有名稱的舊「我的賽事」是空字串。 */
  date: string;
  /** 第一個有名稱的場地；沒有是空字串。 */
  venue: string;
  /** 首場時間，給排序與卡板判定。只有名稱的舊「我的賽事」是 null。 */
  firstMatchAt: number | null;
  line: InAppStatusLine | null;
  /** cpMine 或代表俱樂部主辦。 */
  mine: boolean;
  ended: boolean;
  /** 整場延期或取消時，列表膠囊改顯示這個，不再用階段。draft：還沒發布（站長 12-01：封面蓋深色遮罩、寫「籌備中・尚未公開」）。 */
  statusMark: 'postponed' | 'cancelled' | 'draft' | null;
  /** draft 而且發布過（退回籌備）：遮罩改寫「已退回籌備中・暫不公開」。只有 true 才放這個鍵。 */
  paused?: true;
  /** 招募階段但報名還沒開始（now < regOpenAt）：膠囊寫「即將開放」、不跑光軌（站長 11-22）。 */
  soon?: boolean;
  /**
   * 清單用圖（data/cover.ts#listImage：有 800×300 card 用 card，舊賽事退原圖 url）；
   * 每張記分板卡都用這一張。沒有封面或下架是空字串，卡片版面照舊（純深色板）。
   */
  cover: string;
  /** 瀏覽次數（站長 12-11）。只有名稱的舊「我的賽事」沒有根文件，是 null、不顯示。 */
  views?: number | null;
}

/**
 * 組卡只看根文件的這些欄位（本機清單快照 list-snapshot.ts 也只存這些，讀回後照同一條路組卡）。
 * 場地只看名稱（firstVenueName）。
 */
export type InAppListDoc = Pick<
  CompetitionDoc,
  'id' | 'name' | 'category' | 'sportTag' | 'status' | 'regOpenAt' | 'regCloseAt' | 'firstMatchAt' | 'lastMatchAt' | 'endedAt' | 'hidden' | 'cover' | 'publishedAt' | 'viewCount'
> & { venues: readonly { name: string }[] };

export interface MineListRow {
  cid: string;
  name: string;
  category: CompetitionCategory;
  sportTag?: string;
  /** 有名稱就不讀文件，這裡是 null。沒有名稱時才是 getCompetition 的結果。 */
  doc: CompetitionDoc | null;
}

export interface TodayMatches {
  /** 當日摘要片裡的場次數。 */
  count: number;
  /** 下一場台北 HH:MM。今天沒有下一場是 null，仍可只顯示場數。 */
  time: string | null;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** 台北日曆日序，用來算距開賽幾天。 */
export function taipeiDayIndex(ms: number): number {
  const p = taipeiParts(ms);
  return Math.floor(Date.UTC(p.year, p.month - 1, p.day) / 86_400_000);
}

export function daysUntilFirstMatch(now: number, firstMatchAt: number): number {
  return Math.max(0, taipeiDayIndex(firstMatchAt) - taipeiDayIndex(now));
}

/** `2027/01/09 – 01/10`。同一年省略結束年；同一天只寫一次。 */
export function formatInAppDates(doc: Pick<CompetitionDoc, 'firstMatchAt' | 'lastMatchAt'>): string {
  const start = taipeiParts(doc.firstMatchAt);
  const end = taipeiParts(doc.lastMatchAt);
  const startText = `${start.year}/${pad(start.month)}/${pad(start.day)}`;
  const sameDay = start.year === end.year && start.month === end.month && start.day === end.day;
  let when = startText;
  if (!sameDay) {
    const endText = start.year === end.year
      ? `${pad(end.month)}/${pad(end.day)}`
      : `${end.year}/${pad(end.month)}/${pad(end.day)}`;
    when = `${startText} – ${endText}`;
  }
  return when;
}

/** 第一個有名稱的場地；沒有就是空字串。 */
export function firstVenueName(doc: { venues: readonly { name: string }[] }): string {
  return doc.venues.find((item) => item.name.trim())?.name.trim() ?? '';
}

/** 台北 HH:MM。 */
function taipeiClock(ms: number): string {
  const p = taipeiParts(ms);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

/**
 * 當日摘要片 → 今天場數與下一場。
 * N 是這一片裡還沒取消的場次數。空片、或整片都是已取消，回 null（卡片留空）。
 * 下一場只看 st === 'scheduled' 且時間 ≥ now 的最早一場，台北 HH:MM。改期不算。
 * 有場次但沒有下一場時 time 是 null，呼叫端只寫場數。
 */
export function todayFromShard(entries: readonly SummaryEntry[], now: number): TodayMatches | null {
  const active = entries.filter((entry) => entry.st !== 'cancelled');
  if (active.length === 0) return null;
  let nextAt: number | null = null;
  for (const entry of active) {
    if (entry.st !== 'scheduled' || entry.k == null || entry.k < now) continue;
    if (nextAt == null || entry.k < nextAt) nextAt = entry.k;
  }
  return { count: active.length, time: nextAt == null ? null : taipeiClock(nextAt) };
}

export function statusLineFor(
  doc: Pick<CompetitionDoc, 'id' | 'regOpenAt' | 'regCloseAt' | 'firstMatchAt'>,
  phase: CompetitionPhase,
  now: number,
  today: TodayMatches | undefined,
): InAppStatusLine | null {
  if (phase === 'recruit') {
    if (now < doc.regOpenAt) return { kind: 'opens', date: formatTaipeiShort(doc.regOpenAt) };
    return { kind: 'deadline', date: formatTaipeiShort(doc.regCloseAt) };
  }
  if (phase === 'warm') {
    return { kind: 'warm', days: daysUntilFirstMatch(now, doc.firstMatchAt) };
  }
  if (phase === 'live') {
    if (!today || today.count <= 0) return null;
    const time = today.time?.trim() ?? '';
    if (time) return { kind: 'live', count: today.count, time };
    return { kind: 'today', count: today.count };
  }
  return null;
}

function cardFromDoc(
  doc: InAppListDoc,
  mine: boolean,
  now: number,
  today: TodayMatches | undefined,
): InAppListCard {
  const phase = competitionPhase(doc, now);
  return {
    cid: doc.id,
    name: doc.name,
    category: categoryOf(doc),
    sport: sportTagOf(doc),
    phase,
    date: formatInAppDates(doc),
    venue: firstVenueName(doc),
    firstMatchAt: doc.firstMatchAt,
    line: statusLineFor(doc, phase, now, today),
    mine,
    ended: phase === 'done',
    statusMark: doc.status === 'postponed' || doc.status === 'cancelled' || doc.status === 'draft' ? doc.status : null,
    ...(doc.status === 'draft' && doc.publishedAt != null ? { paused: true as const } : {}),
    soon: phase === 'recruit' && now < doc.regOpenAt,
    cover: listImage(shownCover(doc, false)),
    views: doc.viewCount ?? 0,
  };
}

/** 真的在進行中：階段是進行中，而且沒有整場延期或取消。 */
export function isTrulyLive(card: Pick<InAppListCard, 'phase' | 'statusMark'>): boolean {
  return card.phase === 'live' && card.statusMark === null;
}

function compareCards(a: InAppListCard, b: InAppListCard): number {
  const la = isTrulyLive(a);
  const lb = isTrulyLive(b);
  if (la !== lb) return la ? -1 : 1;
  const ta = a.firstMatchAt;
  const tb = b.firstMatchAt;
  if (ta == null && tb == null) return a.cid < b.cid ? -1 : a.cid > b.cid ? 1 : 0;
  if (ta == null) return 1;
  if (tb == null) return -1;
  if (ta !== tb) return tb - ta;
  return a.cid < b.cid ? -1 : a.cid > b.cid ? 1 : 0;
}

/** 組卡的來源：公開清單、代表俱樂部主辦、我的賽事（cpMine）。 */
export interface InAppListInput<D extends InAppListDoc = InAppListDoc> {
  publicDocs: readonly D[];
  hosted: readonly D[];
  mine: readonly (Omit<MineListRow, 'doc'> & { doc: D | null })[];
}

/**
 * 三份來源以 cid 去重（公開文件先放，同一場後面的主辦或我的文件不覆蓋），標出哪些是我的。
 * names 是沒有文件、只有名稱的「我的賽事」。組卡與本機清單快照共用這一份合併規則。
 */
export function mergeInAppDocs<D extends InAppListDoc>(input: InAppListInput<D>): {
  docs: { doc: D; mine: boolean }[];
  names: { cid: string; name: string; category: CompetitionCategory; sportTag?: string }[];
} {
  const mineIds = new Set(input.mine.map((row) => row.cid));
  const hostedIds = new Set(input.hosted.map((doc) => doc.id));
  const docs = new Map<string, D>();

  // 站長 11-30 第 6 項：下架的賽事只在抽屜「賽事管理」看得到，頁籤一律不出卡（取代原本「下架仍出卡、只清封面」）。
  const hiddenIds = new Set<string>();
  function remember(doc: D): void {
    if (doc.hidden) {
      hiddenIds.add(doc.id);
      return;
    }
    if (!doc.name || docs.has(doc.id)) return;
    docs.set(doc.id, doc);
  }

  for (const doc of input.publicDocs) remember(doc);
  for (const doc of input.hosted) remember(doc);
  for (const row of input.mine) {
    if (row.doc) remember(row.doc);
  }

  const names: { cid: string; name: string; category: CompetitionCategory; sportTag?: string }[] = [];
  for (const row of input.mine) {
    const name = row.name.trim();
    // 讀到下架文件的同一場也不出名稱卡（cpMine 自己的 hidden 鏡像在 InAppSection resolveMine 就先濾掉）。
    if (!name || docs.has(row.cid) || hiddenIds.has(row.cid)) continue;
    names.push({ cid: row.cid, name, category: categoryOf(row), ...(row.sportTag ? { sportTag: row.sportTag } : {}) });
  }
  return {
    docs: [...docs.values()].map((doc) => ({ doc, mine: mineIds.has(doc.id) || hostedIds.has(doc.id) })),
    names,
  };
}

export function assembleInAppCards(input: InAppListInput & {
  now: number;
  todayByCid?: ReadonlyMap<string, TodayMatches>;
}): InAppListCard[] {
  const merged = mergeInAppDocs(input);
  const cards: InAppListCard[] = [];
  for (const { doc, mine } of merged.docs) {
    cards.push(cardFromDoc(doc, mine, input.now, input.todayByCid?.get(doc.id)));
  }

  for (const row of merged.names) {
    cards.push({
      cid: row.cid,
      name: row.name,
      category: row.category,
      sport: sportTagOf(row),
      phase: null,
      date: '',
      venue: '',
      firstMatchAt: null,
      line: null,
      mine: true,
      ended: false,
      statusMark: null,
      cover: '',
      views: null,
    });
  }

  cards.sort(compareCards);
  return cards;
}

/**
 * 卡片屬於哪一類（站長 12-09）。取消優先；延期而階段仍是進行中算尚未開始（還沒照新日期開打），
 * 延期但已過末場日或已寫 endedAt 照時間算已結束。籌備中照時間走（卡上另有遮罩）。沒有階段是 null。
 */
export function listStatusOf(card: Pick<InAppListCard, 'phase' | 'statusMark'>): InAppListStatus | null {
  if (card.statusMark === 'cancelled') return 'cancelled';
  if (!card.phase) return null;
  if (card.phase === 'done') return 'done';
  if (card.phase === 'live' && card.statusMark !== 'postponed') return 'live';
  return 'upcoming';
}

export function passesInAppStatus(card: Pick<InAppListCard, 'phase' | 'statusMark'>, filter: InAppStatusFilter): boolean {
  return filter === 'all' || listStatusOf(card) === filter;
}

/** 分類、階段、只看我的、顯示籌備中、運動（'all' 不篩）都在記憶體裡篩，不重讀。籌備中＝statusMark 'draft'（文件 status 'draft'，含退回籌備）。 */
export function filterInAppCards(
  cards: readonly InAppListCard[],
  tab: InAppTab,
  status: InAppStatusFilter,
  onlyMine: boolean,
  showDraft = true,
  sport = 'all',
): InAppListCard[] {
  return cards.filter((card) => {
    if (onlyMine && !card.mine) return false;
    if (!showDraft && card.statusMark === 'draft') return false;
    if (tab !== 'all' && card.category !== tab) return false;
    if (sport !== 'all' && card.sport !== sport) return false;
    return passesInAppStatus(card, status);
  });
}
