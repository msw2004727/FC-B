/**
 * 斷網畫面（Android 上架，§3.1810）的本機真瀏覽器驗證：真的 Chromium、真的 sw.js、本機伺服器放建置產物。
 *
 *   node scripts/sw-offline-e2e.mjs --dist <dist> [--out report.json]
 *
 * 檢查（任一項不符就以非 0 結束）：
 * 1. 斷網導覽 → offline.html：SW 裝好、開過頁面（fcb-pages 有上次的 HTML）後伺服器斷線，再開同一頁看到離線頁
 *    （不是上次的舊頁），文字是「沒有網路」狀態；恢復連線（online 事件）自動重新載入回到 App。
 * 2. 語系：偏好存 en 時離線頁顯示英文；存 zh-CN 時顯示繁中（M-012）。
 * 3. 導覽 5xx → offline.html，文字是「伺服器忙碌」狀態；按「重試」伺服器恢復後回到 App。
 * 4. 慢網（伺服器 4.5 秒才回）→ 3 秒逾時用 fcb-pages 上次的頁面（App 殼），不是離線頁。
 * 5～7（§3.1877 恢復探測）：online 事件先到、網路後到 → 不卡忙碌、網路通後自動回 App；5xx 後恢復 → 先忙碌、
 *    之後自動回 App；背景分頁不探測、回前景立刻探測。有時序成分，放行要連跑 10 次以上全過。
 *
 * 不打正式環境：本機以外的請求一律中止（Firestore、LIFF、圖片 CDN 都拿不到，頁面資料會是空的，只看 SW 導覽行為）。
 * 「離線」用伺服器直接斷線模擬（Chromium 的 setOffline 管不到 SW 自己發的請求），另外 setOffline 讓 navigator.onLine 變 false。
 */
import { createServer } from 'node:http';
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, cur, i, all) => (cur.startsWith('--') ? [...acc, [cur.slice(2), all[i + 1]]] : acc), []),
);
if (!args.dist) {
  console.error('用法：node scripts/sw-offline-e2e.mjs --dist <dist> [--out report.json]');
  process.exit(2);
}
const rootDir = path.resolve(args.dist);
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};
const offlineDict = JSON.parse(/var M=(\{.*?\});/.exec(await readFile(path.join(rootDir, 'offline.html'), 'utf8'))[1]);

/** normal／down（斷線）／500（頁面導覽回 500）／slow（頁面導覽 4.5 秒才回） */
let mode = 'normal';
/** /version.json 被請求的次數（離線頁恢復探測）。 */
let probes = 0;

async function fileAt(rel) {
  const full = path.join(rootDir, rel);
  if (!full.startsWith(rootDir)) return null;
  try {
    if (!(await stat(full)).isFile()) return null;
    return await readFile(full);
  } catch {
    return null;
  }
}

