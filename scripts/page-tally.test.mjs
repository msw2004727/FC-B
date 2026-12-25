// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PUBLIC_DIR = join(ROOT, 'public');
const PAGE_TALLY_SOURCE = readFileSync(join(PUBLIC_DIR, 'page-tally.js'), 'utf8');
const PAGE_TALLY_SCRIPT = new vm.Script(PAGE_TALLY_SOURCE, { filename: 'page-tally.js' });
const TALLY_RT_SOURCE = readFileSync(join(ROOT, 'src/core/tally-rt.ts'), 'utf8');

async function loadHtmlHelpers() {
  vi.resetModules();
  return await import('./page-tally-html.ts');
}

function createStorage(initial = {}, options = {}) {
  const data = new Map(Object.entries(initial));
  const ops = [];
  return {
    getItem(key) {
      ops.push({ op: 'get', key });
      if (options.throwOn && options.throwOn === key) throw new Error('storage');
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      ops.push({ op: 'set', key, value: String(value) });
      data.set(key, String(value));
    },
    removeItem(key) {
      ops.push({ op: 'remove', key });
      data.delete(key);
    },
    clear() {
      ops.push({ op: 'clear' });
      data.clear();
    },
    _ops: ops,
    _data: data,
  };
}

async function settle() {
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
}

async function runTally(overrides = {}) {
  const o = {
    hostname: 'toosterx.com',
    pathname: '/blog',
    usage: 'on',
    config: undefined,
    configOk: true,
    configThrows: false,
    configRejects: false,
    reviewer: null,
    reviewerThrows: false,
    webdriver: false,
    userAgent: 'Mozilla/5.0',
    androidApp: false,
    standalone: false,
    maxTouchPoints: 0,
    matchMediaMatches: false,
    sendBeacon: true,
    ...overrides,
  };

  const localStorage = createStorage(
    o.reviewer !== null ? { 'toosterx:auth:reviewer': o.reviewer } : {},
    { throwOn: o.reviewerThrows ? 'toosterx:auth:reviewer' : null },
  );
  const sessionStorage = createStorage(o.androidApp ? { 'fcb:android-app': '1' } : {});

  const record = {
    beacons: [],
    fetches: [],
    localStorage,
    sessionStorage,
  };

  const fetchFn = (url, init) => {
    const call = { url: String(url), init };
    record.fetches.push(call);

    if (url === '/runtime-config.json') {
      if (o.configThrows) throw new Error('config fetch throw');
      if (o.configRejects) return Promise.reject(new Error('config fetch reject'));
      const value = o.config !== undefined ? o.config : { usage: o.usage };
      return Promise.resolve({
        ok: o.configOk,
        json: () => Promise.resolve(value),
      });
    }

    return Promise.resolve({ ok: true });
  };

  const navigator = {
    userAgent: o.userAgent,
    webdriver: o.webdriver,
    maxTouchPoints: o.maxTouchPoints,
    standalone: o.standalone,
  };

  if (o.sendBeacon === 'missing') {
    // 不提供 sendBeacon
  } else if (o.sendBeacon === false) {
    navigator.sendBeacon = (url, body) => {
      record.beacons.push({ url: String(url), body: String(body) });
      return false;
    };
  } else {
    navigator.sendBeacon = (url, body) => {
      record.beacons.push({ url: String(url), body: String(body) });
      return true;
    };
  }

  const sandbox = {
    location: { hostname: o.hostname, pathname: o.pathname },
    navigator,
    localStorage,
    sessionStorage,
    matchMedia: () => ({ matches: o.matchMediaMatches }),
    fetch: fetchFn,
    console,
  };

  const context = vm.createContext(sandbox);
  PAGE_TALLY_SCRIPT.runInContext(context);
  await settle();
  return record;
}

function sendFetches(record) {
  return record.fetches.filter((call) => call.url !== '/runtime-config.json');
}

function expectNoSend(record) {
  expect(record.beacons).toHaveLength(0);
  expect(sendFetches(record)).toHaveLength(0);
}

/** 檔案路徑開頭 → 分類。寫死對照，不沿用腳本自己的判斷。 */
const EXPECTED = [
  ['blog/', 'sp_blog'],
  ['seo/', 'sp_seo'],
  ['manual', 'sp_manual'],
  ['inventory/', 'sp_inventory'],
  ['roles/', 'sp_roles'],
  ['terms', 'sp_policy'],
  ['privacy', 'sp_policy'],
  ['account-deletion.html', 'sp_account_delete'],
];

function pathsForPage(rel) {
  const base = '/' + rel.replace(/\\/g, '/');
  const set = new Set([base]);
  if (base.endsWith('.html')) set.add(base.slice(0, -'.html'.length));
  if (base.endsWith('/index.html')) {
    const dir = base.slice(0, -'index.html'.length);
    set.add(dir || '/');
  }
  return Array.from(set);
}

const catalog = JSON.parse(readFileSync(join(ROOT, 'src/core/usage-catalog.json'), 'utf8'));
const usageEvents = catalog.events;

function hasUsageEvent(key) {
  if (Array.isArray(usageEvents)) {
    return usageEvents.some((item) => item === key || (item && typeof item === 'object' && item.key === key));
  }
  if (usageEvents && typeof usageEvents === 'object') {
    return Object.prototype.hasOwnProperty.call(usageEvents, key);
  }
  return false;
}

