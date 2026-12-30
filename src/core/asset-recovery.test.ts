import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetFailedPreloadsForTest, installFailedPreloadRecorder } from './failed-preloads';
import { _resetLeavingForTest, holdForSignIn } from './leaving';
import { _resetRefreshReloadForTest, refreshThenReload } from './refresh-reload';

// 自動那一輪的等待上限（顧問 2026-12-29）：還缺檔滿 90 秒停；檔都在、還沒查完就繼續；
// 滿 90 秒後 20 秒沒有新確認就停；總共最多 180 秒。網路用可控制快慢的假伺服器，中止請求時會真的中斷。
vi.mock('./route-loading', () => ({ beginRouteLoading: () => 1, endRouteLoading: () => undefined }));

/** 一個請求的結果：等幾毫秒後給狀態碼；0＝連線錯誤；null＝永遠不回。late＝中止後仍照樣回（晚到）。 */
type Answer = readonly [ms: number, status: number, late?: true] | null;
const HOUR = 3_600_000;

let started = 0;
/** 從等待開始算的毫秒。 */
const at = (): number => Date.now() - started;
/** 每個請求：時間、方法、檔名。 */
let log: Array<[at: number, method: string, name: string]> = [];
/** 最後一次真的確認到檔案的時間。 */
let confirmed = 0;
let ended: Array<['reload' | 'blocked', number]> = [];
const count = (match: (row: [number, string, string]) => boolean): number => log.filter(match).length;
/** 每次讀線上首頁的時間＝逐檔確認每一輪的開始。 */
const rounds = (): number[] => log.filter((row) => row[2] === '/').map((row) => row[0]);

const name = (i: number): string => `file${i}-${String(i).padStart(8, '0')}.js`;
const files = (n: number, from = 0): string[] => Array.from({ length: n }, (_, i) => name(from + i));

function lose(...names: string[]): void {
  installFailedPreloadRecorder();
  for (const file of names) {
    const link = document.createElement('link');
    link.rel = 'modulepreload';
    link.href = `/assets/${file}`;
    document.head.appendChild(link);
    link.dispatchEvent(new Event('error'));
  }
}

/** online：線上清單的檔；answer：每個檔怎麼回（首頁與主程式也會問，名稱是「/」與「entry」）。 */
function start(online: string[], answer: (file: string, method: string) => Answer, versionChanged = async (): Promise<boolean> => false): void {
  const fetchImpl: typeof fetch = (input, init) => new Promise((resolve, reject) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const file = url === '/' ? '/' : url.includes('index-AAAAAAAA') ? 'entry' : url.split('/').pop()!;
    log.push([at(), method, file]);
    const reply = answer(file, method);
    let cut = false;
    init?.signal?.addEventListener('abort', () => { cut = true; if (!reply?.[2]) reject(new DOMException('cut', 'AbortError')); });
    if (!reply) return;
    const [ms, status] = reply;
    setTimeout(() => {
      if (!status) return reject(new TypeError('network'));
      if (!cut && method === 'HEAD' && status === 200) confirmed = at();
      const body = file === '/' ? '<script src="/assets/index-AAAAAAAA.js"></script>' : file === 'entry' ? online.join() : 'x';
      resolve(new Response(body, { status, headers: { 'content-type': file === '/' ? 'text/html' : 'text/javascript' } }));
    }, ms);
  });
  started = Date.now();
  void refreshThenReload({
    auto: true, online: () => true, canReload: () => true, fetchImpl, versionChanged,
    reload: () => { ended.push(['reload', at()]); },
    onBlocked: () => { ended.push(['blocked', at()]); },
  });
}

