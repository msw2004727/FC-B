// 自動重載前等程式檔恢復（流程見 refresh-reload.ts 檔頭）。
// 獨立成一個預載檔（vite.config.ts manualChunks），不佔入口單檔預算；不可 import 同一個預載檔以外的模組，免得和入口檔互相依賴。

/** 每輪之間隔 1、2、3、4 秒，之後都 5 秒。 */
const RETRY_STEP_MS = 1000;
const RETRY_MAX_MS = 5000;
/** 等待中多久查一次還能不能重載。 */
const STOP_CHECK_MS = 200;
/** 還缺檔最多等這麼久；檔都在、只是還沒查完，可以繼續到 totalMs。 */
const MISSING_MS = 90_000;
/** 滿 MISSING_MS 之後，這麼久沒有新確認到任何檔就停。 */
const STALL_MS = 20_000;
/** 讀清單加確認檔案，一輪最多這麼久；抓檔那一輪被切斷過也放寬到這麼久。 */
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
  /** 這次等待開始的時間，以下各上限都從這裡算。 */
  startedAt: number;
  /** 總上限。 */
  totalMs: number;
  /** 第一輪的上限（線上版本較新時就在這之後重載）。 */
  firstMs: number;
  /** 之後每一輪抓檔的上限。 */
  roundMs: number;
}

/** 一輪的結果。晚到的回應只寫回自己那一輪。 */
interface Round {
  /** 真的缺：伺服器有回應，但不是檔案。 */
  gone: boolean;
  /** 連線錯誤：不算缺，也不算進展。 */
  error: boolean;
  /** 還沒答完就被我們的時限切斷。 */
  cut: boolean;
  /** 開始時已確認幾個檔。 */
  from: number;
}

/**
 * 回傳 true＝可以重載。每輪抓還沒成功的，加上等待中新記到的失敗檔；全部抓到或確認換版後，再確認線上這一版的檔案都在（onlineReady）。
 * 停在哪裡（顧問 2026-12-29，沒有例外，停了就不重載）：stop()；還有檔缺，滿 90 秒；滿 90 秒後連續 20 秒沒有新確認；總共 180 秒。分頁在背景時不查，也不算停滯。
 * 取代：不分「缺檔」和「網路慢、還沒查完」一律 90 秒停。每個要求慢 0.6 秒時檔案都在也查不完約 305 個檔。
 * 單次等待的最壞情況（之後真的重載、回到前景或恢復連線會重新算）：第一輪抓全部已記到的缺檔（約 85）；之後每輪最多 12 個沒結果的（首頁、主程式＋CHECK_PARALLEL 個，或 AUTO_PARALLEL 個缺檔＋version.json）；另外每個確認存在的檔（約 390 個）只算一次。90 秒 20 輪約 700 次，180 秒 38 輪約 920 次。都是靜態檔與 version.json。
 * 取代：原本等滿就重載、換版就立刻重載。2026-12-29 換版時檔案分批到齊約一分鐘，重載後又缺另一批，8 頁有 5 頁停在錯誤畫面。
 */
