// 索引讀取：REST 文件解析、分片接合、版本不符／失敗回 null、快取新舊、最近搜尋。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchSearchIndex,
  isFresh,
  parseRestDoc,
  parseRows,
  pushRecent,
  readRecent,
  readSearchCache,
  rowToDoc,
  SEARCH_CACHE_FRESH_MS,
  searchIndexDocUrl,
  writeSearchCache,
} from './search-index-client';

function restDoc(over: Record<string, unknown> = {}): unknown {
  return {
    fields: {
      v: { integerValue: '1' },
      parts: { integerValue: '1' },
      builtAt: { timestampValue: '2026-12-09T04:30:00Z' },
      hot: { arrayValue: { values: [{ stringValue: '足球' }, { stringValue: '西屯' }] } },
      syn: { stringValue: JSON.stringify([['比賽', '賽事'], ['只有一個']]) },
      data: { stringValue: JSON.stringify([['e', 'ce_1', '週三夜踢', '西屯足球場', ['足球'], '2026-12-10', 'open', 'football', 0, 'b']]) },
      ...over,
    },
  };
}
function okFetch(bodies: Record<string, unknown>): typeof fetch {
  return vi.fn(async (url: RequestInfo | URL) => {
    const key = String(url).split('/').pop() ?? '';
    const body = bodies[key];
    if (!body) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify(body), { status: 200 });
  }) as unknown as typeof fetch;
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('rowToDoc / parseRows', () => {
  it('固定位置陣列轉成 SearchDoc；黑名單只留旗標', () => {
    expect(rowToDoc(['e', 'ce_1', '週三夜踢', '西屯', ['足球'], '2026-12-10', 'open', 'football', 0, 'b'])).toEqual({
      k: 'event', id: 'ce_1', n: '週三夜踢', p: '西屯', t: ['足球'], d: '2026-12-10', s: 'open', sp: 'football', b: true,
    });
  });
  it('後端狀態碼對到前端：upcoming→soon，不認得的不帶狀態', () => {
    const s = (code: string) => rowToDoc(['c', 'cp_1', '盃', '', [], '2026-12-20', code, '', 0, ''])?.s;
    expect(s('upcoming')).toBe('soon');
    expect(s('closed')).toBe('closed');
    expect(s('postponed')).toBe('postponed');
    expect(s('cancelled')).toBe('cancelled');
    expect(s('soon')).toBeUndefined();
    expect(s('constructor')).toBeUndefined();
  });
  it('形狀不對的條目丟掉，不影響其他條目', () => {
    expect(parseRows(JSON.stringify([['x', 'a', 'b'], ['k', '', '名'], 'bad', ['k', 't1', '西屯 FC', '', [], '', '', '', 48, '']]))).toEqual([
      { k: 'club', id: 't1', n: '西屯 FC', t: [], c: 48 },
    ]);
    expect(parseRows('not json')).toEqual([]);
  });
});

describe('parseRestDoc', () => {
  it('syn 是壞掉的 JSON 字串時當成沒有', () => {
    expect(parseRestDoc(restDoc({ syn: { stringValue: '{bad' } }))?.syn).toEqual([]);
  });
  it('版本不是 1 不用', () => {
    expect(parseRestDoc(restDoc({ v: { integerValue: '2' } }))).toBeNull();
    expect(parseRestDoc({})).toBeNull();
  });
  it('讀出 hot、syn、data', () => {
    const p = parseRestDoc(restDoc());
    expect(p?.hot).toEqual(['足球', '西屯']);
    expect(p?.syn).toEqual([['比賽', '賽事']]);
  });
});

describe('fetchSearchIndex', () => {
  it('匿名 GET、不帶憑證', async () => {
    const f = okFetch({ public: restDoc() });
    const res = await fetchSearchIndex({ fetchImpl: f, now: () => 1000 });
    expect(res?.data.docs).toHaveLength(1);
    const [url, init] = (f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]!;
    expect(url).toBe(searchIndexDocUrl(1));
    expect(init.credentials).toBe('omit');
    expect(JSON.stringify(init)).not.toMatch(/key=|Authorization/i);
  });
  it('分片照順序接起來；分片 builtAt 不同就整份不用', async () => {
    const part2 = restDoc({ parts: { integerValue: '2' }, data: { stringValue: JSON.stringify([['k', 't1', '西屯 FC', '', [], '', '', '', 48, '']]) } });
    const first = restDoc({ parts: { integerValue: '2' } });
    const ok = await fetchSearchIndex({ fetchImpl: okFetch({ public: first, 'public-2': part2 }) });
    expect(ok?.data.docs.map((d) => d.id)).toEqual(['ce_1', 't1']);
    const bad = restDoc({ builtAt: { timestampValue: '2026-12-08T04:30:00Z' } });
    expect(await fetchSearchIndex({ fetchImpl: okFetch({ public: first, 'public-2': bad }) })).toBeNull();
  });
  it('非 2xx、丟錯都回 null', async () => {
    expect(await fetchSearchIndex({ fetchImpl: okFetch({}) })).toBeNull();
    const boom = vi.fn(async () => { throw new Error('offline'); }) as unknown as typeof fetch;
    expect(await fetchSearchIndex({ fetchImpl: boom })).toBeNull();
  });
});

describe('快取與最近搜尋', () => {
  it('寫入後讀得回來；30 分鐘內算新', async () => {
    const res = await fetchSearchIndex({ fetchImpl: okFetch({ public: restDoc() }), now: () => 1_000 });
    writeSearchCache(res!.cache);
    const c = readSearchCache();
    expect(c?.docs[0]?.id).toBe('ce_1');
    expect(isFresh(c, 1_000 + SEARCH_CACHE_FRESH_MS - 1)).toBe(true);
    expect(isFresh(c, 1_000 + SEARCH_CACHE_FRESH_MS)).toBe(false);
    expect(isFresh(null)).toBe(false);
  });
  it('最近搜尋：去重、最新在前、最多 8 筆', () => {
    for (let i = 0; i < 10; i += 1) pushRecent(`詞${i}`);
    pushRecent('詞5');
    const r = readRecent();
    expect(r).toHaveLength(8);
    expect(r[0]).toBe('詞5');
    expect(new Set(r).size).toBe(8);
  });
});
