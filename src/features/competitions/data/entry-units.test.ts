import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  scan: null as null | { fields: Set<string>; docs: Array<{ docId: string; data: Record<string, unknown> }> },
  getDocs: vi.fn(),
  where: vi.fn(),
  subgroups: vi.fn(),
}));

vi.mock('@/features/profile/data/viewer-team-scan', () => ({
  peekViewerTeamScan: () => h.scan,
}));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ db: {} }) }));
vi.mock('firebase/firestore', () => ({
  collection: () => ({}),
  query: () => ({}),
  where: (...args: unknown[]) => h.where(...args),
  getDocs: () => h.getDocs(),
}));
vi.mock('@/features/clubs/data/subgroups', () => ({
  loadTeamSubgroups: (id: string) => h.subgroups(id),
}));

import sharedVectors from './__fixtures__/subgroup-team-name-vectors.json';
import {
  cleanLine,
  previewSubgroupEntryName,
  collectCoachClubs,
  liveEntryUnits,
  registrableSubgroups,
  resetCoachClubsCacheForTest,
  subgroupEntryName,
  type RegisterSubgroup,
} from './entry-units';

const G = (id: string, gen: number, memberUids: string[], name = `組${id}`): RegisterSubgroup => ({ id, gen, name, memberUids });

// 對照向量（顧問 §3.1197）：第二段後端 composeSubgroupTeamName 要對同一組輸入得到一字不差的結果。
const ENTRY_NAME_VECTORS: Array<[string, string, string]> = [
  ['雷霆 FC', 'A 隊', '雷霆 FC A 隊'],
  ['  雷霆 FC  ', 'B 隊', '雷霆 FC B 隊'],
  ['', 'B 隊', '隊伍 B 隊'],
  // 剛好 30：不縮
  ['一'.repeat(25), '甲乙丙丁', `${'一'.repeat(25)} 甲乙丙丁`],
  // 超過 30：縮俱樂部名、保留完整小組名
  ['臺北市立大安森林公園週末足球同好俱樂部聯', '超級長名稱的守門員與後衛訓練進階小組甲組', '臺北市立大安森林… 超級長名稱的守門員與後衛訓練進階小組甲組'],
  ['ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'Group 1', 'ABCDEFGHIJKLMNOPQRSTU… Group 1'],
  // 截斷處是空白：去尾空白後才接省略號
  ['雷霆 FC 青年 足球隊 台北 分會 第一 支隊', '守門員與後衛訓練進階小組', '雷霆 FC 青年 足球隊 台北… 守門員與後衛訓練進階小組'],
  // 表情符號算 1 個字
  ['😀'.repeat(20), '一二三四五六七八九十', `${'😀'.repeat(18)}… 一二三四五六七八九十`],
  // 剩餘空間不足 1 字：只放小組名；小組名本身超過 30 才截小組名
  ['雷霆', '一'.repeat(28), '一'.repeat(28)],
  ['雷霆', '一'.repeat(35), '一'.repeat(30)],
  // 俱樂部名原有的「…」換成「⋯」（唯一性反例，見下方測試）
  ['甲甲甲甲甲甲甲甲… 乙', '丙'.repeat(18), `甲甲甲甲甲甲甲甲⋯ 乙 ${'丙'.repeat(18)}`],
  ['甲甲甲甲甲甲甲甲… 乙', `乙 ${'丙'.repeat(18)}`, `甲甲甲甲甲甲甲甲… 乙 ${'丙'.repeat(18)}`],
];

describe('subgroupEntryName（與後端同組法，顧問 §3.1197）', () => {
  it.each(ENTRY_NAME_VECTORS)('%s ＋ %s', (club, sg, expected) => {
    const out = subgroupEntryName(club, sg);
    expect(out).toBe(expected);
    expect(Array.from(out).length).toBeLessThanOrEqual(30);
  });
  it('超過上限時小組名完整保留在結尾', () => {
    const out = subgroupEntryName('臺北市立大安森林公園週末足球同好俱樂部聯', '超級長名稱的守門員與後衛訓練進階小組甲組');
    expect(out.endsWith(' 超級長名稱的守門員與後衛訓練進階小組甲組')).toBe(true);
    expect(out).toContain('…');
  });
  it('同一個俱樂部、兩個不同小組：隊名一定不同（即使俱樂部名到上限）', () => {
    const club = '臺北市立大安森林公園週末足球同好俱樂部聯';
    for (const [a, b] of <Array<[string, string]>>[[`${'丙'.repeat(18)}`, `乙 ${'丙'.repeat(18)}`], ['超級長名稱的守門員與後衛訓練進階小組甲組', '超級長名稱的守門員與後衛訓練進階小組乙組'], ['A 隊', 'B 隊'], ['一'.repeat(20), `${'一'.repeat(19)}二`]]) {
      expect(subgroupEntryName(club, a)).not.toBe(subgroupEntryName(club, b));
      expect(subgroupEntryName('雷霆 FC', a)).not.toBe(subgroupEntryName('雷霆 FC', b));
    }
  });
  it('唯一性（性質，小組名 ≤ 27 碼點）：同一俱樂部、不同小組名，隊名一定不同；俱樂部名含「…」也一樣', () => {
    const clubs = ['甲甲甲甲甲甲甲甲… 乙', '雷霆…FC', '……', '臺北市立大安森林公園週末足球同好俱樂部聯', '雷霆 FC', '', 'A…'.repeat(10)];
    const groups = ['丙'.repeat(18), `乙 ${'丙'.repeat(18)}`, 'A 隊', 'B 隊', '… A', `… ${'丙'.repeat(18)}`, '一'.repeat(20), `${'一'.repeat(19)}二`, '乙'];
    for (const club of clubs) {
      const names = groups.map((sg) => subgroupEntryName(club, sg));
      expect(new Set(names).size, club).toBe(groups.length);
    }
  });
});

// 第二段後端共用向量（FC functions-cp/test/fixtures/subgroup-team-name-vectors.json，來源 commit a70043944，原樣複製）：
// 後端 composeSubgroupTeamName 與前端 subgroupEntryName 對這 15 筆必須一字不差。
describe('與第二段後端共用的隊名向量（a70043944）', () => {
  it('共 15 筆、上限 30', () => {
    expect(sharedVectors.vectors).toHaveLength(15);
    expect(sharedVectors.max).toBe(30);
  });
  it.each(sharedVectors.vectors.map((v) => [v.name, v.club, v.subgroup, v.expected] as const))('%s', (_name, club, sg, expected) => {
    expect(subgroupEntryName(club, sg)).toBe(expected);
  });
});


describe('cleanLine 與預覽（後端 FC 3c8b8f32c registerEntry 先對小組名做 cleanLine）', () => {
  it('NFKC、去控制／零寬／雙向控制字元、空白收斂、去頭尾', () => {
    expect(cleanLine('  Ａ' + '\u200b' + '隊' + '\u202e' + '　' + '\n' + '甲  ')).toBe('A隊 甲');
    expect(cleanLine('\u00ad' + '軟' + '\u3164')).toBe('軟');
    expect(cleanLine('A' + '\t\t' + 'B')).toBe('AB'); // 定位字元屬控制字元，先被去掉（與後端相同），不是變空白
  });
  it('預覽隊名＝對小組名 cleanLine 後再組名（俱樂部名不清理，跟後端一樣）', () => {
    expect(previewSubgroupEntryName('雷霆 FC', ' Ａ' + '\u200b' + ' 隊 ')).toBe('雷霆 FC A 隊');
    expect(previewSubgroupEntryName('雷霆 FC', 'B 隊')).toBe(subgroupEntryName('雷霆 FC', 'B 隊'));
    // NFKC 會把「…」（U+2026）轉成「...」，與後端相同
    expect(previewSubgroupEntryName('雷霆', '甲…')).toBe('雷霆 甲...');
  });
  it('共用向量的小組名都已是清理後的樣子：預覽與組名結果相同', () => {
    for (const v of sharedVectors.vectors) {
      if (cleanLine(v.subgroup) !== v.subgroup) continue;
      expect(previewSubgroupEntryName(v.club, v.subgroup), v.name).toBe(v.expected);
    }
  });
});

describe('registrableSubgroups', () => {
  const groups = [G('sg01', 100, ['u_coach', 'u1']), G('sg02', 200, ['u1']), G('sg03', 0, ['u_coach']), G('sg04', 1.5, ['u_coach'])];
  it('代表看到全部世代有效的小組', () => {
    expect(registrableSubgroups(groups, 'u_rep', false).map((g) => g.id)).toEqual(['sg01', 'sg02']);
  });
  it('只是教練：只留本人在 memberUids 的小組', () => {
    expect(registrableSubgroups(groups, 'u_coach', true).map((g) => g.id)).toEqual(['sg01']);
    expect(registrableSubgroups(groups, 'u_other', true)).toEqual([]);
    expect(registrableSubgroups(groups, '', true)).toEqual([]);
  });
});

describe('collectCoachClubs', () => {
  it('coachUids 含本人、有名稱；已是代表的俱樂部不重複、重複文件只留一筆', () => {
    const docs = [
      { id: 'tm_a', data: { name: '雷霆 FC', coachUids: ['u_coach'] } },
      { id: 'tm_a', data: { name: '雷霆 FC', coachUids: ['u_coach'] } },
      { id: 'tm_b', data: { name: '閃電', coachUids: ['u_other'] } },
      { id: 'tm_c', data: { teamName: '颶風', coachUids: ['u_coach'] } },
      { id: 'tm_d', data: { coachUids: ['u_coach'] } },
      { id: 'tm_rep', data: { name: '代表隊', coachUids: ['u_coach'] } },
      { id: 'tm_e', data: { name: '字串', coachUids: 'u_coach' } },
    ];
    expect(collectCoachClubs('u_coach', docs, ['tm_rep'])).toEqual([
      { id: 'tm_a', name: '雷霆 FC' },
      { id: 'tm_c', name: '颶風' },
    ]);
    expect(collectCoachClubs('', docs)).toEqual([]);
  });
});

describe('liveEntryUnits', () => {
  beforeEach(() => {
    resetCoachClubsCacheForTest();
    h.scan = null;
    h.getDocs.mockReset();
    h.where.mockReset();
    h.subgroups.mockReset();
  });

  it('viewer 掃描已查過 coachUids：沿用、不另讀', async () => {
    h.scan = { fields: new Set(['coachUids']), docs: [{ docId: 'tm_a', data: { name: '雷霆 FC', coachUids: ['u_coach'] } }] };
    expect(await liveEntryUnits.coachClubs('u_coach')).toEqual([{ id: 'tm_a', name: '雷霆 FC' }]);
    expect(h.getDocs).not.toHaveBeenCalled();
  });

  it('沒有掃描：查 teams where coachUids array-contains 本人，用文件路徑 id；同一 uid 第二次走快取', async () => {
    h.getDocs.mockResolvedValue({ docs: [{ id: 'doc_path_id', data: () => ({ id: 'field_id', name: '雷霆 FC', coachUids: ['u_coach'] }) }] });
    expect(await liveEntryUnits.coachClubs('u_coach')).toEqual([{ id: 'doc_path_id', name: '雷霆 FC' }]);
    expect(h.where).toHaveBeenCalledWith('coachUids', 'array-contains', 'u_coach');
    await liveEntryUnits.coachClubs('u_coach');
    expect(h.getDocs).toHaveBeenCalledTimes(1);
  });

  it('讀取失敗往外丟、不寫快取，下次重讀', async () => {
    h.getDocs.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ docs: [] });
    await expect(liveEntryUnits.coachClubs('u_coach')).rejects.toThrow('offline');
    expect(await liveEntryUnits.coachClubs('u_coach')).toEqual([]);
    expect(h.getDocs).toHaveBeenCalledTimes(2);
  });

  it('小組走第一段 loadTeamSubgroups（俱樂部文件 id）', async () => {
    h.subgroups.mockResolvedValue({ groups: [G('sg01', 5, [])], takenIds: ['sg01'] });
    expect(await liveEntryUnits.subgroups('tm_a')).toEqual([G('sg01', 5, [])]);
    expect(h.subgroups).toHaveBeenCalledWith('tm_a');
  });
});
