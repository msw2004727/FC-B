// @vitest-environment node
// 使用次數統計的目錄（usage-catalog.json）要和實際啟用的頁面、伺服器動作一致；日後新增沒補目錄就會失敗。
import { createHash } from 'node:crypto';
import { globSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import catalog from './usage-catalog.json';
import why from './tally-why.json';

vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => null, inspectQaAccount: vi.fn() }));
// 首頁 manifest 靜態引入整個首頁畫面；這裡只要路由路徑，不載畫面元件（載入時間的大宗）。
vi.mock('@/features/home/pages/HomePage', () => ({ default: () => null }));

const events = catalog.events as Record<string, { n: string; c: string; s: boolean }>;
const actionKeys = catalog.actionKeys as Record<string, string>;
const reasonKeys = catalog.reasonKeys as unknown as Record<string, Record<string, string>>;
const read = (path: string): string => readFileSync(path, 'utf8');
const sorted = (list: Iterable<string>): string[] => [...new Set(list)].sort();

/** 與後端 functions/usage-catalog.json 逐字相同；改目錄時兩邊同一批換（後端先上）。 */
const CATALOG_SHA256 = '72c7244a58fb6d7ed7a3d3e80dc42e3d51179debe9253579fa9132e7509b3031';

describe('目錄檔', () => {
  it('雜湊與後端相同', () => {
    expect(createHash('sha256').update(read('src/core/usage-catalog.json').replace(/\r\n/g, '\n')).digest('hex')).toBe(CATALOG_SHA256);
  });

  it('每個鍵的格式合格且有中文名稱', () => {
    for (const [key, { n }] of Object.entries(events)) {
      expect(key).toMatch(/^(?:[a-z]|_)[a-z0-9_]{1,39}$/);
      expect(n, key).toBeTruthy();
    }
  });
});

describe('頁面', () => {
  it('實際啟用的路由都有瀏覽與停留鍵，目錄沒有多餘的頁面', async () => {
    const [{ registerFeatures, getActiveRoutes }, { ALL_FEATURES }, { pageKey }] = await Promise.all([
      import('./feature-registry'),
      import('../features.config'),
      import('./tally-rt'),
    ]);
    registerFeatures(ALL_FEATURES);
    const pages = getActiveRoutes().map((r) => r.path).filter((p) => p !== '/qa-login' && p !== '/review-login').map(pageKey);
    expect(sorted([...pages, 'other'].map((k) => `pv_${k}`))).toEqual(sorted(Object.keys(events).filter((k) => k.startsWith('pv_'))));
    expect(sorted(pages.filter((k) => k !== 'other').flatMap((k) => ['a', 'b', 'c'].map((d) => `st_${k.slice(0, 35)}_${d}`)))).toEqual(
      sorted(Object.keys(events).filter((k) => k.startsWith('st_'))),
    );
  });
});

const sources = globSync('src/**/*.{ts,tsx}')
  .map((p) => p.replaceAll('\\', '/'))
  .filter((p) => !/\.test\.|src\/dev\/|harness|fixture|\.oracle\.|features\/education\//.test(p))
  .map((path) => ({ path, code: read(path).replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, '') }));

