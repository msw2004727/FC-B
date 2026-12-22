import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompetitionDoc } from '@/features/competitions/data/types';
import type { EventDoc } from '@/features/events/data/types';
import { getVisibleEvents } from '@/features/events/data/visibility';
import { buildClubCompRows, CLUB_COMP_DOC_READS, getTeamGroupEvents, loadClubCompDocs, mergeClubActivities } from './club-activities';

const repo = vi.hoisted(() => ({ getCompetition: vi.fn() }));
vi.mock('@/features/competitions/data/cp-repo', () => ({ getCompetitionsRepo: () => repo }));

const NOW = new Date('2026-12-22T04:00:00Z');
const team = { id: 'legacy-a', _docId: 'doc-a' };
const ev = (id: string, over: Record<string, unknown> = {}): EventDoc =>
  ({ id, _docId: id, title: id, date: '2026/12/25 19:00~21:00', status: 'open', ...over }) as unknown as EventDoc;
const group = (teamId: string, reservedSlots = 5, usedSlots = 0) => ({ teamReservationSummaries: [{ teamId, teamName: 'x', reservedSlots, usedSlots }] });
const ids = (list: readonly EventDoc[]) => list.map((e) => e.id);

describe('getTeamGroupEvents', () => {
  it('兩種隊伍代號都認得', () => {
    expect(ids(getTeamGroupEvents(team, 'legacy-a', [ev('e1', group('legacy-a')), ev('e2', group('doc-a'))], NOW))).toEqual(['e1', 'e2']);
  });
  it('代號只是相似或屬於別隊時不列', () => {
    const others = ['legacy-ab', 'legacy', 'doc-a2', 'LEGACY-A', 'other'].map((id) => ev(id, group(id)));
    expect(getTeamGroupEvents(team, 'legacy-a', others, NOW)).toEqual([]);
  });
  it('俱樂部沒有代號時不會配到沒有代號的團報', () => {
    expect(getTeamGroupEvents({ id: '', _docId: '' }, '', [ev('e', group(''))], NOW)).toEqual([]);
  });
  it('席位都是 0、已開始、已結束、已取消的不列；只有已用席位的要列', () => {
    const list = [
      ev('zero', group('doc-a', 0, 0)),
      ev('past', { ...group('doc-a'), date: '2026/12/21 19:00~21:00' }),
      ev('ended', { ...group('doc-a'), status: 'ended' }),
      ev('cancelled', { ...group('doc-a'), status: 'cancelled' }),
      ev('used', group('doc-a', 0, 2)),
    ];
    expect(ids(getTeamGroupEvents(team, 'legacy-a', list, NOW))).toEqual(['used']);
  });
  it('已是本隊專屬活動的不重複列', () => {
    expect(getTeamGroupEvents(team, 'legacy-a', [ev('own', { ...group('doc-a'), teamOnly: true, creatorTeamIds: ['legacy-a'] })], NOW)).toEqual([]);
  });
  it('先過可見性檢查：訪客看不到私人活動與別隊專屬活動的團報，看得到公開活動', () => {
    const guest = { uid: null, teamIds: new Set<string>(), hasPermission: () => false } as unknown as Parameters<typeof getVisibleEvents>[1];
    const list = [
      ev('public', group('doc-a')),
      ev('private', { ...group('doc-a'), privateEvent: true, creatorUid: 'someone' }),
      ev('other-team', { ...group('doc-a'), teamOnly: true, isPublic: false, creatorTeamIds: ['other'] }),
    ];
    expect(ids(getTeamGroupEvents(team, 'legacy-a', getVisibleEvents(list, guest, []), NOW))).toEqual(['public']);
  });
});

const comp = (over: Partial<CompetitionDoc> = {}): CompetitionDoc => ({
  id: 'c1', name: '盃賽', status: 'published', visibility: 'public', hidden: false, deletingAt: null, endedAt: null,
  firstMatchAt: Date.parse('2026-12-26T02:00:00Z'), lastMatchAt: Date.parse('2026-12-27T02:00:00Z'),
  venues: [{ name: ' ' }, { name: '甲球場' }], cover: { url: 'u', thumb: 't', card: 'c' }, ...over,
}) as unknown as CompetitionDoc;
const rowsOf = (doc?: CompetitionDoc, now = NOW.getTime()) =>
  buildClubCompRows([{ cid: 'c1', name: '投影名稱' }], new Map(doc ? [['c1', doc]] : []), now);

