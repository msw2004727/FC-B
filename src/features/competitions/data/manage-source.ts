// 抽屜「賽事管理」的分頁查詢（站長 11-30 第 6 項；設計書 design.md 1.3／1.4）。
// 都用 getDocs、不監聽；進頁讀第一頁，「查看更多」才讀下一頁；游標只存在這個物件裡，離開頁面就丟。
// 首屏讀數上限 30：管理員 10；主辦 cpMine 6＋每筆根文件 6（＋Rules 相依）；代表俱樂部首屏只讀第一家 5 筆，
// 第二家以後併進第一次「查看更多」。都不需要新索引（單欄位自動索引；cpMine 與已下架查詢不 orderBy）。

import type { CpClub } from '../access';
import type { CpFirestoreSdk } from './cp-repo';
import { competitionFromDoc, mineFromDoc } from './cp-repo';
import { MANAGE_PAGE, type ManageItem, type ManagePage, type ManageSource, type ManageVia } from './manage-list';
import type { CompetitionDoc } from './types';

export interface ManageSdk extends CpFirestoreSdk {
  startAfter(snap: unknown): unknown;
}

export interface ManageSourceDeps {
  getDb: () => Promise<unknown>;
  loadSdk: () => Promise<ManageSdk>;
  /** 主辦清單每筆讀根文件（走 repo，Rules canReadCompData）。 */
  getCompetition: (cid: string) => Promise<CompetitionDoc | null>;
}

export interface ManageSourceInput {
  uid: string;
  admin: boolean;
  repClubs: readonly CpClub[];
  /** 一般會員查俱樂部主辦要帶 visibility=='public'（同賽事頁籤 listByHostTeam）。 */
  clubPublicOnly: boolean;
}

type Snap = { id: string; data(): Record<string, unknown> };

/** 一條查詢串：started＝讀過第一頁；done＝最後一頁不滿，沒有下一頁。 */
interface Stream {
  started: boolean;
  done: boolean;
  cursor: unknown;
  read: (sdk: ManageSdk, db: unknown, after: unknown) => Promise<{ snaps: readonly Snap[]; items: ManageItem[] }>;
  size: number;
}

function isSafeId(id: string): boolean {
  return id.length > 0 && !id.includes('/') && id !== '.' && id !== '..';
}

function compItems(snaps: readonly Snap[], via: ManageVia): ManageItem[] {
  const out: ManageItem[] = [];
  for (const snap of snaps) {
    const doc = competitionFromDoc(snap.id, snap.data() ?? {});
    if (doc) out.push({ doc, via });
  }
  return out;
}

function stream(size: number, read: Stream['read']): Stream {
  return { started: false, done: false, cursor: null, read, size };
}

/** 重讀第一頁（重試）前歸零，避免上次失敗時已前進的游標跳過一頁。 */
function reset(s: Stream): void {
  s.started = false;
  s.done = false;
  s.cursor = null;
}