const server = createServer(async (req, res) => {
  if (mode === 'down') {
    req.socket.destroy();
    return;
  }
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const send = (status, body, type, cache) => {
    res.writeHead(status, { 'content-type': type, 'cache-control': cache, 'content-length': body.length });
    res.end(body);
  };
  // 離線頁的恢復探測（§3.1877）：記次數；伺服器忙碌時探測檔也回 5xx。
  if (pathname === '/version.json') {
    probes += 1;
    if (mode === '500') return send(503, Buffer.from('{}'), TYPES['.json'], 'no-store');
  }
  const body = await fileAt((pathname.endsWith('/') ? `${pathname}index.html` : pathname).slice(1));
  if (body) {
    const cache = pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
    return send(200, body, TYPES[path.extname(pathname) || '.html'] || 'application/octet-stream', cache);
  }
  if (pathname.startsWith('/assets/')) return send(404, Buffer.from('Not Found\n'), 'text/plain; charset=utf-8', 'no-store');
  // 其他路徑是 App 頁面導覽（SPA 回 index.html）。
  if (mode === '500') return send(500, Buffer.from('<!doctype html><title>500</title><h1>upstream error</h1>'), TYPES['.html'], 'no-store');
  if (mode === 'slow') await new Promise((resolve) => setTimeout(resolve, 4_500));
  return send(200, (await fileAt('index.html')) ?? Buffer.from(''), TYPES['.html'], 'no-cache');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://localhost:${server.address().port}`;

const failures = [];
const report = {};
const check = (ok, what) => {
  if (!ok) failures.push(what);
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${what}`);
};

const browser = await chromium.launch({ args: ['--noerrdialogs'] });
const context = await browser.newContext({ serviceWorkers: 'allow' });
await context.route('**/*', (route) => {
  const u = new URL(route.request().url());
  return u.hostname === 'localhost' ? route.continue() : route.abort();
});
const page = await context.newPage();

/** 目前畫面：offline（離線頁哪個狀態）或 app（index.html 殼）。 */
const screen = () =>
  page.evaluate(() => {
    const retry = document.getElementById('retry');
    if (retry && !document.querySelector('meta[name="app-build"]')) {
      return { kind: 'offline', state: document.getElementById('icon')?.getAttribute('data-k'), msg: document.getElementById('msg')?.textContent, retry: retry.textContent, lang: document.documentElement.lang };
    }
    return { kind: document.querySelector('meta[name="app-build"]') ? 'app' : 'other' };
  });
/** 回到 App 後等開機請求告一段落再做下一步：App 開機中會改網址（history），此時開始的導覽可能被取消（net::ERR_ABORTED）。 */
const settle = async () => {
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
  await page.waitForTimeout(300);
};
/** 清掉離線頁「剛自動重新載入」的記號（15 秒內再回到離線頁會從 8 秒間隔起算），讓各案從頭計時。 */
const clearReloadMark = () => page.evaluate(() => sessionStorage.removeItem('toosterx:offline-reload'));
/** 模擬分頁進背景／回前景：無頭 Chromium 無法真的切背景，蓋掉 document.hidden 並送 visibilitychange。 */
const setHidden = (hidden) =>
  page.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);

try {
  await page.goto(`${origin}/`);
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated', null, { timeout: 60_000 });
  // 經 SW 開一次頁面，fcb-pages 存下上次的 HTML（之後確認斷網時「不用」它）。
  await page.goto(`${origin}/activities`);
  await page.waitForTimeout(800);
  const pages = await page.evaluate(async () => (await (await caches.open('fcb-pages')).keys()).map((r) => new URL(r.url).pathname));
  report.fcbPages = pages;
  check(pages.includes('/activities'), `前置：fcb-pages 有 /activities（${pages.join(', ')}）`);

  // 1. 斷網導覽
  mode = 'down';
  await context.setOffline(true);
  await page.goto(`${origin}/activities`);
  let s = await screen();
  report.offline = s;
  check(s.kind === 'offline' && s.state === 'offline' && s.msg === offlineDict['zh-TW'].offline, `1 斷網開頁 → 離線頁「沒有網路」狀態（${JSON.stringify(s)}）`);
  mode = 'normal';
  const reloaded = page.waitForEvent('load', { timeout: 10_000 }).then(() => true, () => false);
  await context.setOffline(false);
  check(await reloaded, '1 恢復連線（online 事件）自動重新載入');
  s = await screen();
  check(s.kind === 'app', `1 重新載入後回到 App（${s.kind}）`);
  await settle();

  // 2. 語系
  for (const [pref, want] of [['en', 'en'], ['zh-CN', 'zh-TW'], ['th', 'th']]) {
    await page.evaluate((v) => localStorage.setItem('toosterx:locale', v), pref);
    mode = 'down';
    await context.setOffline(true);
    await page.goto(`${origin}/`);
    s = await screen();
    check(s.kind === 'offline' && s.lang === want && s.msg === offlineDict[want].offline && s.retry === offlineDict[want].retry, `2 偏好 ${pref} → 離線頁 ${want}（${s.msg}／${s.retry}）`);
    mode = 'normal';
    // 恢復後離線頁先探測才重新載入（§3.1877），等那次 load，不讓下一輪的 evaluate 撞上換頁。
    const back = page.waitForEvent('load', { timeout: 15_000 }).then(() => true, () => false);
    await context.setOffline(false);
    check(await back, `2 偏好 ${pref} 恢復連線後自動重新載入`);
    await settle();
  }
  await page.evaluate(() => localStorage.removeItem('toosterx:locale'));

  // 3. 導覽 5xx
  mode = '500';
  await page.goto(`${origin}/activities`);
  s = await screen();
  report.server = s;
  check(s.kind === 'offline' && s.state === 'server' && s.msg === offlineDict['zh-TW'].server, `3 導覽 500 → 離線頁「伺服器忙碌」狀態（${JSON.stringify(s)}）`);
  mode = 'normal';
  await Promise.all([page.waitForEvent('load'), page.click('#retry')]);
  s = await screen();
  check(s.kind === 'app', `3 伺服器恢復後按「重試」回到 App（${s.kind}）`);

  // 4. 慢網：3 秒逾時用快取的殼
  await page.waitForTimeout(500);
  mode = 'slow';
  const t = Date.now();
  await page.goto(`${origin}/activities`, { waitUntil: 'commit' });
  const ms = Date.now() - t;
  await page.waitForLoadState('domcontentloaded');
  s = await screen();
  report.slow = { ms, ...s };
  check(s.kind === 'app' && ms >= 2_800 && ms < 4_300, `4 慢網 → 約 3 秒用 fcb-pages 的頁面（${ms}ms、${s.kind}）`);
  mode = 'normal';
  await settle();

  // 5. online 事件先到、網路 2 秒後才通（Android 關飛航）：不卡在「伺服器忙碌」，網路通後自動回到 App
  await clearReloadMark();
  mode = 'down';
  await context.setOffline(true);
  await page.goto(`${origin}/activities`);
  s = await screen();
  check(s.kind === 'offline' && s.state === 'offline', `5 斷網開頁 → 離線頁「沒有網路」（${s.state}）`);
  let loaded = page.waitForEvent('load', { timeout: 15_000 }).then(() => true, () => false);
  await context.setOffline(false);
  await page.waitForTimeout(1_500);
  s = await screen();
  check(s.kind === 'offline' && s.state === 'offline', `5 online 後網路未通 → 仍是「沒有網路」不是忙碌（${JSON.stringify(s)}）`);
  mode = 'normal';
  check(await loaded, '5 網路通後自動重新載入');
  await page.waitForLoadState('load');
  s = await screen();
  check(s.kind === 'app', `5 回到 App（${s.kind}）`);

  // 6. 伺服器 5xx 後恢復：先顯示忙碌、持續探測，恢復後不必按鈕自動回到 App
  await settle();
  await clearReloadMark();
  mode = '500';
  probes = 0;
  await page.goto(`${origin}/activities`);
  await page.waitForTimeout(2_500);
  s = await screen();
  check(s.kind === 'offline' && s.state === 'server' && probes >= 2, `6 5xx → 「伺服器忙碌」並持續探測（${s.state}、探測 ${probes} 次）`);
  loaded = page.waitForEvent('load', { timeout: 15_000 }).then(() => true, () => false);
  mode = 'normal';
  check(await loaded, '6 伺服器恢復後自動重新載入');
  await page.waitForLoadState('load');
  s = await screen();
  check(s.kind === 'app', `6 回到 App（${s.kind}）`);

  // 7. 背景分頁不探測：hidden 時 online 事件與退避都暫停，回到前景立刻探測
  await settle();
  await clearReloadMark();
  mode = 'down';
  await context.setOffline(true);
  await page.goto(`${origin}/activities`);
  await setHidden(true);
  mode = 'normal';
  probes = 0;
  await context.setOffline(false);
  await page.waitForTimeout(10_000);
  s = await screen();
  check(s.kind === 'offline' && probes === 0, `7 背景分頁 10 秒內不探測（探測 ${probes} 次、${s.kind}）`);
  loaded = page.waitForEvent('load', { timeout: 5_000 }).then(() => true, () => false);
  await setHidden(false);
  check(await loaded, '7 回到前景立刻探測並重新載入');
  await page.waitForLoadState('load');
  s = await screen();
  check(s.kind === 'app', `7 回到 App（${s.kind}）`);
} finally {
  await browser.close();
  server.close();
}

if (args.out) await writeFile(args.out, JSON.stringify({ failures, ...report }, null, 2));
console.log(failures.length ? `\n${failures.length} 項不符` : '\n全部符合');
process.exit(failures.length ? 1 : 0);
