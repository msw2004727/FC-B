// 抽屜「賽事管理」清單（站長 11-30 第 6 項，照活動管理）。組卡、分頁籤、排序都在記憶體，不發查詢。
// 查詢在 ManageSource（正式版 data/manage-source.ts；測試與 harness 注入假的）。
// 排序：真的在進行中的先放，其餘照首場時間新到舊，同時間用 cid（與賽事頁籤 compareCards 相同）。
// 不用 createdAt 排：舊文件可能沒有；firstMatchAt 是每份根文件都有的必填欄（讀取時缺值整份丟棄）。
// 已下架分頁照 hiddenAt 新到舊；缺 hiddenAt 的排最後，再照首場。

import type { CompetitionDoc } from './types';
import { competitionPhase } from './present';
import { firstVenueName, formatInAppDates } from './list-cards';

export type ManageTab = 'all' | 'recruit' | 'running' | 'done' | 'hidden';

/** key 是賽事字典（locales-lazy）既有的字。 */
export const MANAGE_TABS: readonly { id: ManageTab; key: string }[] = [
  { id: 'all', key: 'filterAll' },
  { id: 'recruit', key: 'recruiting' },
  { id: 'running', key: 'phaseLive' },
  { id: 'done', key: 'phaseDone' },
  { id: 'hidden', key: 'moderateHidden' },
];

/** 一頁幾筆。首屏讀數上限見設計書：管理員 10；主辦 cpMine 6（每筆再讀一份根文件）；每家代表俱樂部 5。 */
export const MANAGE_PAGE = { admin: 10, mine: 6, club: 5 } as const;

/** 我跟這場的關係（管理員看全部時是 admin）。 */
export type ManageVia = 'admin' | 'host' | 'coHost' | 'club';

export interface ManageItem {
  doc: CompetitionDoc;
  via: ManageVia;
}

export interface ManagePage {
  items: ManageItem[];
  /** 還有下一頁（任一來源還沒讀完）。 */
  more: boolean;
  /** 有讀取失敗被略過的（根文件、俱樂部）：這時「一無所有」不可信，不清抽屜線索。 */
  incomplete?: boolean;
}

/** 正式版：每個來源各自帶游標（manage-source.ts）；測試與 harness：記憶體假資料。 */
export interface ManageSource {
  first(): Promise<ManagePage>;
  next(): Promise<ManagePage>;
  /** 管理員「已下架」分頁另查 hidden == true（第一次切到才讀）。主辦沒有這支，從已讀到的清單篩。 */
  firstHidden?(): Promise<ManagePage>;
  nextHidden?(): Promise<ManagePage>;
}

/** 這場落在哪個分頁（全部以外）。下架優先；預熱與進行中合在「進行中」。 */
export function manageTabOf(doc: CompetitionDoc, now: number): Exclude<ManageTab, 'all'> {
  if (doc.hidden) return 'hidden';
  const phase = competitionPhase(doc, now);
  if (phase === 'done') return 'done';
  if (phase === 'recruit') return 'recruit';
  return 'running';
}

export function passesManageTab(doc: CompetitionDoc, tab: ManageTab, now: number): boolean {
  return tab === 'all' || manageTabOf(doc, now) === tab;
}

/** 狀態膠囊：沿用活動管理的 .banner-manage-status＋.status-*（後台一般風格，不新增樣式）。key 是賽事字典既有的字。 */
export function managePill(doc: CompetitionDoc, now: number): { css: string; key: string } {
  if (doc.hidden) return { css: 'expired', key: 'moderateHidden' };
  if (doc.status === 'draft') return { css: 'scheduled', key: 'draft' };
  if (doc.status === 'cancelled') return { css: 'cancelled', key: 'cancelled' };
  if (doc.status === 'postponed') return { css: 'full', key: 'postponed' };
  const phase = competitionPhase(doc, now);
  if (phase === 'done') return { css: 'ended', key: 'phaseDone' };
  if (phase === 'live') return { css: 'active', key: 'phaseLive' };
  if (phase === 'warm') return { css: 'upcoming', key: 'statusWarm' };
  if (now < doc.regOpenAt) return { css: 'upcoming', key: 'statusSoon' };
  return { css: 'open', key: 'recruiting' };
}

export function manageMeta(doc: CompetitionDoc): string {
  const venue = firstVenueName(doc);
  const date = formatInAppDates(doc);
  return venue ? `${venue} ・ ${date}` : date;
}

function liveFirst(doc: CompetitionDoc, now: number): boolean {
  return !doc.hidden && doc.status === 'published' && competitionPhase(doc, now) === 'live';
}

function byCid(a: CompetitionDoc, b: CompetitionDoc): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** 以 cid 去重（同一場同時是我主辦又是我代表的俱樂部主辦：先到的留下）後排序。 */
export function sortManage(items: readonly ManageItem[], tab: ManageTab, now: number): ManageItem[] {
  const seen = new Set<string>();
  const rows: ManageItem[] = [];
  for (const item of items) {
    if (seen.has(item.doc.id)) continue;
    seen.add(item.doc.id);
    if (passesManageTab(item.doc, tab, now)) rows.push(item);
  }
  if (tab === 'hidden') {
    return rows.sort((a, b) => {
      const ha = a.doc.hiddenAt ?? null;
      const hb = b.doc.hiddenAt ?? null;
      if (ha !== hb) {
        if (ha == null) return 1;
        if (hb == null) return -1;
        return hb - ha;
      }
      return b.doc.firstMatchAt - a.doc.firstMatchAt || byCid(a.doc, b.doc);
    });
  }
  return rows.sort((a, b) => {
    const la = liveFirst(a.doc, now);
    const lb = liveFirst(b.doc, now);
    if (la !== lb) return la ? -1 : 1;
    return b.doc.firstMatchAt - a.doc.firstMatchAt || byCid(a.doc, b.doc);
  });
}