export function createManageSource(input: ManageSourceInput, deps: ManageSourceDeps): ManageSource {
  async function ready(): Promise<{ db: unknown; sdk: ManageSdk }> {
    const [db, sdk] = await Promise.all([deps.getDb(), deps.loadSdk()]);
    return { db, sdk };
  }

  async function pull(s: Stream): Promise<ManageItem[]> {
    const { db, sdk } = await ready();
    const { snaps, items } = await s.read(sdk, db, s.started ? s.cursor : null);
    s.started = true;
    if (snaps.length > 0) s.cursor = snaps[snaps.length - 1];
    if (snaps.length < s.size) s.done = true;
    return items;
  }

  const pending = (list: readonly Stream[]): boolean => list.some((s) => !s.done);

  if (input.admin) {
    const all = stream(MANAGE_PAGE.admin, async (sdk, db, after) => {
      const clauses: unknown[] = [sdk.orderBy!('firstMatchAt', 'desc')];
      if (after) clauses.push(sdk.startAfter(after));
      clauses.push(sdk.limit(MANAGE_PAGE.admin));
      const snap = await sdk.getDocs(sdk.query(sdk.collection(db, 'competitions'), ...clauses));
      return { snaps: snap.docs, items: compItems(snap.docs, 'admin') };
    });
    const hidden = stream(MANAGE_PAGE.admin, async (sdk, db, after) => {
      const clauses: unknown[] = [sdk.where('hidden', '==', true)];
      if (after) clauses.push(sdk.startAfter(after));
      clauses.push(sdk.limit(MANAGE_PAGE.admin));
      const snap = await sdk.getDocs(sdk.query(sdk.collection(db, 'competitions'), ...clauses));
      return { snaps: snap.docs, items: compItems(snap.docs, 'admin') };
    });
    const page = async (s: Stream): Promise<ManagePage> => {
      const items = s.done ? [] : await pull(s);
      return { items, more: !s.done };
    };
    return {
      first: () => { reset(all); return page(all); },
      next: () => page(all),
      firstHidden: () => { reset(hidden); return page(hidden); },
      nextHidden: () => page(hidden),
    };
  }

  const uid = input.uid;
  const mine = stream(MANAGE_PAGE.mine, async (sdk, db, after) => {
    const clauses: unknown[] = [sdk.where('roles', 'array-contains-any', ['host', 'coHost'])];
    if (after) clauses.push(sdk.startAfter(after));
    clauses.push(sdk.limit(MANAGE_PAGE.mine));
    const snap = await sdk.getDocs(sdk.query(sdk.collection(db, `cpMine/${uid}/items`), ...clauses));
    const rows = snap.docs
      .map((d) => mineFromDoc(d.id, d.data() ?? {}))
      .filter((row): row is NonNullable<typeof row> => row != null);
    // 每筆讀根文件（平行）。單筆讀不到（已刪、權限）就略過，不讓整頁失敗。
    const docs = await Promise.all(rows.map(async (row): Promise<ManageItem | null> => {
      try {
        const doc = await deps.getCompetition(row.cid);
        return doc ? { doc, via: row.roles.includes('host') ? 'host' : 'coHost' } : null;
      } catch {
        return null;
      }
    }));
    const items = docs.filter((item): item is ManageItem => item != null);
    return { snaps: snap.docs, items };
  });
  const clubs = input.repClubs.filter((club) => isSafeId(club.id)).map((club) => stream(MANAGE_PAGE.club, async (sdk, db, after) => {
    const clauses: unknown[] = [sdk.where('hostTeamId', '==', club.id)];
    if (input.clubPublicOnly) clauses.push(sdk.where('visibility', '==', 'public'));
    if (after) clauses.push(sdk.startAfter(after));
    clauses.push(sdk.limit(MANAGE_PAGE.club));
    const snap = await sdk.getDocs(sdk.query(sdk.collection(db, 'competitions'), ...clauses));
    return { snaps: snap.docs, items: compItems(snap.docs, 'club') };
  }));
  const streams = [mine, ...clubs];
  const resetAll = (): void => {
    streams.forEach(reset);
    if (!isSafeId(uid)) mine.done = mine.started = true;
  };

  // 首屏：cpMine＋第一家俱樂部。之後每次「查看更多」：每條還沒讀完（或還沒開始）的串各讀一頁。
  // cpMine 失敗才讓整頁失敗（主要來源）；俱樂部單家失敗略過、標成讀完，不擋其他。
  async function step(list: readonly Stream[]): Promise<ManagePage> {
    const results = await Promise.all(list.map(async (s) => {
      if (s.done) return [] as ManageItem[];
      if (s === mine) return pull(s);
      try {
        return await pull(s);
      } catch {
        s.started = true;
        s.done = true;
        return [] as ManageItem[];
      }
    }));
    return { items: results.flat(), more: pending(streams) };
  }

  return {
    first: () => { resetAll(); return step(streams.slice(0, 2)); },
    next: () => step(streams),
  };
}
