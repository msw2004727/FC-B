// 場次直播連結登記表（站長 12-09）。網址向量與後端 functions-cp/test/cp-live-link.test.ts 同一組，兩邊結果必須一致。
import { describe, expect, it } from 'vitest';
import {
  HIGHLIGHTS_MAX, LINK_NAME_MAX, LIVE_LINKS_MAX, PLATFORMS, highlightCountOf, highlightsOf, liveLinkUrl, liveLinksOf,
  parseHighlightUrl, parseLiveUrl, platformOf, summaryLiveOf,
} from './platforms';

const ACCEPT: Array<[string, { p: string; id: string }]> = [
  ['https://www.youtube.com/watch?v=4t4AQ15yj1M', { p: 'youtube', id: '4t4AQ15yj1M' }],
  ['https://youtube.com/watch?v=4t4AQ15yj1M&t=30s', { p: 'youtube', id: '4t4AQ15yj1M' }],
  ['https://m.youtube.com/watch?v=aqz-KE-bpKQ', { p: 'youtube', id: 'aqz-KE-bpKQ' }],
  ['https://youtu.be/aqz-KE-bpKQ?si=abc', { p: 'youtube', id: 'aqz-KE-bpKQ' }],
  ['https://www.youtube.com/live/4t4AQ15yj1M?feature=share', { p: 'youtube', id: '4t4AQ15yj1M' }],
  ['https://youtube.com/shorts/aqz-KE-bpKQ', { p: 'youtube', id: 'aqz-KE-bpKQ' }],
  ['https://www.youtube.com/embed/aqz-KE-bpKQ', { p: 'youtube', id: 'aqz-KE-bpKQ' }],
  ['  HTTPS://WWW.YOUTUBE.COM/watch?v=4t4AQ15yj1M  ', { p: 'youtube', id: '4t4AQ15yj1M' }],
  ['https://discord.gg/demo-cup', { p: 'discord', id: 'demo-cup' }],
  ['https://discord.com/invite/AbC123', { p: 'discord', id: 'AbC123' }],
  ['https://www.discord.com/invite/AbC123', { p: 'discord', id: 'AbC123' }],
  ['https://s.xbotgo.com/j/t16k6j', { p: 'xbotgo', id: 't16k6j' }],
  ['https://s.xbotgo.com/j/t16k6j/', { p: 'xbotgo', id: 't16k6j' }],
  ['https://S.XBOTGO.COM/j/AbC9?from=share#x', { p: 'xbotgo', id: 'AbC9' }],
];

const REJECT: string[] = [
  'https://www.youtube.com@evil.com/watch?v=4t4AQ15yj1M', // @ 混淆
  'https://evil.com\\@www.youtube.com/watch?v=4t4AQ15yj1M', // 反斜線混淆
  'https://youtube.com./watch?v=4t4AQ15yj1M', // 尾點
  'https://www.youtube.com:0/watch?v=4t4AQ15yj1M', // 埠號 0
  'https://xn--yutube-wqf.com/watch?v=4t4AQ15yj1M', // punycode 仿冒
  'https://www.youtube.com/watch?v=4t4AQ15yj1M%2F', // ID 夾 %2F
  '//www.youtube.com/watch?v=4t4AQ15yj1M', // 無協定
  'https://discord.gg/abc%2F..%2Fx', // 邀請碼夾 %2F
  'http://www.youtube.com/watch?v=4t4AQ15yj1M',
  'javascript:alert(1)',
  'data:text/html,<script>alert(1)</script>',
  'https://evil.youtube.com/watch?v=4t4AQ15yj1M',
  'https://youtube.com.evil.com/watch?v=4t4AQ15yj1M',
  'https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ',
  'https://user:pw@www.youtube.com/watch?v=4t4AQ15yj1M',
  'https://www.youtube.com:8443/watch?v=4t4AQ15yj1M',
  'https://www.youtube.com/watch?v=short',
  'https://www.youtube.com/watch?v=4t4AQ15yj1M"onload=x',
  'https://www.youtube.com/@LofiGirl/live',
  'https://www.youtube.com/channel/UCSJ4gkVC6NrvII8umztf0Ow/live',
  'https://youtu.be/aqz-KE-bpKQ/extra',
  'https://discord.com/channels/1/2',
  'https://discord.gg/a',
  'https://discord.gg/abc/def',
  'https://discord.gg/abc%20def',
  'https://example.com/live/abc',
  'https://www.twitch.tv/somechannel',
  'https://cloud.xbotgo.net/live?userId=abc&matchName=x', // 長網址帶 userId，不收
  'https://xbotgo.com/j/t16k6j',
  'https://www.xbotgo.com/j/t16k6j',
  'https://evil.s.xbotgo.com/j/t16k6j',
  'http://s.xbotgo.com/j/t16k6j',
  'https://s.xbotgo.com/t16k6j',
  'https://s.xbotgo.com/j/t16k6j/extra',
  'https://s.xbotgo.com/j/abc', // 太短
  `https://s.xbotgo.com/j/${'a'.repeat(17)}`, // 太長
  'https://s.xbotgo.com/j/t16-k6j',
  'https://s.xbotgo.com/j/t16k6j%2F..',
  'https://s.xbotgo.com/j/t16k6j"onload=x',
  'not a url',
  `https://www.youtube.com/watch?v=4t4AQ15yj1M&x=${'a'.repeat(300)}`,
];