describe('伺服器動作', () => {
  const cpPath = 'src/features/competitions/data/cp-callables.ts';
  const outlets = ['src/data/callables.ts', cpPath, 'src/features/profile/web-push/wp-callables.ts'];

  it('只有三個出口直接呼叫 httpsCallable，而且都經過 tallyCall', () => {
    expect(sources.filter(({ code }) => /\bhttpsCallable\s*[<(]/.test(code)).map(({ path }) => path).sort()).toEqual([...outlets].sort());
    for (const path of outlets) expect(read(path)).toMatch(/tallyCall\(name, /);
  });

  it('callFn 的名稱一律是字串常數，而且都在目錄內', () => {
    const used: string[] = [];
    for (const { path, code } of sources) {
      if (path === 'src/data/callables.ts') continue;
      for (const m of code.matchAll(/\bcallFn(?:<[^>(]*>)?\(\s*(?:'(\w+)')?/g)) {
        expect(m[1], `${path}：callFn 名稱不是字串常數`).toBeTruthy();
        used.push(m[1]!);
      }
    }
    const known = new Set(Object.keys(actionKeys).map((a) => a.split('.')[0]));
    expect(sorted(used).filter((n) => !known.has(n) && n !== 'issueQaTestToken' && n !== 'issueReviewerToken' && n !== 'checkPublicText')).toEqual([]);
  });

  it('多種動作的函式：契約裡的每個 action 都在目錄內', () => {
    const contract = read('src/data/contract/callables.ts');
    for (const fn of ['pmGroupAction', 'socialAction', 'subgroupInvite', 'accountDeletionAdmin', 'accountDeletionSelf', 'iosAppConsent', 'iosPushDevice', 'savePermissionConfig']) {
      const type = `${fn[0]!.toUpperCase()}${fn.slice(1)}Request`;
      const block = new RegExp(`export (?:interface|type) ${type}\\b[\\s\\S]*?(?=^export )`, 'm').exec(contract)?.[0] ?? '';
      const actions = [...block.matchAll(/action: ((?:'\w+'(?: \| )?)+)/g)].flatMap((m) => [...m[1]!.matchAll(/'(\w+)'/g)].map((x) => `${fn}.${x[1]}`));
      expect(sorted(actions), fn).toEqual(sorted(Object.keys(actionKeys).filter((a) => a.startsWith(`${fn}.`))));
    }
  });

  it('賽事出口的每個動作都在目錄內（全站沒有呼叫端的除外）', () => {
    const code = sources.find(({ path }) => path === cpPath)!.code;
    const calls = [...code.matchAll(/(?<!function )\bcallAction(?:<.*?>)?\(/g)].length;
    const named = [...code.matchAll(/callAction(?:<.*?>)?\('(\w+)', payload\('(\w+)'/g)].map((m) => `${m[1]}.${m[2]}`);
    expect(named.length).toBe(calls);
    const missing = sorted(named).filter((a) => !actionKeys[a]);
    // 重算積分：前端沒有呼叫端。日後有人用時要補目錄。
    expect(missing).toEqual(['cpHost.recalcStandings']);
    const fn = /^export (?:async )?function (\w+)\((?:(?!^\}).)*'recalcStandings'/ms.exec(code)?.[1];
    expect(fn).toBeTruthy();
    expect(sources.filter(({ path, code: text }) => path !== cpPath && new RegExp(`\\b${fn}\\b`).test(text))).toEqual([]);
  });
});

describe('流程', () => {
  it('程式裡的流程鍵與旁支標記和目錄完全一致', () => {
    const literal = sources.flatMap(({ code }) => [...code.matchAll(/'(f[lx]_\w+)'/g)].map((m) => m[1]!));
    const table = /const STEPS[^{]*\{([\s\S]*?)\n\};/.exec(read('src/core/tally-rt.ts').replace(/\r\n/g, '\n'))![1]!;
    const steps = [...table.matchAll(/^ {2}(\w+): '(\w+)',$/gm)];
    // 自動登入第 2 步由延後檔依進度從登入第 2 步改記。
    expect(sorted([...literal, ...steps.map((m) => `fl_${m[2]}`), 'fl_autologin_2'])).toEqual(
      sorted(Object.keys(events).filter((k) => /^f[lx]_/.test(k))),
    );
    // 帶動流程的事件本身也要在目錄內。
    expect(steps.map((m) => m[1]!).filter((k) => !events[k])).toEqual([]);
  });
});

describe('鍵名推導', () => {
  const sent: Record<string, number>[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    sent.length = 0;
    const target = new EventTarget();
    vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }));
    vi.stubGlobal('addEventListener', target.addEventListener.bind(target));
    vi.stubGlobal('location', { hostname: 'toosterx.com' });
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
    vi.stubGlobal('sessionStorage', { getItem: () => null });
    vi.stubGlobal('navigator', {
      userAgent: 'test',
      sendBeacon: (_url: string, body: string) => sent.push((JSON.parse(body) as { n: Record<string, number> }).n) > 0,
    });
    vi.stubGlobal('fetch', async (url: string) => new Response(url.includes('tally-why') ? JSON.stringify(why) : '{"usage":"on"}'));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  const subOf = (sub = ''): unknown[] => {
    const at = ['role', 'restriction', 'profile'].indexOf(sub);
    return at < 0 ? [sub, undefined] : [undefined, undefined, at === 0, at === 1, at === 2];
  };

  it('每個動作三種結果、每個原因代碼都推導出目錄內的鍵', async () => {
    const { boot } = await import('./tally-rt');
    const sink = await boot({ roleOf: () => null, firstRun: () => false }, []);
    const expected: string[] = [];
    const now = Date.now();
    for (const [action, key] of Object.entries(actionKeys)) {
      const [fn = '', sub] = action.split('.');
      const args = fn === 'lineLoginHandoff' ? [undefined, sub] : sub ? subOf(sub) : [];
      const status = action === 'subgroupInvite.peek' ? 'OK' : undefined;
      sink.push(['r', now, fn, args, [undefined, undefined, undefined, true, undefined, undefined, undefined, status]]);
      sink.push(['r', now, fn, args, [undefined, undefined, undefined, false]]);
      sink.push(['e', now, fn, args, [[], []]]);
      expected.push(`ac_${key}_ok`, `ac_${key}_rej`, `ac_${key}_err`);
      const codes = reasonKeys[action];
      if (!codes) continue;
      for (const [code, reason] of Object.entries(codes)) {
        sink.push(['e', now, fn, args, [['functions/failed-precondition', code], []]]);
        expected.push(reason);
      }
      sink.push(['e', now, fn, args, [['failed-precondition', 'SOMETHING_ELSE'], []]]);
    }
    await vi.advanceTimersByTimeAsync(60_000);
    const got = sorted(sent.flatMap((n) => Object.keys(n)));
    expect(got.filter((k) => !events[k])).toEqual([]);
    expect(sorted(expected).filter((k) => !got.includes(k))).toEqual([]);
    expect(got.filter((k) => /^(ac|rs)_/.test(k))).toEqual(sorted(Object.keys(events).filter((k) => /^(ac|rs)_/.test(k))));
  });
});
