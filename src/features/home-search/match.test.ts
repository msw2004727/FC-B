// 站內搜尋比對：包含、同義詞、二字詞、容錯一字、已結束排後、建議詞。
import { describe, expect, it } from 'vitest';
import { isDone, norm, searchIndex, suggest, type SearchDoc } from './match';

const DOCS: SearchDoc[] = [
  { k: 'event', id: 'e1', n: '週三夜踢｜五人制足球', p: '西屯足球場', d: '2026-12-10', s: 'open', t: ['足球'] },
  { k: 'event', id: 'e2', n: '新手團｜西屯羽球入門', p: '西屯運動中心', d: '2026-12-13', s: 'open', t: ['羽球', '新手團'] },
  { k: 'event', id: 'e3', n: '新手友善桌球體驗', p: '北屯運動中心', d: '2026-12-12', s: 'open', t: ['桌球'] },
  { k: 'event', id: 'e4', n: '夜間足球練習', p: '西屯足球場', d: '2026-12-03', s: 'ended', t: ['足球'] },
  { k: 'competition', id: 'c1', n: '台中冬季羽球聯賽', p: '西屯運動中心', d: '2026-12-27', s: 'soon' },
  { k: 'club', id: 'k1', n: '西屯 FC', p: '台中市西屯區', c: 48 },
  { k: 'venue', id: 'v1', n: '西屯足球場', p: '台中市西屯區', c: 6 },
];
const ids = (q: string): string[] => searchIndex(DOCS, q).map((h) => h.doc.id);

describe('norm', () => {
  it('全形轉半形、轉小寫、臺→台、去空白與符號', () => {
    expect(norm(' ＦＣ 臺中｜西屯 ')).toBe('fc台中西屯');
  });
});

describe('searchIndex', () => {
  it('包含比對：名稱、地點、標籤都找得到，已結束排最後', () => {
    const got = ids('西屯');
    expect(got).toEqual(expect.arrayContaining(['e1', 'e2', 'e4', 'c1', 'k1', 'v1']));
    expect(got[got.length - 1]).toBe('e4');
    expect(got).not.toContain('e3');
  });
  it('已取消與已結束一樣排最後、算已結束', () => {
    const docs: SearchDoc[] = [
      { k: 'competition', id: 'x1', n: '西屯盃', s: 'cancelled' },
      { k: 'competition', id: 'x2', n: '西屯盃二', s: 'postponed' },
    ];
    expect(searchIndex(docs, '西屯盃').map((h) => h.doc.id)).toEqual(['x2', 'x1']);
    expect(isDone(docs[0]!)).toBe(true);
    expect(isDone(docs[1]!)).toBe(false);
  });
  it('同義詞：比賽找到聯賽；新手團找到「新手」但不產生「新手團團」', () => {
    const hits = searchIndex(DOCS, '比賽');
    expect(hits.map((h) => h.doc.id)).toContain('c1');
    expect(hits.find((h) => h.doc.id === 'c1')?.fuzzy).toBe('syn');
    const nb = searchIndex(DOCS, '新手團');
    expect(nb.find((h) => h.doc.id === 'e2')?.fuzzy).toBeNull();
    expect(nb.find((h) => h.doc.id === 'e3')?.fuzzy).toBe('syn');
    expect(nb.flatMap((h) => h.marks)).not.toContain('新手團團');
  });
  it('容錯一字：只對 3 字以上', () => {
    const hits = searchIndex(DOCS, '西屯足求場');
    expect(hits.find((h) => h.doc.id === 'v1')?.fuzzy).toBe('typo');
    expect(ids('足求')).toEqual([]);
  });
  it('二字詞重疊達一半以上才算', () => {
    expect(ids('西屯網球場')).toContain('v1');
    expect(ids('大里游泳池')).toEqual([]);
  });
  it('空字串沒有結果；可帶入索引的同義詞表', () => {
    expect(ids('   ')).toEqual([]);
    expect(searchIndex(DOCS, '鬥陣', [['鬥陣', '五人制']]).map((h) => h.doc.id)).toContain('e1');
  });
});

describe('suggest', () => {
  it('找不到時先給共用二字詞的地點／標籤，再補熱門，最多 4 個', () => {
    const out = suggest(DOCS, '足球場夜', ['羽球', '桌球', '籃球', '排球']);
    expect(out[0]).toBe('西屯足球場');
    expect(out).toHaveLength(4);
  });
});