export async function waitForAssets({ fetchImpl, first, failed, versionChanged, stop, busy, startedAt, totalMs, firstMs, roundMs }: AssetWait): Promise<boolean> {
  const good = new Set<string>();
  const tries = new Map<string, number>();
  let changed = false;
  let waits = 0;
  /** 抓檔那一輪被切斷過、又沒有缺檔：下一輪放寬，大檔才抓得完。 */
  let slow = false;
  /** 檔案都確認完、只在等登入。 */
  let ready = false;
  /** 最後一次新確認到檔案，或分頁最後一次在背景。 */
  let activeAt = startedAt;
  const newRound = (): Round => ({ gone: false, error: false, cut: false, from: good.size });
  let round = newRound();

  const halted = (): boolean => {
    const now = Date.now();
    if (document.hidden) activeAt = now;
    return stop() || now - startedAt >= totalMs
      || (!ready && now - startedAt >= MISSING_MS && (round.gone || now - activeAt >= STALL_MS));
  };

  /** 等到 done、滿 ms，或該停了（每 STOP_CHECK_MS 查一次，兩個上限到點也查）。 */
  const pause = async (ms: number, done?: Promise<unknown>): Promise<void> => {
    const until = Date.now() + ms;
    let finished = false;
    const mark = done?.then(() => { finished = true; });
    while (!finished && Date.now() < until && !halted()) {
      const now = Date.now();
      const passed = now - startedAt;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const tick = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, Math.min(STOP_CHECK_MS, until - now, (passed < MISSING_MS ? MISSING_MS : totalMs) - passed));
      });
      await (mark ? Promise.race([mark, tick]) : tick);
      clearTimeout(timer);
    }
  };
  /** 只有「被時限切斷、檔都在、這輪也有新確認」不休息，接著查；其他都要休息，免得快速失敗時狂發。 */
  const rest = async (): Promise<void> => {
    if (round.cut && !round.gone && !round.error && good.size > round.from) return;
    await pause(Math.min(RETRY_STEP_MS * (waits += 1), RETRY_MAX_MS));
  };
  const shown = async (): Promise<void> => { while (document.hidden && !halted()) await pause(RETRY_STEP_MS); };

  /** 做一件有時限的事；到時限還沒做完就中止，記成被切斷。until 可以讓它提早結束。 */
  const within = async (ms: number, work: (signal: AbortSignal) => Promise<unknown>, until = (all: Promise<void>): Promise<unknown> => all): Promise<void> => {
    const mine = round;
    const ctrl = new AbortController();
    let ended = false;
    const all = work(ctrl.signal).then(() => { ended = true; }, () => {
      ended = true;
      if (!ctrl.signal.aborted) mine.error = true;
    });
    await pause(ms, until(all));
    ctrl.abort();
    if (!ended) mine.cut = true;
  };

  /** 狀態 200、內容下載完、而且不是找不到檔時的替代網頁，才算恢復。optional：缺了也不算缺（已換版的舊檔）。 */
  const ask = async (key: string, url: string, signal: AbortSignal, method = 'GET', optional = false): Promise<boolean> => {
    const mine = round;
    try {
      const res = await fetchImpl(url, { method, cache: 'no-cache', credentials: 'same-origin', signal });
      if (res.status !== 200 || /html/i.test(res.headers.get('content-type') ?? '')) {
        if (!optional) mine.gone = true;
        return false;
      }
      await res.arrayBuffer();
      if (!good.has(key)) activeAt = Date.now();
      good.add(key);
      return true;
    } catch {
      if (!signal.aborted) mine.error = true;
      return false;
    }
  };

  /** 抓一批檔。all＝遇到缺的也繼續抓完；否則先停，下一輪再問。 */
  const grab = async (queue: string[], signal: AbortSignal, all: boolean, optional = false): Promise<void> => {
    await Promise.all(Array.from({ length: AUTO_PARALLEL }, async () => {
      for (let url = queue.shift(); url && !signal.aborted; url = queue.shift()) {
        tries.set(url, (tries.get(url) ?? 0) + 1);
        if (!await ask(url, url, signal, 'GET', optional) && !all) queue.length = 0;
      }
    }));
  };
  // 已換版就不必為舊檔多等。
  const grabMs = (): number => (slow && !changed ? LIST_MS : roundMs);
  const readVersion = (): Promise<void> => versionChanged().then((yes) => { changed ||= yes; }, () => undefined);

  /** 線上首頁與它的主程式提到的程式檔是否都在（不另外做清單檔）。已確認過的不再問。 */
  const onlineReady = async (): Promise<boolean> => {
    const mine = round;
    let all = false;
    // 單次上限：一個請求卡住時換下一輪，已確認的不必重問。
    await within(LIST_MS, async (signal) => {
      const names = async (url: string, cache: RequestCache): Promise<string[]> => {
        const res = await fetchImpl(url, { cache, credentials: 'same-origin', signal });
        if (res.status !== 200) {
          mine.gone = true;
          throw new Error();
        }
        return (await res.text()).match(/[\w.-]+-[\w-]{8}\.(?:js|css)\b/g) ?? [];
      };
      const page = await names('/', 'no-store');
      const entry = page.find((name) => /^index-.*js$/.test(name));
      if (!entry) {
        mine.gone = true;
        return;
      }
      const queue = [...new Set([...page, ...await names(`/assets/${entry}`, 'default')])].filter((name) => !good.has(name));
      let missed = false;
      await Promise.all(Array.from({ length: CHECK_PARALLEL }, async () => {
        for (let name = queue.shift(); name; name = queue.shift()) {
          // 有一個還沒到就先停，下一輪從它開始問，不必每輪問完上百個。
          if (!await ask(name, `/assets/${name}`, signal, 'HEAD')) {
            missed = true;
            queue.length = 0;
          }
        }
      }));
      // 全部問完才算；被單次上限切斷時維持 false。
      all = !missed;
    });
    return all;
  };

  // 記到失敗、但還沒重新抓成功的（確認期間才失敗，或先確認換版就沒再抓）：重載前再抓一次，否則 WebKit 會沿用失敗結果，重載後又缺。
  // 已換版時舊檔可能永遠沒了，抓不到也算數。
  const refreshLate = async (): Promise<boolean> => {
    const late = failed().filter((url) => !good.has(url));
    if (!late.length) return true;
    // 等清單的期間也可能換版。
    if (!changed) await pause(roundMs, readVersion());
    await within(grabMs(), (signal) => grab(late, signal, changed, changed));
    slow = round.cut && !round.gone;
    return changed || failed().every((url) => good.has(url));
  };

  // 手機在背景會暫停計時器：回來時先重設停滯的起點，再輪到計時器。
  const onVisibility = (): void => { activeAt = Date.now(); };
  document.addEventListener('visibilitychange', onVisibility);
  try {
    for (let urls = first; ; ) {
      await shown();
      if (halted()) return false;
      round = newRound();
      const asked = urls;
      const version = readVersion();
      await within(asked === first ? firstMs : grabMs(), (signal) => grab([...asked], signal, asked === first), (files) => {
        // 還有沒成功的檔才需要等版本結果；第一輪一定先抓完（WebKit 要先刷新），之後一確認換版就走。
        const settled = files.then(() => (asked.every((url) => good.has(url)) ? undefined : version));
        return asked === first ? settled : Promise.race([settled, version.then(() => (changed ? undefined : settled))]);
      });
      slow = round.cut && !round.gone;
      if (halted()) return false;
      const missing = [...new Set([...first, ...failed()])].filter((url) => !good.has(url))
        // 前面幾個卡住時，後面的也要輪得到：試過次數少的先抓。
        .sort((a, b) => (tries.get(a) ?? 0) - (tries.get(b) ?? 0));
      if (changed || !missing.length) break;
      // 這輪都成功、只是又記到新的失敗檔：不用等，馬上抓。
      if (asked.some((url) => !good.has(url))) await rest();
      urls = missing;
    }
    // 舊檔缺不缺從這裡起不算數。
    round = newRound();
    for (;;) {
      await shown();
      if (halted()) return false;
      round = newRound();
      if (await onlineReady() && await refreshLate()) {
        // 不打斷進行中的登入；登入結束就重載，滿總上限就停。
        ready = true;
        while (busy() && !halted()) await pause(STOP_CHECK_MS);
        return !halted() && !busy();
      }
      await rest();
    }
  } finally {
    document.removeEventListener('visibilitychange', onVisibility);
  }
}
