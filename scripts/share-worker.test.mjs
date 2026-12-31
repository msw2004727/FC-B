// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import worker from '../public/_worker.js';

const routes = JSON.parse(readFileSync(new URL('../public/_routes.json', import.meta.url), 'utf8'));

const BOT_UA = 'facebookexternalhit/1.1';
const HUMAN_UA = 'Mozilla/5.0 (iPhone) Line/14.0';

function makeCtx() {
  const pending = [];
  return { pending, waitUntil: (p) => { pending.push(p); } };
}

function makeEnv() {
  return { ASSETS: { fetch: vi.fn(async (req) => new Response(`asset:${new URL(req.url).pathname}`, { status: 200 })) } };
}

let cacheStore;
beforeEach(() => {
  cacheStore = new Map();
  globalThis.caches = {
    default: {
      match: vi.fn(async (req) => cacheStore.get(req.url)),
      put: vi.fn(async (req, res) => { cacheStore.set(req.url, res); }),
    },
  };
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete globalThis.caches;
});

describe('_worker.js 分享預覽代理', () => {
  it('/event-share/{id} 轉給 eventShareOg，保留查詢字串並快取 300 秒', async () => {
    const fetchMock = vi.fn(async () => new Response('<meta property="og:title">', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const ctx = makeCtx();
    const res = await worker.fetch(
      new Request('https://toosterx.com/event-share/ce_1?v=20260707', { headers: { 'user-agent': HUMAN_UA } }),
      makeEnv(), ctx,
    );
    expect(fetchMock.mock.calls[0][0])
      .toBe('https://asia-east1-fc-football-6c8dc.cloudfunctions.net/eventShareOg/ce_1?v=20260707');
    // UA 原樣轉給上游（Functions 依 UA 決定要不要跳轉）
    expect(fetchMock.mock.calls[0][1].headers.get('user-agent')).toBe(HUMAN_UA);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=300, s-maxage=300');
    expect(res.headers.get('Content-Security-Policy')).toBe("frame-ancestors 'self'");
    await Promise.all(ctx.pending);
    expect(cacheStore.has('https://toosterx.com/event-share/ce_1?v=20260707&__ogbot=0')).toBe(true);
  });

  it('?card= 只換圖片與 og:url，其他內容不變；名單外、沒帶與 team-share 照原樣', async () => {
    const html = '<title>球局</title><meta property="og:title" content="球局"><meta property="og:image" content="https://toosterx.com/a.jpg">'
      + '<meta property="og:url" content="https://toosterx.com/event-share/ce_1?v=1"><meta name="twitter:image" content="https://toosterx.com/a.jpg">';
    vi.stubGlobal('fetch', vi.fn(async () => new Response(html, { status: 200 })));
    const get = async (path) => (await worker.fetch(new Request('https://toosterx.com' + path, { headers: { 'user-agent': BOT_UA } }), makeEnv(), makeCtx())).text();
    for (const n of ['10', '07', '10']) {
      expect(await get(`/event-share/ce_1?v=1&card=${n}`)).toBe(
        html.replaceAll('https://toosterx.com/a.jpg', `https://toosterx.com/assets/og/share/${n}.jpg`).replace('ce_1?v=1', `ce_1?v=1&amp;card=${n}`),
      );
    }
    for (const path of ['/event-share/ce_1?v=1', '/event-share/ce_1?card=99', '/event-share/ce_1?card=%22%3E', '/event-share/ce_1?card=', '/team-share/t_1?card=10']) {
      expect(await get(path)).toBe(html);
    }
  });

  it('?card= 對得上後端實際輸出的格式（樣本取自 eventShareOg）', async () => {
    const html = readFileSync(new URL('./fixtures/event-share-og.html', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(html, { status: 200 })));
    const res = await worker.fetch(new Request('https://toosterx.com/event-share/ce_sample?card=07', { headers: { 'user-agent': BOT_UA } }), makeEnv(), makeCtx());
    const before = html.split('\n');
    const changed = (await res.text()).split('\n').filter((line, i) => line !== before[i]).map((line) => line.trim());
    expect(changed).toEqual([
      '<meta property="og:description" content="2027/01/09 08:00~10:00 · 示範球場">',
      '<meta property="og:image" content="https://toosterx.com/assets/og/share/07.jpg">',
      '<meta property="og:url" content="https://toosterx.com/event-share/ce_sample?v=20260707&amp;card=07">',
      '<meta name="twitter:description" content="2027/01/09 08:00~10:00 · 示範球場">',
      '<meta name="twitter:image" content="https://toosterx.com/assets/og/share/07.jpg">',
    ]);
  });

  it('預覽說明只拿掉最後的人數；沒帶 card 也一樣，標題與地點裡的類似文字不動', async () => {
    const get = async (title, description) => {
      const page = `<title>${title}</title><meta property="og:title" content="${title}"><meta property="og:description" content="${description}">`;
      vi.stubGlobal('fetch', vi.fn(async () => new Response(page, { status: 200 })));
      cacheStore.clear();
      const text = await (await worker.fetch(new Request('https://toosterx.com/event-share/ce_1?v=1'), makeEnv(), makeCtx())).text();
      expect(text).toContain(`<meta property="og:title" content="${title}">`);
      return text.match(/og:description" content="([^"]*)"/)[1];
    };
    expect(await get('友誼賽 · 5/5 人', '今天 · 球場 · 12/20 人')).toBe('今天 · 球場');
    expect(await get('a', '今天 · 3/3 人制球場 · 0/8 人')).toBe('今天 · 3/3 人制球場');
    expect(await get('a', '今天 · 球場')).toBe('今天 · 球場');
    expect(await get('a', '在 ToosterX Hub 上瀏覽並報名運動活動')).toBe('在 ToosterX Hub 上瀏覽並報名運動活動');
  });

  it('改寫後不留舊的 Content-Length；上游失敗與 HEAD 都照原樣', async () => {
    const html = readFileSync(new URL('./fixtures/event-share-og.html', import.meta.url), 'utf8');
    const length = String(new TextEncoder().encode(html).length);
    const run = async (method, status) => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(method === 'HEAD' ? null : html, { status, headers: { 'Content-Length': length } })));
      cacheStore.clear();
      return worker.fetch(new Request('https://toosterx.com/event-share/ce_sample?card=07', { method }), makeEnv(), makeCtx());
    };
    const ok = await run('GET', 200);
    expect(ok.headers.get('Content-Length')).toBeNull();
    expect(await ok.text()).not.toBe(html);
    const failed = await run('GET', 500);
    expect(failed.headers.get('Content-Length')).toBe(length);
    expect(await failed.text()).toBe(html);
    expect((await run('HEAD', 200)).headers.get('Content-Length')).toBe(length);
  });

  it('?card= 遇到上游失敗照原樣回，不快取', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('err', { status: 500 })));
    const res = await worker.fetch(new Request('https://toosterx.com/event-share/x?card=10'), makeEnv(), makeCtx());
    expect([res.status, await res.text(), cacheStore.size]).toEqual([500, 'err', 0]);
  });

  it('縮圖編號：前端名單都在 worker 名單內，worker 名單和圖檔一一對應', () => {
    const listOf = (file) => [...readFileSync(new URL(file, import.meta.url), 'utf8')
      .match(/SHARE_CARDS[^=]*= \[([^\]]*)\]/)[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
    const front = listOf('../src/features/events/data/event-share-card.ts');
    const back = listOf('../public/_worker.js');
    expect(front.length).toBeGreaterThan(1);
    expect(front.filter((n) => !back.includes(n))).toEqual([]);
    expect(readdirSync(new URL('../public/assets/og/share', import.meta.url)).sort()).toEqual(back.map((n) => `${n}.jpg`).sort());
  });

  it('/team-share/{id} 轉給 teamShareOg', async () => {
    const fetchMock = vi.fn(async () => new Response('ok', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await worker.fetch(new Request('https://toosterx.com/team-share/team_1'), makeEnv(), makeCtx());
    expect(fetchMock.mock.calls[0][0])
      .toBe('https://asia-east1-fc-football-6c8dc.cloudfunctions.net/teamShareOg/team_1');
  });

  it('上游失敗不快取', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('err', { status: 500 })));
    const res = await worker.fetch(new Request('https://toosterx.com/event-share/x'), makeEnv(), makeCtx());
    expect(res.status).toBe(500);
    expect(res.headers.get('Content-Security-Policy')).toBe("frame-ancestors 'self'");
    expect(cacheStore.size).toBe(0);
  });

  it('快取命中不打上游', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    cacheStore.set('https://toosterx.com/event-share/x?__ogbot=0', new Response('cached'));
    const res = await worker.fetch(new Request('https://toosterx.com/event-share/x'), makeEnv(), makeCtx());
    expect(await res.text()).toBe('cached');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('爬蟲與真人分開快取（上游回不同版本）', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => new Response(
      init.headers.get('user-agent') === BOT_UA ? 'bot-version' : 'human-version', { status: 200 },
    )));
    const env = makeEnv();
    const botCtx = makeCtx();
    const bot = await worker.fetch(new Request('https://toosterx.com/event-share/ce_1', { headers: { 'user-agent': BOT_UA } }), env, botCtx);
    expect(await bot.text()).toBe('bot-version');
    await Promise.all(botCtx.pending);
    const humanCtx = makeCtx();
    const human = await worker.fetch(new Request('https://toosterx.com/event-share/ce_1', { headers: { 'user-agent': HUMAN_UA } }), env, humanCtx);
    expect(await human.text()).toBe('human-version');
    await Promise.all(humanCtx.pending);
    expect([...cacheStore.keys()].sort()).toEqual([
      'https://toosterx.com/event-share/ce_1?__ogbot=0',
      'https://toosterx.com/event-share/ce_1?__ogbot=1',
    ]);
  });

  it('HEAD 原樣轉給上游且不進快取', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const ctx = makeCtx();
    await worker.fetch(new Request('https://toosterx.com/event-share/x', { method: 'HEAD' }), makeEnv(), ctx);
    expect(fetchMock.mock.calls[0][1].method).toBe('HEAD');
    expect(ctx.pending).toHaveLength(0);
    expect(cacheStore.size).toBe(0);
  });

  it('不帶 id 的 /event-share 也轉給上游', async () => {
    const fetchMock = vi.fn(async () => new Response('x', { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);
    await worker.fetch(new Request('https://toosterx.com/event-share'), makeEnv(), makeCtx());
    expect(fetchMock.mock.calls[0][0]).toBe('https://asia-east1-fc-football-6c8dc.cloudfunctions.net/eventShareOg');
  });

  it('非 GET／HEAD 回 405', async () => {
    const res = await worker.fetch(new Request('https://toosterx.com/event-share/x', { method: 'POST' }), makeEnv(), makeCtx());
    expect(res.status).toBe(405);
  });

  it('/og.png 是實體檔（與預設 OG 圖相同）', () => {
    expect(readFileSync(new URL('../public/og.png', import.meta.url)))
      .toEqual(readFileSync(new URL('../public/assets/og/default.png', import.meta.url)));
  });

  it('其他路徑交回靜態資產', async () => {
    const env = makeEnv();
    const res = await worker.fetch(new Request('https://toosterx.com/event-sharex'), env, makeCtx());
    expect(await res.text()).toBe('asset:/event-sharex');
  });

  it('_routes.json 只攔分享路徑', () => {
    expect(routes.include).toEqual(['/event-share', '/event-share/*', '/team-share', '/team-share/*']);
  });
});
