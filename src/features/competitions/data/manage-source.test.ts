import { describe, expect, it } from 'vitest';
import { competition, NOW } from '../testing/screen-fixtures';
import { createManageSource, type ManageSdk } from './manage-source';
import type { CompetitionDoc } from './types';

const DAY = 86_400_000;

type Clause =
  | { t: 'where'; field: string; op: string; value: unknown }
  | { t: 'limit'; n: number }
  | { t: 'orderBy'; field: string; dir: 'asc' | 'desc' }
  | { t: 'after'; snap: { id: string } };

interface Row { id: string; data: Record<string, unknown> }

/** 只實作賽事管理用到的查詢：等號、array-contains-any、單欄位排序、startAfter、limit。計讀數：回幾筆算幾筆，0 筆算 1。 */
function fakeSdk(collections: Record<string, Row[]>) {
  const log: { path: string; clauses: Clause[] }[] = [];
  let reads = 0;
  const sdk: ManageSdk = {
    doc: () => { throw new Error('not used'); },
    collection: (_db, path) => path,
    query: (col, ...clauses) => ({ path: col as string, clauses: clauses as Clause[] }),
    where: (field, op, value) => ({ t: 'where', field, op, value }),
    limit: (n) => ({ t: 'limit', n }),
    orderBy: (field, dir = 'asc') => ({ t: 'orderBy', field, dir }),
    startAfter: (snap) => ({ t: 'after', snap }),
    getDoc: async () => { throw new Error('not used'); },
    getDocs: async (q) => {
      const { path, clauses } = q as { path: string; clauses: Clause[] };
      log.push({ path, clauses });
      let rows = [...(collections[path] ?? [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      for (const c of clauses) {
        if (c.t !== 'where') continue;
        if (c.op === '==') rows = rows.filter((r) => r.data[c.field] === c.value);
        else if (c.op === 'array-contains-any') {
          rows = rows.filter((r) => Array.isArray(r.data[c.field]) && (r.data[c.field] as unknown[]).some((v) => (c.value as unknown[]).includes(v)));
        } else throw new Error(c.op);
      }
      const order = clauses.find((c): c is Extract<Clause, { t: 'orderBy' }> => c.t === 'orderBy');
      if (order) {
        rows.sort((a, b) => {
          const d = (a.data[order.field] as number) - (b.data[order.field] as number);
          return (order.dir === 'desc' ? -d : d) || (a.id < b.id ? (order.dir === 'desc' ? 1 : -1) : (order.dir === 'desc' ? -1 : 1));
        });
      }
      const after = clauses.find((c): c is Extract<Clause, { t: 'after' }> => c.t === 'after');
      if (after) rows = rows.slice(rows.findIndex((r) => r.id === after.snap.id) + 1);
      const lim = clauses.find((c): c is Extract<Clause, { t: 'limit' }> => c.t === 'limit');
      if (lim) rows = rows.slice(0, lim.n);
      reads += Math.max(1, rows.length);
      return { docs: rows.map((r) => ({ id: r.id, data: () => r.data })) };
    },
  };
  return { sdk, log, reads: () => reads };
}

function comp(id: string, partial: Partial<CompetitionDoc> = {}): Row {
  const { id: _omit, ...data } = competition({ id, name: id, ...partial });
  return { id, data };
}

function comps(n: number, prefix: string, partial: (i: number) => Partial<CompetitionDoc> = () => ({})): Row[] {
  return Array.from({ length: n }, (_, i) => comp(`${prefix}${String(i).padStart(2, '0')}`, { firstMatchAt: NOW + i * DAY, ...partial(i) }));
}

function setup(collections: Record<string, Row[]>, input: Parameters<typeof createManageSource>[0], missing: string[] = []) {
  const fake = fakeSdk(collections);
  let gets = 0;
  const all = Object.values(collections).flat();
  const source = createManageSource(input, {
    getDb: async () => ({}),
    loadSdk: async () => fake.sdk,
    getCompetition: async (cid) => {
      gets += 1;
      if (missing.includes(cid)) throw new Error('permission-denied');
      const row = all.find((r) => r.id === cid && 'firstMatchAt' in r.data);
      return row ? { ...(row.data as Omit<CompetitionDoc, 'id'>), id: cid } as CompetitionDoc : null;
    },
  });
  return { source, fake, gets: () => gets };
}

describe('賽事管理分頁查詢（站長 11-30 第 6 項，首屏 ≤30 讀）', () => {
  it('管理員：首場新到舊每頁 10 筆，startAfter 接續；首屏 10 讀、不另讀已下架', async () => {
    const { source, fake } = setup({ competitions: comps(23, 'c') }, { uid: 'admin', admin: true, repClubs: [], clubPublicOnly: false });
    const p1 = await source.first();
    expect(p1.items.map((i) => i.doc.id)).toEqual(['c22', 'c21', 'c20', 'c19', 'c18', 'c17', 'c16', 'c15', 'c14', 'c13']);
    expect(p1.items.every((i) => i.via === 'admin')).toBe(true);
    expect(p1.more).toBe(true);
    expect(fake.reads()).toBe(10);
    expect(fake.log[0]!.clauses).toContainEqual({ t: 'orderBy', field: 'firstMatchAt', dir: 'desc' });
    const p2 = await source.next();
    expect(p2.items[0]!.doc.id).toBe('c12');
    const p3 = await source.next();
    expect(p3.items.map((i) => i.doc.id)).toEqual(['c02', 'c01', 'c00']);
    expect(p3.more).toBe(false);
    // 讀完不再查
    const calls = fake.log.length;
    expect((await source.next()).items).toEqual([]);
    expect(fake.log.length).toBe(calls);
  });

  it('管理員已下架：hidden == true、不 orderBy（免新索引）、每頁 10', async () => {
    const rows = [...comps(5, 'v'), ...comps(12, 'h', () => ({ hidden: true }))];
    const { source, fake } = setup({ competitions: rows }, { uid: 'admin', admin: true, repClubs: [], clubPublicOnly: false });
    const p1 = await source.firstHidden!();
    expect(p1.items).toHaveLength(10);
    expect(p1.items.every((i) => i.doc.hidden)).toBe(true);
    expect(fake.log[0]!.clauses.some((c) => c.t === 'orderBy')).toBe(false);
    const p2 = await source.nextHidden!();
    expect(p2.items).toHaveLength(2);
    expect(p2.more).toBe(false);
  });

  it('主辦：cpMine 只查 host／coHost、每頁 6、每筆讀根文件；讀不到的略過；代表俱樂部首屏只讀第一家 5 筆', async () => {
    const mineRows: Row[] = [
      ...Array.from({ length: 8 }, (_, i) => ({ id: `m${i}`, data: { cid: `m${i}`, name: `m${i}`, roles: [i % 2 ? 'coHost' : 'host'], host: i % 2 === 0, hidden: i === 0 } })),
      { id: 'p0', data: { cid: 'p0', name: 'p0', roles: ['player'] } },
    ];
    const collections = {
      'cpMine/U1/items': mineRows,
      competitions: [
        ...Array.from({ length: 8 }, (_, i) => comp(`m${i}`, { hidden: i === 0 })),
        comp('p0'),
        ...comps(7, 'a', () => ({ hostTeamId: 'club_a' })),
        ...comps(3, 'b', () => ({ hostTeamId: 'club_b' })),
        comp('a_internal', { hostTeamId: 'club_a', visibility: 'internal' }),
      ],
    };
    const { source, fake, gets } = setup(collections, {
      uid: 'U1', admin: false, repClubs: [{ id: 'club_a', name: 'A' }, { id: 'club_b', name: 'B' }], clubPublicOnly: true,
    }, ['m3']);
    const p1 = await source.first();
    // cpMine 6 筆（m3 讀不到略過）＋club_a 5 筆
    expect(p1.items.filter((i) => i.via !== 'club').map((i) => i.doc.id)).toEqual(['m0', 'm1', 'm2', 'm4', 'm5']);
    expect(p1.items.find((i) => i.doc.id === 'm0')).toMatchObject({ via: 'host', doc: { hidden: true } });
    expect(p1.items.find((i) => i.doc.id === 'm1')?.via).toBe('coHost');
    expect(p1.items.filter((i) => i.via === 'club').map((i) => i.doc.id)).toEqual(['a00', 'a01', 'a02', 'a03', 'a04']);
    expect(p1.more).toBe(true);
    // 首屏：cpMine 6＋根文件 6＋俱樂部 5＝17（Rules 相依另計，最壞 30）
    expect(fake.reads() + gets()).toBe(17);
    expect(fake.log.map((l) => l.path)).toEqual(['cpMine/U1/items', 'competitions']);
    expect(fake.log[0]!.clauses).toContainEqual({ t: 'where', field: 'roles', op: 'array-contains-any', value: ['host', 'coHost'] });
    expect(fake.log[1]!.clauses).toContainEqual({ t: 'where', field: 'visibility', op: '==', value: 'public' });
    // 查看更多：cpMine 下一頁、club_a 下一頁、club_b 第一頁
    const p2 = await source.next();
    expect(p2.items.map((i) => i.doc.id).sort()).toEqual(['a05', 'a06', 'b00', 'b01', 'b02', 'm6', 'm7']);
    expect(p2.more).toBe(false);
  });

  it('俱樂部單家讀取失敗略過、不擋整頁（第二次失敗才放棄）；cpMine 失敗才整頁失敗，重試從第一頁重讀', async () => {
    const fake = fakeSdk({ competitions: comps(2, 'a', () => ({ hostTeamId: 'club_a' })) });
    let failMine = true;
    const sdk: ManageSdk = {
      ...fake.sdk,
      getDocs: async (q) => {
        const { path } = q as { path: string };
        if (path.startsWith('cpMine/') && failMine) throw new Error('unavailable');
        if (path === 'competitions') throw new Error('permission-denied');
        return fake.sdk.getDocs(q);
      },
    };
    const source = createManageSource(
      { uid: 'U1', admin: false, repClubs: [{ id: 'club_a', name: 'A' }], clubPublicOnly: true },
      { getDb: async () => ({}), loadSdk: async () => sdk, getCompetition: async () => null },
    );
    await expect(source.first()).rejects.toThrow('unavailable');
    failMine = false;
    const page = await source.first();
    expect(page).toEqual({ items: [], more: true, incomplete: true });
    expect(await source.next()).toEqual({ items: [], more: false, incomplete: true });
  });

  it('查看更多部分失敗不跳頁（審查 P2-1）：cpMine 失敗＝整頁失敗、俱樂部游標不動，重試讀回同一頁', async () => {
    const mineRows: Row[] = Array.from({ length: 12 }, (_, i) => ({ id: `m${String(i).padStart(2, '0')}`, data: { cid: `m${i}`, roles: ['host'], host: true } }));
    const fake = fakeSdk({ 'cpMine/U1/items': mineRows, competitions: comps(12, 'a', () => ({ hostTeamId: 'club_a' })) });
    let failMine = false;
    const sdk: ManageSdk = {
      ...fake.sdk,
      getDocs: async (q) => {
        if ((q as { path: string }).path.startsWith('cpMine/') && failMine) throw new Error('unavailable');
        return fake.sdk.getDocs(q);
      },
    };
    const source = createManageSource(
      { uid: 'U1', admin: false, repClubs: [{ id: 'club_a', name: 'A' }], clubPublicOnly: true },
      { getDb: async () => ({}), loadSdk: async () => sdk, getCompetition: async () => null },
    );
    const p1 = await source.first();
    expect(p1.items.map((i) => i.doc.id)).toEqual(['a00', 'a01', 'a02', 'a03', 'a04']);
    failMine = true;
    await expect(source.next()).rejects.toThrow('unavailable');
    failMine = false;
    const p2 = await source.next();
    expect(p2.items.map((i) => i.doc.id)).toEqual(['a05', 'a06', 'a07', 'a08', 'a09']);
  });

  it('俱樂部單家失敗：這頁略過、游標不動、標 incomplete，下次重讀同一頁；連續失敗 2 次才放棄', async () => {
    const fake = fakeSdk({ competitions: comps(12, 'a', () => ({ hostTeamId: 'club_a' })) });
    let failClub = 0;
    const sdk: ManageSdk = {
      ...fake.sdk,
      getDocs: async (q) => {
        if ((q as { path: string }).path === 'competitions' && failClub > 0) {
          failClub -= 1;
          throw new Error('unavailable');
        }
        return fake.sdk.getDocs(q);
      },
    };
    const source = createManageSource(
      { uid: 'U1', admin: false, repClubs: [{ id: 'club_a', name: 'A' }], clubPublicOnly: true },
      { getDb: async () => ({}), loadSdk: async () => sdk, getCompetition: async () => null },
    );
    await source.first();
    failClub = 1;
    const miss = await source.next();
    expect(miss).toEqual({ items: [], more: true, incomplete: true });
    const again = await source.next();
    expect(again.items.map((i) => i.doc.id)).toEqual(['a05', 'a06', 'a07', 'a08', 'a09']);
    failClub = 2;
    expect((await source.next()).more).toBe(true);
    const gaveUp = await source.next();
    expect(gaveUp).toEqual({ items: [], more: false, incomplete: true });
  });

  it('根文件讀失敗被略過時標 incomplete（頁面據此不清抽屜線索）', async () => {
    const { source } = setup({
      'cpMine/U1/items': [{ id: 'x', data: { cid: 'x', roles: ['host'], host: true } }],
      competitions: [comp('x')],
    }, { uid: 'U1', admin: false, repClubs: [], clubPublicOnly: true }, ['x']);
    expect(await source.first()).toEqual({ items: [], more: false, incomplete: true });
  });

  it('沒有安全的 uid：不查 cpMine', async () => {
    const { source, fake } = setup({}, { uid: 'a/b', admin: false, repClubs: [], clubPublicOnly: true });
    expect(await source.first()).toEqual({ items: [], more: false });
    expect(fake.log).toHaveLength(0);
  });
});
