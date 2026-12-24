// @vitest-environment jsdom
// 觀眾直播：顯示條件、解析容錯、舊資料不壞、這台裝置的隱藏清單。
import { beforeEach, describe, expect, it } from 'vitest';
import { FAN_LIVE_MAX, fanCountOf } from '../live-link/platforms';
import { taipeiMs } from '../format';
import { competitionFromDoc, reportFromDoc, summaryEntriesFromDoc } from './cp-repo';
import { addFanHidden, fanHiddenId, fanInWindow, fanItemsOf, fanMineOf, fanShown, readFanHidden } from './fan-live';

const KICK = taipeiMs(2027, 1, 9, 9, 0);
const HOUR = 3_600_000;
const f = (i: number): string => `fan_${String(i).padStart(12, '0')}`;
const item = (i: number) => ({ f: f(i), id: `video_${String(i).padStart(5, '0')}`, n: `暱稱${i}`, at: KICK });

beforeEach(() => window.localStorage.clear());

describe('按鈕顯示條件', () => {
  it('開賽前 1 小時到開賽後 3 小時（含頭尾）', () => {
    expect(fanInWindow(KICK, KICK - HOUR - 1)).toBe(false);
    expect(fanInWindow(KICK, KICK - HOUR)).toBe(true);
    expect(fanInWindow(KICK, KICK + 3 * HOUR)).toBe(true);
    expect(fanInWindow(KICK, KICK + 3 * HOUR + 1)).toBe(false);
    expect(fanShown(KICK, 0, KICK)).toBe(true);
    expect(fanShown(KICK, 0, KICK + 4 * HOUR)).toBe(false);
  });

  it('時段外有人分享過才顯示；沒有開賽時間一律不顯示', () => {
    expect(fanShown(KICK, 2, KICK + 40 * HOUR)).toBe(true);
    expect(fanShown(null, 2, KICK)).toBe(false);
    expect(fanShown(undefined, 0, KICK)).toBe(false);
  });
});

describe('解析容錯', () => {
  it('欄位缺少、型別不對、重複代號的整筆丟掉', () => {
    const rows = fanItemsOf({
      items: [null, 'x', {}, { ...item(1), f: 'short' }, { ...item(2), id: 'https://x' }, { ...item(3), n: 5 }, { ...item(4), n: '  ' },
        item(5), item(5), { ...item(6), at: undefined }, { ...item(7), at: { toMillis: () => 123 } }],
    });
    expect(rows.map((x) => [x.f, x.at])).toEqual([[f(5), KICK], [f(6), null], [f(7), 123]]);
    expect(fanItemsOf(null)).toEqual([]);
    expect(fanItemsOf({ items: 'no' })).toEqual([]);
  });

  it('超過 20 筆只取 20；暱稱最多 20 字', () => {
    expect(fanItemsOf({ items: Array.from({ length: 30 }, (_, i) => item(i)) })).toHaveLength(FAN_LIVE_MAX);
    expect([...fanItemsOf({ items: [{ ...item(1), n: '長'.repeat(50) }] })[0]!.n].length).toBeLessThanOrEqual(20);
  });

  it('本人歸屬與數量', () => {
    expect(fanMineOf({ f: f(1) })).toBe(f(1));
    for (const raw of [null, {}, { f: null }, { f: 3 }]) expect(fanMineOf(raw)).toBeNull();
    expect([undefined, -1, 1.5, '3', 3, 99].map(fanCountOf)).toEqual([0, 0, 0, 0, 3, 20]);
  });
});

describe('舊資料不壞', () => {
  const row = { dv: 'dv', r: 1, h: { id: 'h', n: '海風隊' }, a: { id: 'a', n: '山貓隊' }, s: [0, 0], st: 'scheduled' };

  it('摘要沒有 fn 就沒有這個鍵', () => {
    const [plain, withFans] = summaryEntriesFromDoc({ m: { a: row, b: { ...row, fn: 3 } } });
    expect('fn' in plain!).toBe(false);
    expect(withFans!.fn).toBe(3);
  });

  it('賽事沒有 fanLive＝開放；只有 false 才帶', () => {
    const doc = {
      name: '示範盃', sport: 'football', hostType: 'personal', status: 'published', visibility: 'public', timezone: 'Asia/Taipei',
      regOpenAt: 1, regCloseAt: 2, firstMatchAt: 3, lastMatchAt: 4,
    };
    for (const fanLive of [undefined, true, 'false']) expect('fanLive' in competitionFromDoc('cup', { ...doc, fanLive })!).toBe(false);
    expect(competitionFromDoc('cup', { ...doc, fanLive: false })!.fanLive).toBe(false);
  });

  it('舊檢舉不多欄位；觀眾直播檢舉帶場次、影片與暱稱', () => {
    const old = reportFromDoc('rp', { reason: 'fake', count: 1 })!;
    expect('kind' in old).toBe(false);
    expect(reportFromDoc('rp', { reason: 'fake', kind: 'fanLive', mtId: 'mt1', vid: 'aqz-KE-bpKQ', nick: '阿哲' }))
      .toMatchObject({ kind: 'fanLive', mtId: 'mt1', vid: 'aqz-KE-bpKQ', nick: '阿哲' });
    expect('vid' in reportFromDoc('rp', { reason: 'fake', kind: 'fanLive', vid: 'javascript:1' })!).toBe(false);
  });
});

describe('這台裝置的隱藏清單', () => {
  it('換影片後代號相同也會再出現；壞掉的內容當空清單', () => {
    const key = fanHiddenId('cup', 'mt1', item(1));
    expect(addFanHidden(key)).toEqual([key]);
    expect(readFanHidden()).toEqual([key]);
    expect(fanHiddenId('cup', 'mt1', { f: f(1), id: item(2).id })).not.toBe(key);
    window.localStorage.setItem('tx_cp_fan_hidden', '{broken');
    expect(readFanHidden()).toEqual([]);
  });
});
