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

type PageRead = { snaps: readonly Snap[]; items: ManageItem[]; incomplete?: boolean };

/** 一條查詢串：started＝讀過第一頁；done＝最後一頁不滿，沒有下一頁（或連續失敗 2 次放棄）。 */
interface Stream {
  started: boolean;
  done: boolean;
  cursor: unknown;
  /** 連續失敗次數（只用在俱樂部串）。 */
  fails: number;
  read: (sdk: ManageSdk, db: unknown, after: unknown) => Promise<PageRead>;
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
  return { started: false, done: false, cursor: null, fails: 0, read, size };
}

/** 重讀第一頁（重試）前歸零，避免上次失敗時已前進的游標跳過一頁。 */
function reset(s: Stream): void {
  s.started = false;
  s.done = false;
  s.cursor = null;
  s.fails = 0;
}

export function createManageSource(input: ManageSourceInput, deps: ManageSourceDeps): ManageSource {
  async function ready(): Promise<{ db: unknown; sdk: ManageSdk }> {
    const [db, sdk] = await Promise.all([deps.getDb(), deps.loadSdk()]);
    return { db, sdk };
  }

  /** 只讀、不動游標；全部來源都決定好之後才由 commit 寫回（審查 P2-1：部分失敗不得跳頁）。 */
  async function fetchPage(s: Stream): Promise<PageRead> {
    const { db, sdk } = await ready();
    return s.read(sdk, db, s.started ? s.cursor : null);
  }

  function commit(s: Stream, snaps: readonly Snap[]): void {
    s.started = true;
    s.fails = 0;
    if (snaps.length > 0) s.cursor = snaps[snaps.length - 1];
    if (snaps.length < s.size) s.done = true;
  }

  async function pull(s: Stream): Promise<ManageItem[]> {
    const { snaps, items } = await fetchPage(s);
    commit(s, snaps);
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
    let incomplete = false;
    const docs = await Promise.all(rows.map(async (row): Promise<ManageItem | null> => {
      try {
        const doc = await deps.getCompetition(row.cid);
        return doc ? { doc, via: row.roles.includes('host') ? 'host' : 'coHost' } : null;
      } catch {
        incomplete = true;
        return null;
      }
    }));
    const items = docs.filter((item): item is ManageItem => item != null);
    return { snaps: snap.docs, items, incomplete };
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
  // 先全部讀完再一起寫回游標（審查 P2-1）：cpMine 失敗＝整頁失敗、任何串的游標都不動，重試不跳頁；
  // 俱樂部單家失敗：這頁略過、游標不動，下次「查看更多」重讀；連續失敗 2 次才放棄（例如已不是代表、Rules 拒絕）。
  async function step(list: readonly Stream[]): Promise<ManagePage> {
    const live = list.filter((s) => !s.done);
    const results = await Promise.allSettled(live.map((s) => fetchPage(s)));
    const mineAt = live.indexOf(mine);
    const mineRes = mineAt >= 0 ? results[mineAt] : undefined;
    if (mineRes && mineRes.status === 'rejected') throw mineRes.reason;
    const items: ManageItem[] = [];
    let incomplete = false;
    results.forEach((res, i) => {
      const s = live[i]!;
      if (res.status === 'fulfilled') {
        commit(s, res.value.snaps);
        items.push(...res.value.items);
        if (res.value.incomplete) incomplete = true;
        return;
      }
      incomplete = true;
      s.fails += 1;
      if (s.fails >= 2) s.done = true;
    });
    return { items, more: pending(streams), ...(incomplete ? { incomplete } : {}) };
  }

  return {
    first: () => { resetAll(); return step(streams.slice(0, 2)); },
    next: () => step(streams),
  };
}