describe('page-tally-html', () => {
  it('public 有 45 個內容頁，排除 assets/404.html，且原始檔不含 page-tally', async () => {
    const { listContentPages, injectPageTally, PAGE_TALLY_TAG } = await loadHtmlHelpers();
    const pages = listContentPages(PUBLIC_DIR);

    expect(pages).toHaveLength(45);
    expect(pages).not.toContain('assets/404.html');
    expect(pages).toEqual([...pages].sort());
    expect(pages.every((rel) => !rel.includes('\\'))).toBe(true);

    for (const rel of pages) {
      const raw = readFileSync(join(PUBLIC_DIR, rel), 'utf8');
      expect(raw.includes('page-tally')).toBe(false);

      const injected = injectPageTally(raw, rel);
      const occurrences = injected.split('page-tally.js').length - 1;
      expect(occurrences).toBe(1);
      expect(injected.length).toBe(raw.length + PAGE_TALLY_TAG.length);
      expect(injected.replace(PAGE_TALLY_TAG, '')).toBe(raw);
    }
  });

  it('缺少 </body>、兩個 </body>、重複注入都會丟錯且訊息帶檔名', async () => {
    const { injectPageTally } = await loadHtmlHelpers();

    expect(() => injectPageTally('<html><main></main></html>', '缺少.html')).toThrow(/缺少\.html/);
    expect(() => injectPageTally('<body></body><body></body>', '兩個.html')).toThrow(/兩個\.html/);

    const once = injectPageTally('<html><body></body></html>', '重複.html');
    expect(() => injectPageTally(once, '重複.html')).toThrow(/重複\.html/);
  });

  it('開關三值 × 三主機九格', async () => {
    const hosts = ['toosterx.com', 'next.toosterx.com', 'www.toosterx.com'];
    const usages = ['off', 'staging', 'on'];

    for (const hostname of hosts) {
      for (const usage of usages) {
        const record = await runTally({ hostname, usage });
        const shouldSend =
          hostname !== 'www.toosterx.com' && (usage === 'on' || (usage === 'staging' && hostname === 'next.toosterx.com'));

        if (shouldSend) {
          expect(record.beacons).toHaveLength(1);
          expect(sendFetches(record)).toHaveLength(0);
        } else {
          expectNoSend(record);
        }
      }
    }
  });

  it('缺 usage、非 200、fetch 丟錯都不送', async () => {
    expectNoSend(await runTally({ config: {} }));
    expectNoSend(await runTally({ configOk: false }));
    expectNoSend(await runTally({ configThrows: true }));
    expectNoSend(await runTally({ configRejects: true }));
  });

  it('審查標記、webdriver、Lighthouse UA 都不送', async () => {
    expectNoSend(await runTally({ reviewer: 'someone' }));
    expectNoSend(await runTally({ reviewerThrows: true }));
    expectNoSend(await runTally({ webdriver: true }));
    expectNoSend(await runTally({ userAgent: 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Mobile/15E148 ToosterXiOS/1.0' }));
    expectNoSend(await runTally({ userAgent: 'Mozilla/5.0 Chrome/120 Lighthouse/12.0' }));
  });

  it('sendBeacon 回 false 或不存在時改用 fetch keepalive', async () => {
    const falseRecord = await runTally({ sendBeacon: false });
    expect(falseRecord.beacons).toHaveLength(1);
    const falseSend = sendFetches(falseRecord);
    expect(falseSend).toHaveLength(1);
    expect(falseSend[0].init).toMatchObject({
      method: 'POST',
      mode: 'no-cors',
      keepalive: true,
    });
    expect(falseSend[0].init.body).toBe(falseRecord.beacons[0].body);

    const missingRecord = await runTally({ sendBeacon: 'missing' });
    expect(missingRecord.beacons).toHaveLength(0);
    const missingSend = sendFetches(missingRecord);
    expect(missingSend).toHaveLength(1);
    expect(missingSend[0].init).toMatchObject({
      method: 'POST',
      mode: 'no-cors',
      keepalive: true,
    });
  });

  it('送出內容只有 v/p/w/n，且沒有讀寫 fcb:usage', async () => {
    const record = await runTally({ pathname: '/blog', usage: 'on' });
    expect(record.beacons).toHaveLength(1);

    const body = JSON.parse(record.beacons[0].body);
    expect(Object.keys(body).sort()).toEqual(['n', 'p', 'v', 'w']);
    expect(body.v).toBe(1);
    expect(body.w).toBe('unknown');
    expect(body.p).toBe('web');
    expect(body.n).toEqual({ sp_blog: 1 });

    const usageOps = record.localStorage._ops.filter((op) => op.key === 'fcb:usage');
    expect(usageOps).toHaveLength(0);
  });

  it('端點字串與 src/core/tally-rt.ts 相同', async () => {
    const match = TALLY_RT_SOURCE.match(/const ENDPOINT = '([^']+)'/);
    expect(match).not.toBeNull();
    const endpoint = match[1];

    const normal = await runTally({ hostname: 'toosterx.com', usage: 'on' });
    expect(normal.beacons[0].url).toBe(endpoint);

    const staging = await runTally({ hostname: 'next.toosterx.com', usage: 'on' });
    expect(staging.beacons[0].url).toBe(endpoint + 'Stg');
  });

  it('45 個頁面的 .html、去掉 .html、index.html 轉目錄路徑都分類正確且在目錄內', async () => {
    const { listContentPages } = await loadHtmlHelpers();
    const pages = listContentPages(PUBLIC_DIR);
    expect(pages).toHaveLength(45);

    for (const rel of pages) {
      for (const pathname of pathsForPage(rel)) {
        const record = await runTally({ pathname, usage: 'on' });
        expect(record.beacons).toHaveLength(1);

        const body = JSON.parse(record.beacons[0].body);
        const keys = Object.keys(body.n);
        expect(keys).toHaveLength(1);
        const key = keys[0];

        expect(key, pathname).toBe(EXPECTED.find(([head]) => rel.startsWith(head))?.[1] ?? 'sp_other');
        expect(hasUsageEvent(key)).toBe(true);
      }
    }
  });
});