describe('直播網址白名單（與後端同一組向量）', () => {
  it.each(ACCEPT)('收：%s', (url, want) => {
    expect(parseLiveUrl(url)).toEqual(want);
  });
  it.each(REJECT)('不收：%s', (url) => {
    expect(parseLiveUrl(url)).toBeNull();
  });
});

describe('樣板組網址', () => {
  it('YouTube 嵌入用隱私加強網域、靜音自動播放；開啟網址可再解析回同一筆', () => {
    const yt = platformOf('youtube')!;
    expect(yt.embedUrl!('aqz-KE-bpKQ')).toBe('https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?autoplay=1&mute=1&playsinline=1&rel=0');
    for (const link of [{ p: 'youtube', id: 'aqz-KE-bpKQ' }, { p: 'discord', id: 'demo-cup' }, { p: 'xbotgo', id: 't16k6j' }] as const) {
      expect(parseLiveUrl(liveLinkUrl(link))).toEqual(link);
    }
  });
  it('XbotGo 站內嵌入：嵌入與開啟都由代碼重組成短網址，不靜音提示', () => {
    const xb = platformOf('xbotgo')!;
    expect(xb.mode).toBe('embed');
    expect(xb.embedUrl!('t16k6j')).toBe('https://s.xbotgo.com/j/t16k6j');
    expect(xb.openUrl('t16k6j')).toBe('https://s.xbotgo.com/j/t16k6j');
    expect(xb.muted).toBeUndefined();
  });
  it('Discord 不嵌入（邀請頁 X-Frame-Options: DENY）', () => {
    expect(platformOf('discord')!.mode).toBe('external');
    expect(platformOf('discord')!.embedUrl).toBeUndefined();
  });
  it('每個平台都有樣板；嵌入網址只用 https 固定網域', () => {
    const embedHost: Record<string, string> = { youtube: 'www.youtube-nocookie.com', xbotgo: 's.xbotgo.com' };
    for (const p of PLATFORMS) {
      expect(new URL(p.openUrl('abc-1234567')).protocol).toBe('https:');
      if (p.embedUrl) expect(new URL(p.embedUrl('aqz-KE-bpKQ')).hostname).toBe(embedHost[p.key]);
    }
    expect(PLATFORMS.filter((p) => p.embedUrl).map((p) => p.key)).toEqual(['youtube', 'xbotgo']);
  });
});

const ytId = (i: number): string => `video_${String(i).padStart(5, '0')}`;

