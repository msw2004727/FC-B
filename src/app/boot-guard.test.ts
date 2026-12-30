import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOOT_GUARD_MARKER, fillBootGuard, injectBootGuard } from '../../scripts/boot-guard-html';
import { RELOAD_AT_KEY } from '../core/chunk-reload';

const KEY = 'fcb:boot-reload';
const source = fillBootGuard(readFileSync(resolve(__dirname, '../../scripts/boot-guard.js'), 'utf8'));
const cleanups: Array<() => void> = [];

/** 一次開頁：每次重載都等於重新 open()，sessionStorage 沿用。 */
function open(opts: { url?: string; online?: boolean; sw?: boolean; store?: Storage | null; lang?: string; fetchOk?: boolean; preload?: boolean; body?: Promise<unknown> } = {}) {
  const body = opts.body ?? Promise.resolve('');
  const relList = { supports: () => opts.preload !== false };
  document.head.querySelectorAll('link[rel=modulepreload]').forEach((l) => l.remove());
  for (const f of ['i18n-abc.js', 'vendor-abc.js']) document.head.insertAdjacentHTML('beforeend', `<link rel="modulepreload" href="https://toosterx.com/assets/${f}">`);
  document.body.innerHTML = '<div id="app"><div data-boot-shell><main class="app-main"></main></div></div>';
  const loc = { href: opts.url ?? 'https://toosterx.com/events', origin: 'https://toosterx.com', reload: vi.fn() };
  const nav = { onLine: opts.online ?? true, language: opts.lang ?? 'zh-TW', serviceWorker: opts.sw ? { controller: {} } : undefined };
  const hist = { state: null, replaceState: vi.fn((_s: unknown, _t: string, u: string) => { loc.href = u; }) };
  const fetchImpl = vi.fn(() => (opts.fetchOk === false ? Promise.reject(new Error('x')) : Promise.resolve({ status: 200, blob: () => body })));
  const store = opts.store === undefined ? sessionStorage : opts.store;
  const win = new EventTarget();
  const doc = new Proxy(document, {
    get(t, k) {
      if (k === 'addEventListener') return (n: string, f: EventListener, c?: boolean) => { t.addEventListener(n, f, c); cleanups.push(() => t.removeEventListener(n, f, c)); };
      if (k === 'createElement') return (n: string) => (n === 'link' ? { relList } : t.createElement(n));
      const v = Reflect.get(t, k, t) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v;
    },
  });
  // store 為 null＝存取就丟錯（隱私模式）
  const scope = { location: loc, navigator: nav, history: hist, fetch: fetchImpl, window: win, document: doc, get sessionStorage() { if (!store) throw new Error('blocked'); return store; } };
  new Function('scope', `with (scope) { ${source} }`)(scope);
  const fail = (): void => {
    const link = document.createElement('link');
    link.rel = 'modulepreload';
    link.href = 'https://toosterx.com/assets/i18n-abc.js';
    const script = document.createElement('script');
    script.type = 'module';
    Object.defineProperty(script, 'src', { value: 'https://toosterx.com/assets/index-abc.js' });
    for (const el of opts.preload === false ? [script] : [link, script]) {
      const holder = document.createElement('div');
      Object.defineProperty(el, 'isConnected', { value: true });
      holder.append(document.createComment(''));
      document.body.append(holder);
      const e = new Event('error');
      Object.defineProperty(e, 'target', { value: el });
      document.dispatchEvent(e);
      holder.remove();
    }
  };
  return { loc, nav, hist, win, fetchImpl, fail };
}
const box = (): HTMLElement | null => document.getElementById('boot-fail');
const btn = (): HTMLButtonElement | null => document.querySelector('#boot-fail button');
const tick = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  localStorage.clear();
});
afterEach(() => {
  for (const f of cleanups.splice(0)) f();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('開頁必要檔載入失敗', () => {
  it('依 5、10、20 秒恰好自動重載 3 次，之後留下提示與按鈕', async () => {
    for (const [i, wait] of [5000, 10_000, 20_000].entries()) {
      const p = open();
      p.fail();
      expect(box()?.textContent ?? '').toBe(i === 0 ? '' : '正在重新載入...');
      await tick(wait - 1);
      expect(p.loc.reload).not.toHaveBeenCalled();
      expect(sessionStorage.getItem(KEY)?.split(',')[0]).toBe(String(i));
      await tick(1);
      expect(p.loc.reload).toHaveBeenCalledTimes(1);
      expect(sessionStorage.getItem(KEY)?.split(',')[0]).toBe(String(i + 1));
      expect(Number(sessionStorage.getItem(RELOAD_AT_KEY))).toBe(Date.now());
    }
    const last = open();
    last.fail();
    expect(box()?.textContent).toBe('載入失敗重新載入稍後');
    expect(btn()?.className).toBe('go');
    await tick(120_000);
    expect(last.loc.reload).not.toHaveBeenCalled();
  });

  it('次數在最後一次之後滿 10 分鐘重算', async () => {
    sessionStorage.setItem(KEY, `3,${Date.now() - 599_000},0`);
    open().fail();
    expect(btn()).not.toBeNull();
    sessionStorage.setItem(KEY, `3,${Date.now() - 600_000},0`);
    const p = open();
    p.fail();
    expect(btn()).toBeNull();
    await tick(5000);
    expect(p.loc.reload).toHaveBeenCalledTimes(1);
  });

  it('按鈕連點只重抓一次、重載一次；不計次數，下次失敗直接回到按鈕', async () => {
    sessionStorage.setItem(KEY, `3,${Date.now()},0`);
    const p = open();
    p.fail();
    btn()?.click();
    btn()?.click();
    await tick(0);
    expect(p.fetchImpl).toHaveBeenCalledTimes(2);
    expect(p.loc.reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(KEY)).toMatch(/^3,\d+,1$/);
    const q = open();
    q.fail();
    expect(btn()).not.toBeNull();
    await tick(60_000);
    expect(q.loc.reload).not.toHaveBeenCalled();
  });

  it('讀寫不到 sessionStorage：不自動重載，出按鈕', async () => {
    const p = open({ store: null });
    p.fail();
    expect(btn()).not.toBeNull();
    await tick(60_000);
    expect(p.loc.reload).not.toHaveBeenCalled();
  });

  it('chunk-reload 剛重載過：仍用自己的 3 次', async () => {
    sessionStorage.setItem(RELOAD_AT_KEY, String(Date.now()));
    const p = open();
    p.fail();
    await tick(5000);
    expect(p.loc.reload).toHaveBeenCalledTimes(1);
  });

  it('離線、沒有 Service Worker：留在本頁；反覆連線只重載一次', async () => {
    const p = open({ online: false });
    p.fail();
    expect(btn()).not.toBeNull();
    await tick(60_000);
    expect(p.loc.reload).not.toHaveBeenCalled();
    p.nav.onLine = true;
    p.win.dispatchEvent(new Event('online'));
    await tick(1000);
    p.win.dispatchEvent(new Event('online'));
    await tick(1999);
    expect(p.loc.reload).not.toHaveBeenCalled();
    await tick(1);
    expect(p.loc.reload).toHaveBeenCalledTimes(1);
  });

  it('離線且重抓全部失敗：按按鈕不重載，可以再按', async () => {
    const p = open({ online: false, fetchOk: false });
    p.fail();
    btn()?.click();
    await tick(0);
    expect(p.loc.reload).not.toHaveBeenCalled();
    expect(btn()?.disabled).toBe(false);
  });

  it('舊 Safari 不支援 modulepreload：不知道哪個壞，入口與全部靜態依賴都重抓；支援時只抓記到的', async () => {
    const old = open({ preload: false });
    old.fail();
    await tick(5000);
    expect(old.fetchImpl.mock.calls.map((c) => String((c as unknown[])[0]).split('/').pop())).toEqual(['index-abc.js', 'i18n-abc.js', 'vendor-abc.js']);
    sessionStorage.clear();
    const now = open();
    now.fail();
    await tick(5000);
    expect(now.fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('onLine 是 true 但重抓全部連不上：沒有 Service Worker 就留在本頁、不用掉次數；按按鈕也不重載', async () => {
    const p = open({ fetchOk: false });
    p.fail();
    await tick(60_000);
    expect(p.loc.reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(KEY)?.split(',')[0]).toBe('0');
    btn()?.click();
    await tick(0);
    expect(p.loc.reload).not.toHaveBeenCalled();
    expect(btn()?.disabled).toBe(false);
    const q = open({ fetchOk: false, sw: true });
    q.fail();
    await tick(5000);
    expect(q.loc.reload).toHaveBeenCalledTimes(1);
  });

  it('等待中頁面被凍結超過 5 分鐘：次數不歸零', async () => {
    sessionStorage.setItem(KEY, `2,${Date.now()},0`);
    const p = open();
    p.fail();
    vi.setSystemTime(Date.now() + 360_000);
    await tick(20_000);
    expect(p.loc.reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(KEY)?.split(',')[0]).toBe('3');
  });

  it('連上線的重抓進行中按按鈕：不重複重抓', async () => {
    const p = open({ online: false, body: new Promise(() => undefined) });
    p.fail();
    p.nav.onLine = true;
    p.win.dispatchEvent(new Event('online'));
    await tick(2500);
    btn()?.click();
    p.win.dispatchEvent(new Event('online'));
    await tick(10_000);
    expect(p.fetchImpl).toHaveBeenCalledTimes(2);
    expect(p.loc.reload).toHaveBeenCalledTimes(1);
  });

  it('返回快取的舊頁面不會蓋掉別頁已累積的次數', async () => {
    const a = open({ online: false });
    a.fail();
    a.win.dispatchEvent(new Event('pagehide'));
    sessionStorage.setItem(KEY, `3,${Date.now()},0`);
    const back = new Event('pageshow');
    Object.defineProperty(back, 'persisted', { value: true });
    a.win.dispatchEvent(back);
    a.nav.onLine = true;
    a.win.dispatchEvent(new Event('online'));
    await tick(60_000);
    expect(a.loc.reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(KEY)?.split(',')[0]).toBe('3');
  });

  it('離線按按鈕、重抓卡住超過 3 秒：不重載，可以再按', async () => {
    const p = open({ online: false, body: new Promise(() => undefined) });
    p.fail();
    btn()?.click();
    await tick(10_000);
    expect(p.loc.reload).not.toHaveBeenCalled();
    expect(btn()?.disabled).toBe(false);
  });

  it('收到標頭但內容全部下載失敗：視同連不上，不重載、不用掉次數', async () => {
    const body = Promise.reject(new Error('x'));
    body.catch(() => undefined);
    const p = open({ body });
    p.fail();
    await tick(60_000);
    expect(p.loc.reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(KEY)?.split(',')[0]).toBe('0');
  });

  it('按按鈕重抓途中恢復連線、舊請求全失敗：不漏掉，2 秒後再試一次', async () => {
    let drop: (e: Error) => void = () => undefined;
    const body = new Promise((_, no) => { drop = no; });
    body.catch(() => undefined);
    const p = open({ online: false, body });
    p.fail();
    btn()?.click();
    await tick(0);
    p.nav.onLine = true;
    p.win.dispatchEvent(new Event('online'));
    drop(new Error('x'));
    p.fetchImpl.mockImplementation(() => Promise.resolve({ status: 200, blob: () => Promise.resolve('') }));
    await tick(1999);
    expect(p.loc.reload).not.toHaveBeenCalled();
    await tick(1);
    expect(p.loc.reload).toHaveBeenCalledTimes(1);
  });

  it.each([0, 1, 2])('已自動重載 %i 次時手動重載仍失敗：直接回到按鈕', async (count) => {
    sessionStorage.setItem(KEY, `${count},${Date.now()},0`);
    const p = open({ online: false });
    p.fail();
    btn()?.click();
    await tick(0);
    expect(p.loc.reload).toHaveBeenCalledTimes(1);
    const q = open();
    q.fail();
    expect(btn()).not.toBeNull();
    await tick(60_000);
    expect(q.loc.reload).not.toHaveBeenCalled();
  });

  it('等檔案內容下載完才重載', async () => {
    let done: (v: string) => void = () => undefined;
    const p = open({ body: new Promise((k) => { done = k; }) });
    p.fail();
    await tick(6000);
    expect(p.loc.reload).not.toHaveBeenCalled();
    done('');
    await tick(0);
    expect(p.loc.reload).toHaveBeenCalledTimes(1);
  });

  it('按鈕出現後骨架不見了：按了不重抓也不重載', async () => {
    sessionStorage.setItem(KEY, `3,${Date.now()},0`);
    const p = open();
    p.fail();
    document.querySelector('[data-boot-shell]')?.remove();
    btn()?.click();
    await tick(5000);
    expect(p.fetchImpl).not.toHaveBeenCalled();
    expect(p.loc.reload).not.toHaveBeenCalled();
  });

  it('離線、有 Service Worker：第一次立即重載交給 offline.html，之後照等待秒數，合計最多 3 次', async () => {
    for (const [i, wait] of [0, 10_000, 20_000, 60_000].entries()) {
      const p = open({ online: false, sw: true });
      p.fail();
      if (wait) await tick(wait - 1);
      expect(p.loc.reload).not.toHaveBeenCalled();
      await tick(1);
      expect(p.loc.reload).toHaveBeenCalledTimes(i < 3 ? 1 : 0);
    }
    expect(btn()).not.toBeNull();
  });

  it('等待中變離線就不重載', async () => {
    const p = open();
    p.fail();
    p.nav.onLine = false;
    await tick(30_000);
    expect(p.loc.reload).not.toHaveBeenCalled();
    expect(btn()).not.toBeNull();
  });

  it('離開頁面取消重載、不用掉次數；從返回快取回來出按鈕', async () => {
    const p = open();
    p.fail();
    p.win.dispatchEvent(new Event('pagehide'));
    await tick(60_000);
    expect(p.loc.reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(RELOAD_AT_KEY)).toBeNull();
    const back = new Event('pageshow');
    Object.defineProperty(back, 'persisted', { value: true });
    p.win.dispatchEvent(back);
    expect(btn()).not.toBeNull();
  });

  it('骨架已經不在（主程式啟動了）就什麼都不做', async () => {
    const p = open();
    p.fail();
    document.querySelector('[data-boot-shell]')?.remove();
    await tick(60_000);
    expect(p.loc.reload).not.toHaveBeenCalled();
    expect(box()).toBeNull();
  });

  it('重載前還原進站原網址', async () => {
    const url = 'https://toosterx.com/?code=a&liff.state=%2Fevents';
    const p = open({ url });
    p.loc.href = 'https://toosterx.com/events?code=a';
    p.fail();
    await tick(5000);
    expect(p.hist.replaceState).toHaveBeenCalledWith(null, '', url);
    expect(p.loc.reload).toHaveBeenCalledTimes(1);
  });

  it('重抓完全沒回應：有 Service Worker 3 秒後自動重載；沒有就等 15 秒後出按鈕、不用掉次數，自己按仍會重載', async () => {
    const hang = (): Promise<never> => new Promise(() => undefined);
    const p = open();
    p.fetchImpl.mockImplementation(hang);
    p.fail();
    await tick(19_999);
    expect(btn()).toBeNull();
    await tick(1);
    expect(btn()).not.toBeNull();
    await tick(60_000);
    expect(p.loc.reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(KEY)?.split(',')[0]).toBe('0');
    btn()?.click();
    await tick(3000);
    expect(p.loc.reload).toHaveBeenCalledTimes(1);
    sessionStorage.clear();
    const q = open({ sw: true });
    q.fetchImpl.mockImplementation(hang);
    q.fail();
    await tick(7999);
    expect(q.loc.reload).not.toHaveBeenCalled();
    await tick(1);
    expect(q.loc.reload).toHaveBeenCalledTimes(1);
  });

  it('沒有 Service Worker、7 秒才有回應：照樣自動重載', async () => {
    const p = open();
    p.fetchImpl.mockImplementation(() => new Promise((k) => { setTimeout(() => k({ status: 200, blob: () => Promise.resolve('') }), 7000); }));
    p.fail();
    await tick(11_999);
    expect(p.loc.reload).not.toHaveBeenCalled();
    await tick(1);
    expect(p.loc.reload).toHaveBeenCalledTimes(1);
  });

  it('有回應但內容 3 秒還沒下載完（慢網路）：照樣自動重載', async () => {
    const p = open({ body: new Promise(() => undefined) });
    p.fail();
    await tick(8000);
    expect(p.loc.reload).toHaveBeenCalledTimes(1);
  });

  it('第一次自動重抓途中斷線又恢復、舊請求全失敗：2 秒後補試一次', async () => {
    let drop: (e: Error) => void = () => undefined;
    const p = open();
    p.fetchImpl.mockImplementation(() => new Promise((_, no) => { const prev = drop; drop = (e) => { prev(e); no(e); }; }));
    p.fail();
    await tick(5000);
    p.win.dispatchEvent(new Event('online'));
    drop(new Error('x'));
    p.fetchImpl.mockImplementation(() => Promise.resolve({ status: 200, blob: () => Promise.resolve('') }));
    await tick(1999);
    expect(p.loc.reload).not.toHaveBeenCalled();
    await tick(1);
    expect(p.loc.reload).toHaveBeenCalledTimes(1);
  });

  it('等待秒數中收到 online 不會提早重載；重抓途中離開頁面不重載、不用掉次數', async () => {
    const p = open({ body: new Promise(() => undefined) });
    p.fail();
    p.win.dispatchEvent(new Event('online'));
    await tick(4999);
    expect(p.fetchImpl).not.toHaveBeenCalled();
    await tick(1);
    p.win.dispatchEvent(new Event('online'));
    p.win.dispatchEvent(new Event('pagehide'));
    await tick(60_000);
    expect(p.loc.reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(KEY)?.split(',')[0]).toBe('0');
  });

  it('開起來後的自動重載也算進 3 次；超過 10 分鐘的不算，也不重複記進自己的次數', async () => {
    sessionStorage.setItem('fcb:chunk-reloads', Array(3).fill(Date.now()).join());
    const full = open();
    full.fail();
    await tick(60_000);
    expect(full.loc.reload).not.toHaveBeenCalled();
    expect(btn()).not.toBeNull();
    sessionStorage.removeItem(KEY);
    sessionStorage.setItem('fcb:chunk-reloads', [Date.now() - 600_000, Date.now(), Date.now()].join());
    const last = open();
    last.fail();
    await tick(10_000);
    expect(last.loc.reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(KEY)!.split(',')[0]).toBe('1');
    const again = open();
    again.fail();
    await tick(60_000);
    expect(again.loc.reload).not.toHaveBeenCalled();
  });

  it('文字依語言：外語顯示英文，已選繁中優先', () => {
    sessionStorage.setItem(KEY, `3,${Date.now()},0`);
    open({ lang: 'ja' }).fail();
    expect(box()?.textContent).toBe('Failed to loadReloadLater');
    localStorage.setItem('toosterx:locale', 'zh-TW');
    open({ lang: 'ja' }).fail();
    expect(box()?.textContent).toBe('載入失敗重新載入稍後');
  });
});

describe('開頁失敗的「稍後」', () => {
  const later = (): HTMLButtonElement | null => document.querySelector('#boot-fail [data-sw-reload-later]');

  it('按了收起，30 秒後頁面仍沒開起來就再出現，可以重複；期間不會自己重載', async () => {
    sessionStorage.setItem(KEY, `3,${Date.now()},0`);
    const p = open();
    p.fail();
    for (let i = 0; i < 2; i += 1) {
      later()?.click();
      expect(box()).toBeNull();
      await tick(29_999);
      expect(box()).toBeNull();
      await tick(1);
      expect(btn()).not.toBeNull();
    }
    expect(p.loc.reload).not.toHaveBeenCalled();
    btn()?.click();
    await tick(0);
    expect(p.loc.reload).toHaveBeenCalledTimes(1);
  });

  it('收起期間頁面開起來了就不再出現', async () => {
    sessionStorage.setItem(KEY, `3,${Date.now()},0`);
    open().fail();
    later()?.click();
    document.querySelector('[data-boot-shell]')?.remove();
    await tick(60_000);
    expect(box()).toBeNull();
  });

  it('收起期間連上線：自動重載照原本 2 秒後進行', async () => {
    const p = open({ online: false });
    p.fail();
    later()?.click();
    p.nav.onLine = true;
    p.win.dispatchEvent(new Event('online'));
    await tick(1999);
    expect(p.loc.reload).not.toHaveBeenCalled();
    await tick(1);
    expect(p.loc.reload).toHaveBeenCalledTimes(1);
  });

  it('重抓途中按稍後：不取消重抓，仍沒連上也滿 30 秒才再出現且可以按；離開頁面後不再出現', async () => {
    const p = open({ online: false, body: new Promise(() => undefined) });
    p.fail();
    btn()?.click();
    later()?.click();
    expect(box()).toBeNull();
    await tick(29_999);
    expect(box()).toBeNull();
    await tick(1);
    expect(btn()?.disabled).toBe(false);
    later()?.click();
    p.win.dispatchEvent(new Event('pagehide'));
    await tick(60_000);
    expect(box()).toBeNull();
    expect(p.loc.reload).not.toHaveBeenCalled();
  });

  it('收起期間連上線、自動重抓又失敗：滿 30 秒才再出現；重抓照原本時間進行，之後再連上仍會重載', async () => {
    const p = open({ online: false, fetchOk: false });
    p.fail();
    later()?.click();
    await tick(1000);
    p.nav.onLine = true;
    p.win.dispatchEvent(new Event('online'));
    await tick(1999);
    expect(p.fetchImpl).not.toHaveBeenCalled();
    await tick(1);
    expect(p.fetchImpl).toHaveBeenCalledTimes(2);
    await tick(26_999);
    expect(box()).toBeNull();
    await tick(1);
    expect(btn()?.disabled).toBe(false);
    later()?.click();
    p.fetchImpl.mockImplementation(() => Promise.resolve({ status: 200, blob: () => Promise.resolve('') }));
    p.win.dispatchEvent(new Event('online'));
    await tick(2000);
    expect(p.loc.reload).toHaveBeenCalledTimes(1);
  });

  it('收起期間離開頁面再從返回快取回來：提示列照常出現', () => {
    const p = open({ online: false });
    p.fail();
    later()?.click();
    p.win.dispatchEvent(new Event('pagehide'));
    const back = new Event('pageshow');
    Object.defineProperty(back, 'persisted', { value: true });
    p.win.dispatchEvent(back);
    expect(btn()?.disabled).toBe(false);
  });

  it('30 秒到時正在自動重抓：再出現的按鈕維持停用、按了不重複重抓；重抓完照常重載一次', async () => {
    const p = open({ online: false, body: new Promise(() => undefined) });
    p.fail();
    later()?.click();
    await tick(27_000);
    p.nav.onLine = true;
    p.win.dispatchEvent(new Event('online'));
    await tick(3000);
    expect(p.fetchImpl).toHaveBeenCalledTimes(2);
    expect(btn()?.disabled).toBe(true);
    expect(document.querySelectorAll('#boot-fail')).toHaveLength(1);
    expect(document.querySelector('.status-hint')).toBeNull();
    btn()?.click();
    await tick(2000);
    expect(p.fetchImpl).toHaveBeenCalledTimes(2);
    expect(p.loc.reload).toHaveBeenCalledTimes(1);
  });

  it('30 秒到時正在自動重抓、結果沒連上：重抓結束後按鈕恢復可按', async () => {
    const p = open({ online: false });
    p.fetchImpl.mockImplementation(() => new Promise(() => undefined));
    p.fail();
    later()?.click();
    await tick(27_000);
    p.nav.onLine = true;
    p.win.dispatchEvent(new Event('online'));
    await tick(3000);
    expect(btn()?.disabled).toBe(true);
    await tick(14_000);
    expect(btn()?.disabled).toBe(false);
    expect(document.querySelectorAll('#boot-fail')).toHaveLength(1);
    expect(p.loc.reload).not.toHaveBeenCalled();
  });

  it('自己按了重新載入、頁面還沒換掉時再出現：按鈕維持停用', async () => {
    sessionStorage.setItem(KEY, `3,${Date.now()},0`);
    const p = open();
    p.fail();
    btn()?.click();
    await tick(0);
    later()?.click();
    await tick(30_000);
    expect(btn()?.disabled).toBe(true);
    expect(p.loc.reload).toHaveBeenCalledTimes(1);
  });

  it('「正在重新載入...」與提示列用同一個位置：等待中只有前者，換成提示列後只有後者', async () => {
    sessionStorage.setItem(KEY, `1,${Date.now()},0`);
    const p = open();
    p.fail();
    expect(document.querySelectorAll('.status-hint')).toHaveLength(1);
    await tick(9999);
    expect(btn()).toBeNull();
    p.nav.onLine = false;
    await tick(1);
    expect(btn()).not.toBeNull();
    expect(document.querySelector('.status-hint')).toBeNull();
    later()?.click();
    await tick(30_000);
    expect(document.querySelectorAll('#boot-fail')).toHaveLength(1);
    expect(document.querySelector('.status-hint')).toBeNull();
  });
});

describe('內嵌與清除', () => {
  const html = readFileSync(resolve(__dirname, '../../index.html'), 'utf8');
  it('index.html 剛好一個標記，在其他 script 之前；內嵌後是一般 script', () => {
    expect(html.indexOf(BOOT_GUARD_MARKER)).toBeLessThan(html.indexOf('<script'));
    const out = injectBootGuard(html, source);
    expect(out).toContain('<script id="fcb-boot-guard">');
    expect(out).not.toContain(BOOT_GUARD_MARKER);
    expect(() => injectBootGuard('<head></head>', source)).toThrow();
    // 縮小時會跳脫 </script，不會提早結束內嵌段
    expect(injectBootGuard(BOOT_GUARD_MARKER, 'window.x = "</script>"').match(/<\/script/g)).toHaveLength(1);
  });

  it('主程式在第一次 render 成功後才清次數，啟動錯誤那條路不清，也不碰 chunk-reload 的時間戳', () => {
    const main = readFileSync(resolve(__dirname, '../main.tsx'), 'utf8');
    expect(main).toMatch(/render\(<App \/>, root\);\s+clearBootReloadCount\(\);/);
    expect(main.match(/clearBootReloadCount\(\);/g)).toHaveLength(1);
    expect(main).toContain(`sessionStorage.removeItem('${KEY}')`);
    expect(main).not.toContain(RELOAD_AT_KEY);
  });
});