describe('buildClubCompRows', () => {
  it('有文件時帶日期、封面、狀態與場地', () => {
    expect(rowsOf(comp())).toEqual([{ cid: 'c1', name: '盃賽', startMs: Date.parse('2026-12-26T02:00:00Z'), cover: 'c', status: 'upcoming', place: '甲球場' }]);
  });
  it('讀不到文件時只列名稱', () => {
    expect(rowsOf()).toEqual([{ cid: 'c1', name: '投影名稱', startMs: null, cover: '', status: null, place: '' }]);
  });
  it.each([
    ['下架', { hidden: true }],
    ['非公開', { visibility: 'internal' }],
    ['籌備中', { status: 'draft' }],
    ['已取消', { status: 'cancelled' }],
    ['刪除中', { deletingAt: 1 }],
  ])('%s的賽事不列', (_name, over) => {
    expect(rowsOf(comp(over as Partial<CompetitionDoc>))).toEqual([]);
  });
  it.each([
    ['2026-12-26T01:59:59Z', 'upcoming'],
    ['2026-12-26T02:00:00Z', 'live'],
    ['2026-12-27T15:59:59Z', 'live'],
  ])('%s 的狀態是 %s（末場日台北午夜結束）', (at, status) => {
    expect(rowsOf(comp(), Date.parse(at))[0]!.status).toBe(status);
  });
  it('延期顯示延期', () => {
    expect(rowsOf(comp({ status: 'postponed' }))[0]!.status).toBe('postponed');
  });
  it('已結束的不列：末場日台北午夜過後，或已寫結束時間', () => {
    expect(rowsOf(comp(), Date.parse('2026-12-27T16:00:00Z'))).toEqual([]);
    expect(rowsOf(comp({ status: 'postponed', endedAt: 1 }))).toEqual([]);
  });
  it('確定不能看（null）的不列，連名稱也不出', () => {
    expect(buildClubCompRows([{ cid: 'c1', name: '投影名稱' }], new Map([['c1', null]]), NOW.getTime())).toEqual([]);
  });
});

describe('mergeClubActivities', () => {
  it('依日期排序，沒有日期的在最後', () => {
    const rows = mergeClubActivities(
      [ev('o1'), ev('o2', { date: '2026/12/28 10:00~12:00' })],
      [ev('g1', { date: '2026/12/24 10:00~12:00' })],
      [...rowsOf(), ...rowsOf(comp())],
    );
    expect(rows.map((r) => (r.kind === 'comp' ? r.comp.name : r.event.id))).toEqual(['g1', 'o1', '盃賽', 'o2', '投影名稱']);
  });
});

describe('loadClubCompDocs', () => {
  beforeEach(() => repo.getCompetition.mockReset());
  it('被拒或不存在記成 null；斷網不記；都不影響其他場，也不往外拋', async () => {
    repo.getCompetition.mockImplementation(async (cid: string) => {
      if (cid === 'offline') throw Object.assign(new Error('x'), { code: 'unavailable' });
      if (cid === 'denied') throw Object.assign(new Error('x'), { code: 'permission-denied' });
      return cid === 'gone' ? null : comp({ id: cid });
    });
    const docs = await loadClubCompDocs(['ok', 'offline', 'denied', 'gone']);
    expect(docs.get('ok')?.id).toBe('ok');
    expect([docs.has('offline'), docs.get('denied'), docs.get('gone')]).toEqual([false, null, null]);
  });
  it('去重並限制讀取數；空清單不讀', async () => {
    repo.getCompetition.mockResolvedValue(null);
    await loadClubCompDocs([]);
    expect(repo.getCompetition).not.toHaveBeenCalled();
    await loadClubCompDocs(['c0', ...Array.from({ length: 12 }, (_, i) => `c${i}`)]);
    expect(repo.getCompetition).toHaveBeenCalledTimes(CLUB_COMP_DOC_READS);
  });
});