describe('讀取端 liveLinksOf', () => {
  it('丟掉壞資料、未知平台、重複的同一支、可疑 ID；同平台不同支留著', () => {
    expect(liveLinksOf(undefined)).toEqual([]);
    expect(liveLinksOf('https://youtu.be/aqz-KE-bpKQ')).toEqual([]);
    expect(liveLinksOf([
      null,
      { p: 'youtube', id: 'aqz-KE-bpKQ', n: '主鏡頭' },
      { p: 'youtube', id: 'aqz-KE-bpKQ' },
      { p: 'youtube', id: '4t4AQ15yj1M' },
      { p: 'twitch', id: 'x' },
      { p: 'discord', id: 'javascript:alert(1)' },
      { p: 'discord', id: 'demo-cup', n: 7 },
    ])).toEqual([{ p: 'youtube', id: 'aqz-KE-bpKQ', n: '主鏡頭' }, { p: 'youtube', id: '4t4AQ15yj1M' }, { p: 'discord', id: 'demo-cup' }]);
    expect(liveLinksOf([{ p: 'xbotgo', id: 'https://cloud.xbotgo.net/live' }])).toEqual([]);
  });
  it('直播最多 10、精華最多 12；名稱超過 20 字不帶', () => {
    expect([LIVE_LINKS_MAX, HIGHLIGHTS_MAX, LINK_NAME_MAX]).toEqual([10, 12, 20]);
    const rows = Array.from({ length: 15 }, (_, i) => ({ p: 'youtube', id: ytId(i) }));
    expect(liveLinksOf(rows)).toHaveLength(10);
    expect(highlightsOf(rows)).toHaveLength(12);
    expect(liveLinksOf([{ p: 'youtube', id: ytId(1), n: '字'.repeat(20) }])[0]!.n).toBe('字'.repeat(20));
    expect(liveLinksOf([{ p: 'youtube', id: ytId(1), n: '字'.repeat(21) }])[0]).not.toHaveProperty('n');
    expect(highlightsOf([{ id: 'bad' }, null, { id: ytId(1), n: '' }, { id: ytId(1) }])).toEqual([{ id: ytId(1) }]);
    expect(highlightsOf({ id: ytId(1) })).toEqual([]);
    expect([undefined, 0, -1, 1.5, '3', 3, 99].map(highlightCountOf)).toEqual([0, 0, 0, 0, 0, 3, 12]);
  });
  // 舊版前端的 liveLinksOf 只取 p、id（多的 c 不看），所以摘要多 c 不會壞；新版照下面收。
  it('摘要 lv：每平台一筆、c 只收 2 以上的整數，其他欄位不帶', () => {
    expect(summaryLiveOf([
      { p: 'youtube', id: ytId(1), c: 3, extra: 1 },
      { p: 'youtube', id: ytId(2) },
      { p: 'discord', id: 'demo-cup', c: 1 },
      { p: 'xbotgo', id: 't16k6j', c: '4' },
    ])).toEqual([{ p: 'youtube', id: ytId(1), c: 3 }, { p: 'discord', id: 'demo-cup' }, { p: 'xbotgo', id: 't16k6j' }]);
    expect(liveLinksOf([{ p: 'youtube', id: ytId(1), c: 3 }])).toEqual([{ p: 'youtube', id: ytId(1) }]);
  });
  it('精華網址只收 YouTube', () => {
    expect(parseHighlightUrl('https://youtu.be/aqz-KE-bpKQ')).toEqual({ p: 'youtube', id: 'aqz-KE-bpKQ' });
    expect(parseHighlightUrl('https://discord.gg/demo-cup')).toBeNull();
    expect(parseHighlightUrl('https://s.xbotgo.com/j/t16k6j')).toBeNull();
  });
});

describe('資料解析帶直播連結', async () => {
  const { matchFromDoc, summaryEntriesFromDoc } = await import('../data/cp-repo');
  const { audienceMatchFromDoc } = await import('../data/audience');
  const raw = {
    divisionId: 'dv_a', status: 'live', round: 1, matchNo: 1,
    home: { teamId: 'a', name: '甲' }, away: { teamId: 'b', name: '乙' },
    live: [{ p: 'youtube', id: 'aqz-KE-bpKQ' }, { p: 'discord', id: 'javascript:x' }],
  };
  it('場次文件：live 再驗一次；沒有就沒有鍵', () => {
    expect(matchFromDoc('mt_1', raw)?.live).toEqual([{ p: 'youtube', id: 'aqz-KE-bpKQ' }]);
    expect(matchFromDoc('mt_1', { ...raw, live: undefined }) ?? {}).not.toHaveProperty('live');
    expect(audienceMatchFromDoc('mt_1', raw)?.live).toEqual([{ p: 'youtube', id: 'aqz-KE-bpKQ' }]);
    expect(audienceMatchFromDoc('mt_1', { ...raw, live: [] }) ?? {}).not.toHaveProperty('live');
    const hl = [{ id: 'aqz-KE-bpKQ', n: '進球' }, { id: 'bad' }];
    for (const parsed of [matchFromDoc('mt_1', { ...raw, hl }), audienceMatchFromDoc('mt_1', { ...raw, hl })]) {
      expect(parsed?.hl).toEqual([{ id: 'aqz-KE-bpKQ', n: '進球' }]);
    }
    expect(matchFromDoc('mt_1', raw) ?? {}).not.toHaveProperty('hl');
  });
  it('摘要片：lv 再驗一次；沒有就沒有鍵', () => {
    const entry = { dv: 'dv_a', r: 1, h: { id: 'a', n: '甲' }, a: { id: 'b', n: '乙' }, s: [0, 0], st: 'live' };
    const [withLv] = summaryEntriesFromDoc({ m: { mt_1: { ...entry, lv: [{ p: 'discord', id: 'demo-cup' }, { p: 'x', id: 'y' }] } } });
    expect(withLv?.lv).toEqual([{ p: 'discord', id: 'demo-cup' }]);
    const [without] = summaryEntriesFromDoc({ m: { mt_1: entry } });
    expect(without).not.toHaveProperty('lv');
    expect(without).not.toHaveProperty('hn');
    const [counted] = summaryEntriesFromDoc({ m: { mt_1: { ...entry, hn: 4, lv: [{ p: 'youtube', id: 'aqz-KE-bpKQ', c: 3 }] } } });
    expect(counted?.hn).toBe(4);
    expect(counted?.lv).toEqual([{ p: 'youtube', id: 'aqz-KE-bpKQ', c: 3 }]);
  });
});
