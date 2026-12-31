import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildEventFlexMessage,
  buildEventLiffUrl,
  buildEventShareAltText,
  buildEventShareOgUrl,
  buildExternalEventFlexMessage,
  buildExternalEventShareAltText,
  buildFlexInfoRow,
  buildShareCapacityText,
  buildShareUrl,
  getEventShareImageUrl,
  getEventShareVersion,
  getEventSportShareImageUrl,
  sanitizeEventShareImageUrl,
} from './event-share-builders';
import { LINE_SHARE_ORIGIN } from '@/ui/mini-app-share-url';

beforeEach(() => {
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('M-091：照 A 分享 builder', () => {
  it('Mini App 與 OG 網址的字串、編碼、版本完全固定', () => {
    expect(buildEventLiffUrl(' a/b ')).toBe(
      `${LINE_SHARE_ORIGIN}/2009525300-AuPGQ0sh?event=a%2Fb`,
    );
    expect(buildShareUrl('team', ' a b ')).toBe(
      `${LINE_SHARE_ORIGIN}/2009525300-AuPGQ0sh?team=a%20b`,
    );
    expect(getEventShareVersion()).toBe('20260707');
    expect(buildEventShareOgUrl(' a/b ')).toBe(
      'https://toosterx.com/event-share/a%2Fb?v=20260707',
    );
    expect(buildEventShareOgUrl('a', '07')).toBe('https://toosterx.com/event-share/a?v=20260707&card=07');
  });

  // 2026-11-06 18:30 台北時間（UTC 10:30）
  const SHARED_AT = Date.UTC(2026, 10, 6, 10, 30);

  it('替代文字保留全形括號、換行、空地點，並附分享當下名額', () => {
    expect(buildEventShareAltText(
      { title: '週末場', date: '2026/10/25 10:00~12:00', current: 12, max: 20 },
      'URL',
      SHARED_AT,
    )).toBe('＜週末場＞\n日期：2026/10/25 10:00~12:00\n地點：\n名額：已報 12／20 人（11/06 18:30 分享時）\nURL');
  });

  it('超過 400 字時截標題與地點，日期、名額與網址保持完整', () => {
    const url = buildEventShareOgUrl('ce_1798643329485_qha6r8', '10');
    const date = '2026/10/25 10:00~12:00';
    for (const [title, location] of [
      ['長'.repeat(500), '球場'], ['短', '地'.repeat(500)], ['長'.repeat(500), '地'.repeat(500)],
      ['😀'.repeat(300), '😀'.repeat(300)], ['長'.repeat(200), '地'.repeat(120)],
    ] as const) {
      const text = buildEventShareAltText({ title, location, date, current: 12, max: 20 }, url, SHARED_AT);
      expect(text.length).toBeLessThanOrEqual(400);
      expect(text.length).toBeGreaterThan(390);
      const lines = text.split('\n');
      expect(lines).toHaveLength(5);
      expect(lines[1]).toBe('日期：' + date);
      expect(lines[3]).toBe('名額：已報 12／20 人（11/06 18:30 分享時）');
      expect(lines[4]).toBe(url);
      expect(text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
      if (title === '短') expect(lines[0]).toBe('＜短＞');
      if (location === '球場') expect(lines[2]).toBe('地點：球場');
    }
    // 剛好放得下時一字不動
    const fixed = buildEventShareAltText({ title: '', location: '', date }, url).length;
    const exact = '滿'.repeat(400 - fixed);
    expect(buildEventShareAltText({ title: exact, location: '', date }, url)).toContain('＜' + exact + '＞');
  });

  it('名額文字：額滿、無上限、沒有資料、台北跨日', () => {
    expect(buildShareCapacityText({ current: 20, max: 20 }, SHARED_AT)).toBe('已額滿 20／20 人（11/06 18:30 分享時）');
    expect(buildShareCapacityText({ current: 21, max: 20 }, SHARED_AT)).toBe('已額滿 21／20 人（11/06 18:30 分享時）');
    expect(buildShareCapacityText({ current: 12, max: 0 }, SHARED_AT)).toBe('已報 12 人（11/06 18:30 分享時）');
    expect(buildShareCapacityText({ max: 20 }, SHARED_AT)).toBe('已報 0／20 人（11/06 18:30 分享時）');
    expect(buildShareCapacityText({}, SHARED_AT)).toBeNull();
    expect(buildShareCapacityText({ type: 'external', current: 0, max: 0 }, SHARED_AT)).toBeNull();
    expect(buildShareCapacityText({ current: 12.7, max: 20 }, SHARED_AT)).toBe('已報 12／20 人（11/06 18:30 分享時）');
    expect(buildShareCapacityText({ current: '12' as unknown as number }, SHARED_AT)).toBeNull();
    // UTC 16:05＝台北隔天 00:05
    expect(buildShareCapacityText({ current: 1, max: 2 }, Date.UTC(2026, 10, 6, 16, 5)))
      .toBe('已報 1／2 人（11/07 00:05 分享時）');
  });

  it('圖片依 A 優先序，拒絕非 http(s)', () => {
    expect(sanitizeEventShareImageUrl(1)).toBe('');
    expect(sanitizeEventShareImageUrl(' javascript:alert(1) ')).toBe('');
    expect(sanitizeEventShareImageUrl(' https://img.test/a.jpg ')).toBe('https://img.test/a.jpg');
    expect(getEventSportShareImageUrl(' BASKETBALL ')).toBe(
      'https://toosterx.com/assets/og/sports/basketball.jpg?v=20260707',
    );
    expect(getEventSportShareImageUrl('other')).toBe('');
    expect(getEventShareImageUrl({
      shareImageUrl: 'https://img.test/share.jpg',
      sportTag: 'football',
      image: 'https://img.test/cover.jpg',
    })).toBe('https://img.test/share.jpg');
    expect(getEventShareImageUrl({ sportTag: 'football' })).toBe(
      'https://toosterx.com/assets/og/sports/football.jpg?v=20260707',
    );
    expect(getEventShareImageUrl({ imageVariants: { cover: 'https://img.test/cover.jpg' } }))
      .toBe('https://img.test/cover.jpg');
  });

  it('最小 Flex 的完整物件照 A', () => {
    expect(buildEventFlexMessage({}, 'URL')).toEqual({
      type: 'bubble',
      size: 'mega',
      body: {
        type: 'box',
        layout: 'vertical',
        contents: [
          {
            type: 'box',
            layout: 'horizontal',
            contents: [{
              type: 'text', text: '⚽ PLAY', size: 'xs', color: '#ffffff',
              weight: 'bold', align: 'center', gravity: 'center',
            }],
            backgroundColor: '#7c3aed',
            cornerRadius: '12px',
            paddingAll: '4px',
            paddingStart: '10px',
            paddingEnd: '10px',
            width: '90px',
          },
          {
            type: 'text', text: '活動', weight: 'bold', size: 'lg',
            wrap: true, maxLines: 2, margin: 'md',
          },
        ],
        paddingAll: '16px',
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        contents: [{
          type: 'button', style: 'primary', color: '#7c3aed',
          action: { type: 'uri', label: '立即報名', uri: 'URL' },
          height: 'sm',
        }],
        paddingAll: '12px',
      },
    });
  });

  it('資訊列與分隊只計 confirmed 且有效的 teamKey', () => {
    expect(buildFlexInfoRow('日期', '今天')).toEqual({
      type: 'box',
      layout: 'horizontal',
      contents: [
        { type: 'text', text: '日期', size: 'sm', color: '#888888', flex: 2 },
        { type: 'text', text: '今天', size: 'sm', color: '#333333', flex: 5, wrap: true },
      ],
    });
    const bubble = buildEventFlexMessage({
      date: '今天',
      location: '球場',
      feeEnabled: true,
      fee: 100,
      current: 18,
      max: 20,
      teamSplit: {
        enabled: true,
        teams: [{ key: 'a', name: '紅隊' }, { key: 'b', name: '藍隊' }],
      },
    }, 'URL', {
      sharedAt: SHARED_AT,
      registrations: [
        { status: 'confirmed', teamKey: 'a' },
        { status: 'waitlisted', teamKey: 'a' },
        { status: 'confirmed', teamKey: 'unknown' },
      ],
    });
    expect(bubble.body?.contents[2]).toEqual({
      type: 'box',
      layout: 'vertical',
      contents: [
        buildFlexInfoRow('日期', '今天'),
        buildFlexInfoRow('地點', '球場'),
        buildFlexInfoRow('名額', '已報 18／20 人（11/06 18:30 分享時）'),
        buildFlexInfoRow('費用', '$100'),
        buildFlexInfoRow('分隊', '紅隊 1 vs 藍隊 0'),
      ],
      margin: 'lg',
      spacing: 'sm',
    });
    expect(JSON.stringify(buildEventFlexMessage({
      teamSplit: { enabled: true, teams: [] },
    }, 'URL'))).toContain('"text":"分隊"');
  });

  it('外部活動保留 A 未編碼 ID 的既有語意與 URL 覆寫', () => {
    expect(buildExternalEventShareAltText({ id: 'a/b', title: '外部' }))
      .toBe(`＜外部＞\n日期：\n連結：${LINE_SHARE_ORIGIN}/2009525300-AuPGQ0sh?event=a/b`);
    expect(buildExternalEventShareAltText({ location: '球場' }, 'OG'))
      .toBe('＜＞\n日期：\n地點：球場\n連結：OG');
    const bubble = buildExternalEventFlexMessage({
      externalUrl: 'https://external.test',
      image: 'https://img.test/a.jpg',
      current: 0,
      max: 0,
    });
    expect(JSON.stringify(bubble.body)).not.toContain('名額');
    expect(buildEventShareAltText({ type: 'external', current: 0, max: 0 }, 'URL')).not.toContain('名額');
    expect(JSON.stringify(bubble.footer)).toContain('"label":"查看活動"');
    expect(JSON.stringify(bubble.footer)).toContain('"uri":"https://external.test"');
    expect(JSON.stringify(bubble.body)).toContain('"width":"110px"');
    expect(bubble.hero).toEqual({
      type: 'image', url: 'https://img.test/a.jpg',
      size: 'full', aspectRatio: '20:13', aspectMode: 'cover',
    });
    expect(JSON.stringify(buildExternalEventFlexMessage({}).footer))
      .toContain('https://example.com');
  });
});