/** 停在 from～to 之間，而且只停一次。 */
function expectEnd(kind: 'reload' | 'blocked', from: number, to: number): void {
  expect(ended.map(([what]) => what)).toEqual([kind]);
  expect(ended[0]![1]).toBeGreaterThanOrEqual(from);
  expect(ended[0]![1]).toBeLessThanOrEqual(to);
}
const run = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  log = [];
  ended = [];
  confirmed = 0;
});
afterEach(() => {
  _resetRefreshReloadForTest();
  _resetFailedPreloadsForTest();
  _resetLeavingForTest();
  document.querySelectorAll('link').forEach((node) => node.remove());
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('滿 90 秒之後', () => {
  it.each([[600, 91], [1_000, 100]])('每個要求慢 %d 毫秒、檔案 65 秒到齊：滿 90 秒仍在前進就繼續，查完才重載', async (delay, over) => {
    const online = files(305);
    lose(...files(85));
    // 65 秒前線上缺一半（含先失敗的那 85 個）。
    start(online, (file) => [delay, at() < 65_000 && parseInt(file.slice(4), 10) < 150 ? 404 : 200]);
    await run(200_000);
    expectEnd('reload', over * 1_000, 180_000);
    // 每個檔只確認成功一次：請求數不超過設計檔的算式。
    expect(log.length).toBeLessThanOrEqual(86 + 37 * 12 + 85 + 305);
    // 印出來給送裁單用；不是斷言。
    console.info(`慢 ${delay} 毫秒：${ended[0]![1]} 毫秒重載，共 ${log.length} 個要求`);
  });

  it('不再有新確認的檔：從最後一次新確認算，停滯 20 秒停', async () => {
    lose(name(0));
    start(files(2_000), (_file, method) => (method === 'GET' ? [10, 200] : at() > 100_000 ? null : [1_000, 200]));
    await run(118_000);
    expect(confirmed).toBeGreaterThan(98_000);
    expect(ended).toEqual([]);
    await run(20_000);
    expectEnd('blocked', confirmed + 20_000, confirmed + 20_400);
  });

  it('一直有新確認、怎樣都查不完：180 秒封頂', async () => {
    lose(name(0));
    start(files(5_000), () => [1_000, 200]);
    await run(179_800);
    expect(ended).toEqual([]);
    await run(400);
    expectEnd('blocked', 180_000, 180_000);
  });

  it('一直有新確認、但最近一輪還有缺的檔：滿 90 秒停', async () => {
    lose(name(0));
    // 每輪都多確認幾個，之後遇到一個缺的。
    let round = 0;
    start(files(5_000), (file, method) => {
      if (file === '/') round += 1;
      return method === 'HEAD' && parseInt(file.slice(4), 10) >= round * 20 ? [50, 404] : [50, 200];
    });
    await run(89_800);
    expect(ended).toEqual([]);
    await run(400);
    expectEnd('blocked', 90_000, 90_200);
  });

  it.each([['逐檔確認時', false], ['重載前補抓時', true]])('90 秒後才出現缺檔（%s）：立刻停', async (_name, late) => {
    lose(name(0));
    let missed = 0;
    start(files(late ? 900 : 5_000), (file, method) => {
      if (late && file.startsWith('late') || !late && at() > 100_000 && method === 'HEAD') {
        missed ||= at() + 1_000;
        return [1_000, 404];
      }
      // 確認期間又記到一個新的失敗檔。
      if (late && !missed && at() > 60_000 && !document.querySelector('[href*="late"]')) lose('late-00000000.js');
      return [1_000, 200];
    });
    await run(170_000);
    expect(missed).toBeGreaterThan(90_000);
    expectEnd('blocked', missed, missed + 400);
  });

  it('連線錯誤不算缺檔，也不算進展：滿 90 秒時不因此停，20 秒沒有新確認才停', async () => {
    lose(name(0));
    start(files(5_000), (_file, method) => (method === 'GET' ? [10, 200] : at() > 80_000 ? [10, 0] : [1_000, 200]));
    await run(95_000);
    expect(confirmed).toBeGreaterThan(78_000);
    expect(ended).toEqual([]);
    await run(20_000);
    expectEnd('blocked', confirmed + 20_000, confirmed + 20_400);
  });

  it('檔案都確認完、只在等登入：不算停滯，等到 180 秒才停；登入先結束就重載', async () => {
    for (const release of [0, 130_000]) {
      _resetRefreshReloadForTest();
      ended = [];
      if (!release) lose(name(0));
      let done = holdForSignIn();
      const keep = setInterval(() => { done = holdForSignIn(); }, 10_000);
      start(files(3), () => [10, 200]);
      await run(release || 179_500);
      expect(ended).toEqual([]);
      clearInterval(keep);
      if (release) done();
      await run(500);
      if (release) expectEnd('reload', release, release + 400);
      else expectEnd('blocked', 180_000, 180_000);
      done();
    }
  });
});

describe('分頁在背景的時間不算停滯，回前景重新起算', () => {
  const flip = (hidden: boolean): void => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
    document.dispatchEvent(new Event('visibilitychange'));
  };
  it.each([['計時器照跑', false], ['手機凍結計時器', true]])('背景 30 秒跨過 90 秒（%s）：回來繼續查完', async (_name, frozen) => {
    lose(name(0));
    start(files(1_100), () => [1_000, 200]);
    await run(75_000);
    flip(true);
    if (frozen) vi.setSystemTime(Date.now() + 30_000);
    else await run(30_000);
    expect(ended).toEqual([]);
    flip(false);
    // 回來後網路要十幾秒才接上：從回前景起算，還沒滿 20 秒。
    await run(1_000);
    expect(ended).toEqual([]);
    await run(74_000);
    expectEnd('reload', 106_000, 180_000);
  });

  it('回前景後一直沒有新確認：從回來那刻算 20 秒停', async () => {
    lose(name(0));
    start(files(5_000), () => (at() < 74_000 ? [1_000, 200] : null));
    await run(75_000);
    flip(true);
    await run(30_000);
    flip(false);
    await run(19_500);
    expect(ended).toEqual([]);
    await run(1_000);
    expectEnd('blocked', 125_000, 125_400);
  });
});

describe('兩輪之間要不要休息', () => {
  it('被時限切斷、沒缺檔、這輪有新確認：馬上接著查', async () => {
    lose(name(0));
    start(files(5_000), () => [1_000, 200]);
    await run(60_000);
    const gaps = rounds().slice(1).map((time, i) => time - rounds()[i]!);
    expect(gaps.length).toBeGreaterThanOrEqual(4);
    for (const gap of gaps) expect(gap).toBeLessThanOrEqual(10_200);
  });

  it('被切斷但沒有新確認：照舊休息', async () => {
    lose(name(0));
    start(files(50), (_file, method) => (method === 'HEAD' ? null : [10, 200]));
    await run(40_000);
    const gaps = rounds().slice(1).map((time, i) => time - rounds()[i]!);
    expect(gaps.length).toBeGreaterThanOrEqual(2);
    gaps.forEach((gap, i) => expect(gap).toBeGreaterThanOrEqual(10_000 + 1_000 * (i + 1)));
  });

  it('連線快速失敗、每輪仍有幾個新確認：照舊休息，不狂發', async () => {
    lose(name(0));
    let asked = 0;
    start(files(5_000), (_file, method) => (method === 'HEAD' && (asked += 1) % 10 === 0 ? [1, 0] : [1, 200]));
    await run(89_000);
    expect(rounds().length).toBeLessThanOrEqual(20);
    expect(count((row) => row[1] === 'HEAD')).toBeLessThanOrEqual(20 * 20);
  });

  it('重抓缺檔全部連線錯誤：90 秒內不超過 20 輪', async () => {
    lose(...files(6));
    start([], () => [1, 0]);
    await run(HOUR / 20);
    expect(log.length).toBeLessThanOrEqual(6 * 20);
    expectEnd('blocked', 90_000, 90_200);
  });
});

describe('滿 90 秒後不該算缺檔的', () => {
  it('上一輪晚到的 404：只算上一輪的，這一輪檔都在就繼續', async () => {
    let late = 0;
    lose(name(0));
    start(files(1_100), (_file, method) => {
      if (method === 'GET') return [10, 200];
      if (late || at() < 92_000) return [1_000, 200];
      late = at();
      return [11_000, 404, true];
    });
    await run(170_000);
    expect(late).toBeGreaterThan(0);
    expectEnd('reload', late + 11_000, 150_000);
  });

  it('已換版、重載前補抓：舊檔 404 不算缺，同一批還在的檔照樣等它抓完', async () => {
    lose(name(0));
    let lost = false;
    start(files(950), (file, method) => {
      if (method === 'HEAD') {
        if (!lost && at() > 80_000) {
          lost = true;
          lose('old-00000000.js', 'slow-00000000.js');
        }
        return [1_000, 200];
      }
      return file.startsWith('old') ? [10, 404] : [file.startsWith('slow') ? 2_000 : 10, 200];
    }, async () => true);
    await run(170_000);
    const slow = log.filter((row) => row[2].startsWith('slow'));
    expect(slow).toHaveLength(1);
    expect(slow[0]![0]).toBeGreaterThan(90_000);
    expectEnd('reload', slow[0]![0] + 2_000, slow[0]![0] + 2_400);
  });
});

describe('大檔在低速網路', () => {
  it('重抓缺檔被 3 秒切斷、沒有缺檔：下一輪放寬到 10 秒，抓得完', async () => {
    lose('big-00000000.js');
    start([], (file) => [file.startsWith('big') ? 6_000 : 10, 200]);
    await run(30_000);
    expect(count((row) => row[2].startsWith('big'))).toBe(2);
    expectEnd('reload', 9_000, 12_000);
  });

  it('那一輪有缺檔：下一輪仍是 3 秒', async () => {
    lose('big-00000000.js', 'gone-00000000.js');
    start([], (file) => [file.startsWith('big') ? 6_000 : 10, file.startsWith('gone') ? 404 : 200]);
    await run(30_000);
    const asked = log.filter((row) => row[2].startsWith('big')).map((row) => row[0]);
    // 3 秒切斷＋休息；放寬的話間隔會超過 7 秒。
    expect(asked[1]! - asked[0]!).toBeLessThan(5_000);
    expect(ended).toEqual([]);
  });

  it('重載前補抓也一樣放寬', async () => {
    lose(name(0));
    start(files(1), (file) => {
      if (file === '/' && !document.querySelector('[href*="big"]')) lose('big-00000000.js');
      return [file.startsWith('big') ? 6_000 : 10, 200];
    });
    await run(30_000);
    expectEnd('reload', 6_000, 14_000);
  });
});
