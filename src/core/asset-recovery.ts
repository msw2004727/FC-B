// 自動重載前等程式檔恢復（流程見 refresh-reload.ts 檔頭）。
// 獨立成一個預載檔（vite.config.ts manualChunks），不佔入口單檔預算；不可 import 同一個預載檔以外的模組，免得和入口檔互相依賴。

/** 每輪之間隔 1、2、3、4 秒，之後都 5 秒。 */
const RETRY_STEP_MS = 1000;
const RETRY_MAX_MS = 5000;
/** 等待中多久查一次還能不能重載。 */
const STOP_CHECK_MS = 200;
/** 讀清單加確認檔案，一輪最多這麼久。 */
const LIST_MS = 10_000;
/** 同時最多抓幾個檔，免得壞掉時一次發上百個請求。 */
const AUTO_PARALLEL = 6;
/** 只問在不在、不下載內容的，可以多一點。 */
const CHECK_PARALLEL = 10;

export interface AssetWait {
  fetchImpl: typeof fetch;
  /** 第一輪要抓的檔。 */
  first: readonly string[];
  /** 目前記到的失敗檔（等待中可能再增加）。 */
  failed: () => readonly string[];
  /** 線上版本是否比本頁新；相同、較舊或讀不到要回 false。 */
  versionChanged: () => Promise<boolean>;
  /** 不能再等、也不能重載了。 */
  stop: () => boolean;
  /** 登入進行中：檔案都在也先不重載。 */
  busy: () => boolean;
  /** 剩下的總時間。 */
  totalMs: number;
  /** 第一輪的上限（線上版本較新時就在這之後重載）。 */
  firstMs: number;
  /** 之後每一輪抓檔的上限。 */
  roundMs: number;
}

/**
 * 回傳 true＝可以重載。每輪抓還沒成功的，加上等待中新記到的失敗檔；全部抓到或確認換版後，再確認線上這一版的檔案都在（onlineReady）。
 * 等滿仍沒確認到、或 stop()＝false，不重載，沒有例外（顧問 2026-12-29）。分頁在背景時不查。
 * 單次等待的最壞情況（90 秒約 20 輪；之後真的重載或回到前景會重新算）：第一輪抓全部已記到的缺檔，之後每輪最多 AUTO_PARALLEL 個缺檔＋version.json，或首頁、主程式＋CHECK_PARALLEL 個；另外每個確認存在的檔（約 300 個）只問一次。約 700 次。都是靜態檔與 version.json。
 * 取代：原本等滿就重載、換版就立刻重載。2026-12-29 換版時檔案分批到齊約一分鐘，重載後又缺另一批，8 頁有 5 頁停在錯誤畫面。
 */
export async function waitForAssets({ fetchImpl, first, failed, versionChanged, stop, busy, totalMs, firstMs, roundMs }: AssetWait): Promise<boolean> {
  const deadline = Date.now() + totalMs;
  const good = new Set<string>();
  const tries = new Map<string, number>();
  let changed = false;
  let waits = 0;
  const rest = (): Promise<void> => pause(Math.min(RETRY_STEP_MS * (waits += 1), RETRY_MAX_MS, deadline - Date.now()), stop);
  const shown = async (): Promise<void> => { while (document.hidden && Date.now() < deadline && !stop()) await pause(RETRY_STEP_MS, stop); };
  for (let urls = first; ; ) {
    await shown();
    if (stop() || Date.now() >= deadline) return false;
    const round = urls;
    const ctrl = new AbortController();
    const queue = [...urls];
    const worker = async (): Promise<void> => {
      for (let url = queue.shift(); url; url = ctrl.signal.aborted ? undefined : queue.shift()) {
        tries.set(url, (tries.get(url) ?? 0) + 1);
        if (await assetReady(fetchImpl, url, ctrl.signal)) good.add(url);
        // 第一輪全部刷新（WebKit 會沿用失敗結果）；之後遇到缺的就停，下一輪再問。
        else if (round !== first) queue.length = 0;
      }
    };
    const version = versionChanged().then((yes) => { changed ||= yes; }, () => undefined);
    const files = Promise.all(Array.from({ length: AUTO_PARALLEL }, worker));
    // 還有沒成功的檔才需要等版本結果；第一輪一定先抓完（WebKit 要先刷新），之後一確認換版就走。
    const settled = files.then(() => (round.every((url) => good.has(url)) ? undefined : version));
    const done = round === first ? settled : Promise.race([settled, version.then(() => (changed ? undefined : settled))]);
    await pause(Math.min(round === first ? firstMs : roundMs, deadline - Date.now()), stop, done);
    ctrl.abort();
    if (stop()) return false;
    const missing = [...new Set([...first, ...failed()])].filter((url) => !good.has(url))
      // 前面幾個卡住時，後面的也要輪得到：試過次數少的先抓。
      .sort((a, b) => (tries.get(a) ?? 0) - (tries.get(b) ?? 0));
    if (changed || !missing.length) break;
    // 這輪都成功、只是又記到新的失敗檔：不用等，馬上抓。
    if (round.some((url) => !good.has(url))) await rest();
    urls = missing;
  }
  // 記到失敗、但還沒重新抓成功的（確認期間才失敗，或先確認換版就沒再抓）：重載前再抓一次，否則 WebKit 會沿用失敗結果，重載後又缺。
  // 已換版時舊檔可能永遠沒了，抓不到也算數。
  const refreshLate = async (): Promise<boolean> => {
    const late = failed().filter((url) => !good.has(url));
    if (!late.length) return true;
    // 等清單的期間也可能換版。
    if (!changed) await pause(Math.min(roundMs, deadline - Date.now()), stop, versionChanged().then((yes) => { changed ||= yes; }, () => undefined));
    const ctrl = new AbortController();
    const worker = async (): Promise<void> => {
      for (let url = late.shift(); url && !ctrl.signal.aborted; url = late.shift()) {
        if (await assetReady(fetchImpl, url, ctrl.signal)) good.add(url);
        // 沒換版還缺：先停，下一輪再問。
        else if (!changed) late.length = 0;
      }
    };
    await pause(Math.min(roundMs, deadline - Date.now()), stop, Promise.all(Array.from({ length: AUTO_PARALLEL }, worker)));
    ctrl.abort();
    return changed || failed().every((url) => good.has(url));
  };
  for (;;) {
    await shown();
    if (stop() || Date.now() >= deadline) return false;
    if (await onlineReady(fetchImpl, good, stop, deadline) && await refreshLate()) {
      // 不打斷進行中的登入；登入結束或到期就重載。
      while (busy() && Date.now() < deadline && !stop()) await pause(STOP_CHECK_MS, stop);
      return !stop() && !busy();
    }
    await rest();
  }
}

