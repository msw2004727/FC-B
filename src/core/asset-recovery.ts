// 自動重載前等程式檔恢復（流程見 refresh-reload.ts 檔頭）。
// 獨立成一個預載檔（vite.config.ts manualChunks），不佔入口單檔預算；不可 import 其他模組，免得和入口檔互相依賴。

const AUTO_RETRY_MS = 1000;
/** 等待中多久查一次還能不能重載。 */
const STOP_CHECK_MS = 200;
/** 同時最多抓幾個檔，免得壞掉時一次發上百個請求。 */
const AUTO_PARALLEL = 6;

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
  /** 剩下的總時間。 */
  totalMs: number;
  /** 第一輪的上限（線上版本較新時就在這之後重載）。 */
  firstMs: number;
  /** 之後每一輪抓檔的上限。 */
  roundMs: number;
}

/** 等到全部檔案抓成功、確認換版、stop() 或滿總上限。每輪抓還沒成功的，加上等待中新記到的失敗檔。不 reject。 */
export async function waitForAssets({ fetchImpl, first, failed, versionChanged, stop, totalMs, firstMs, roundMs }: AssetWait): Promise<void> {
  const deadline = Date.now() + totalMs;
  const good = new Set<string>();
  const tries = new Map<string, number>();
  let changed = false;
  for (let urls = first; ; ) {
    const ctrl = new AbortController();
    const queue = [...urls];
    const worker = async (): Promise<void> => {
      for (let url = queue.shift(); url; url = ctrl.signal.aborted ? undefined : queue.shift()) {
        tries.set(url, (tries.get(url) ?? 0) + 1);
        if (await assetReady(fetchImpl, url, ctrl.signal)) good.add(url);
      }
    };
    const version = versionChanged().then((yes) => { changed ||= yes; }, () => undefined);
    const files = Promise.all(Array.from({ length: AUTO_PARALLEL }, worker));
    // 還有沒成功的檔才需要等版本結果；第一輪一定先抓完（WebKit 要先刷新），之後一確認換版就走。
    const round = urls;
    const settled = files.then(() => (round.every((url) => good.has(url)) ? undefined : version));
    const done = round === first ? settled : Promise.race([settled, version.then(() => (changed ? undefined : settled))]);
    await pause(Math.min(round === first ? firstMs : roundMs, deadline - Date.now()), stop, done);
    ctrl.abort();
    if (changed || stop()) return;
    const rest = [...new Set([...first, ...failed()])].filter((url) => !good.has(url))
      // 前面幾個卡住時，後面的也要輪得到：試過次數少的先抓。
      .sort((a, b) => (tries.get(a) ?? 0) - (tries.get(b) ?? 0));
    if (!rest.length) return;
    // 這輪都成功、只是又記到新的失敗檔：不用等，馬上抓。
    if (round.some((url) => !good.has(url))) await pause(Math.min(AUTO_RETRY_MS, deadline - Date.now()), stop);
    if (stop() || Date.now() >= deadline) return;
    urls = rest;
  }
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
async function assetReady(fetchImpl: typeof fetch, url: string, signal: AbortSignal): Promise<boolean> {
  try {
    const res = await fetchImpl(url, { cache: 'no-cache', credentials: 'same-origin', signal });
    await res.arrayBuffer();
    return res.status === 200 && !/html/i.test(res.headers.get('content-type') ?? '');
  } catch {
    return false;
  }
}