/** 線上首頁與它的主程式提到的程式檔是否都在（不另外做清單檔）。已確認過的不再問。 */
async function onlineReady(fetchImpl: typeof fetch, good: Set<string>, stop: () => boolean, deadline: number): Promise<boolean> {
  const ctrl = new AbortController();
  const { signal } = ctrl;
  let ready = false;
  const names = async (url: string, cache: RequestCache): Promise<string[]> => {
    const res = await fetchImpl(url, { cache, credentials: 'same-origin', signal });
    if (res.status !== 200) throw new Error();
    return (await res.text()).match(/[\w.-]+-[\w-]{8}\.(?:js|css)\b/g) ?? [];
  };
  const check = async (): Promise<void> => {
    const page = await names('/', 'no-store');
    const entry = page.find((name) => /^index-.*js$/.test(name));
    if (!entry) return;
    const queue = [...new Set([...page, ...await names(`/assets/${entry}`, 'default')])].filter((name) => !good.has(name));
    let all = true;
    await Promise.all(Array.from({ length: CHECK_PARALLEL }, async () => {
      for (let name = queue.shift(); name; name = queue.shift()) {
        if (await assetReady(fetchImpl, `/assets/${name}`, signal, 'HEAD')) good.add(name);
        // 有一個還沒到就先停，下一輪從它開始問，不必每輪問完上百個。
        else {
          all = false;
          queue.length = 0;
        }
      }
    }));
    // 全部問完才算；被單次上限切斷時維持 false。
    ready = all;
  };
  // 單次上限：一個請求卡住時換下一輪，已確認的不必重問。
  await pause(Math.min(LIST_MS, deadline - Date.now()), stop, check().catch(() => undefined));
  ctrl.abort();
  return ready;
}

/** 等到 done、滿 ms，或不能重載（輸入中、換頁、離線等，每 STOP_CHECK_MS 查一次）。 */
async function pause(ms: number, stop: () => boolean, done?: Promise<unknown>): Promise<void> {
  const until = Date.now() + ms;
  let finished = false;
  const mark = done?.then(() => { finished = true; });
  while (!finished && Date.now() < until && !stop()) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = new Promise<void>((resolve) => { timer = setTimeout(resolve, Math.min(STOP_CHECK_MS, until - Date.now())); });
    await (mark ? Promise.race([mark, tick]) : tick);
    clearTimeout(timer);
  }
}

/** 狀態 200、內容下載完、而且不是找不到檔時的替代網頁，才算恢復。 */
async function assetReady(fetchImpl: typeof fetch, url: string, signal: AbortSignal, method = 'GET'): Promise<boolean> {
  try {
    const res = await fetchImpl(url, { method, cache: 'no-cache', credentials: 'same-origin', signal });
    await res.arrayBuffer();
    return res.status === 200 && !/html/i.test(res.headers.get('content-type') ?? '');
  } catch {
    return false;
  }
}
