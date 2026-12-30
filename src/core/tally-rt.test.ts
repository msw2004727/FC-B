import { describe, it, expect, vi, afterEach } from 'vitest';
import why from './tally-why.json';

const DEFAULT_NOW = Date.parse('2027-02-10T04:00:00Z');
const STAGING_HOST = 'next.toosterx.com';
const ENDPOINT = 'https://asia-east1-fc-football-6c8dc.cloudfunctions.net/usageBatch';
const DEVICE_KEY = 'fcb:usage';

interface MockState {
  uid: string | null | undefined;
  role: string | null;
  reviewerUid: string | null;
  qaPending: boolean;
  qaKind: string;
  qaResolve: ((v: { kind: string }) => void) | null;
  firstRun: boolean;
  webdriver: boolean;
  ua: string;
  hidden: boolean;
  hostname: string;
  maxTouchPoints: number;
  standalone: boolean;
}

interface SentBatch {
  url: string;
  body: { v: number; p: string; w: string; n: Record<string, number>; a?: Record<string, number> };
}

interface FetchFallbackCall {
  url: unknown;
  init: { method?: string; body?: string; mode?: string; keepalive?: boolean } | undefined;
}

let S: MockState;
let sent: SentBatch[];
let fetchFallbacks: FetchFallbackCall[];
let sendBeaconMode: 'ok' | 'false' | 'throw' | 'missing';
let undoListeners: Array<() => void> = [];

interface StartOpts {
  usage?: 'off' | 'staging' | 'on' | unknown;
  host?: string;
  uid?: string | null | undefined;
  role?: string | null;
  firstRun?: boolean;
  ua?: string;
  webdriver?: boolean;
  hidden?: boolean;
  reviewerUid?: string | null;
  qaPending?: boolean;
  qaKind?: string;
  maxTouchPoints?: number;
  standalone?: boolean;
  androidApp?: boolean;
  sendBeaconMode?: 'ok' | 'false' | 'throw' | 'missing';
  configOk?: boolean;
  configBody?: { usage?: unknown; ads?: unknown };
  configFetchError?: Error;
  configJsonError?: Error;
  queue?: readonly unknown[];
  now?: number;
  seed?: () => void;
}

interface Started {
  mod: typeof import('./tally-rt');
  sink: { push(item: unknown): unknown } | null;
  bootError: unknown;
  sent: SentBatch[];
  fetchFallbacks: FetchFallbackCall[];
  qaResolve: (kind: string) => void;
  hide: () => void;
  show: () => void;
  pagehide: () => void;
}

function installStubs(opts: StartOpts): void {
  Object.defineProperty(navigator, 'userAgent', { value: S.ua, configurable: true });
  Object.defineProperty(navigator, 'webdriver', { value: S.webdriver, configurable: true });
  Object.defineProperty(navigator, 'maxTouchPoints', { value: S.maxTouchPoints, configurable: true });
  Object.defineProperty(navigator, 'standalone', { value: S.standalone, configurable: true });

  if (sendBeaconMode === 'missing') {
    Object.defineProperty(navigator, 'sendBeacon', { value: undefined, configurable: true });
  } else {
    Object.defineProperty(navigator, 'sendBeacon', {
      value: (url: string, body: string) => {
        if (sendBeaconMode === 'false') return false;
        if (sendBeaconMode === 'throw') throw new Error('unsupported');
        sent.push({ url, body: JSON.parse(body) });
        return true;
      },
      configurable: true,
    });
  }

  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(display-mode: standalone)' ? S.standalone : false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }));

  Object.defineProperty(document, 'hidden', { value: S.hidden, configurable: true });

  vi.stubGlobal('location', { hostname: S.hostname, pathname: '/', href: `https://${S.hostname}/` });

  const fetchMock = vi.fn(async (url: unknown, init?: unknown) => {
    if (typeof url === 'string' && url.includes('runtime-config')) {
      if (opts.configFetchError) throw opts.configFetchError;
      const body = opts.configBody ?? { usage: opts.usage ?? 'on' };
      return {
        ok: opts.configOk ?? true,
        json: async () => {
          if (opts.configJsonError) throw opts.configJsonError;
          return body;
        },
      };
    }
    if (typeof url === 'string' && url.includes('tally-why')) return { ok: true, json: async () => why };
    fetchFallbacks.push({ url, init: init as FetchFallbackCall['init'] });
    return { ok: true, status: 200 };
  });
  vi.stubGlobal('fetch', fetchMock);
}

async function start(opts: StartOpts = {}): Promise<Started> {
  localStorage.clear();
  sessionStorage.clear();
  sent = [];
  fetchFallbacks = [];
  sendBeaconMode = opts.sendBeaconMode ?? 'ok';

  S = {
    uid: opts.uid,
    role: opts.role ?? null,
    reviewerUid: opts.reviewerUid ?? null,
    qaPending: opts.qaPending ?? false,
    qaKind: opts.qaKind ?? 'regular',
    qaResolve: null,
    firstRun: opts.firstRun ?? false,
    webdriver: opts.webdriver ?? false,
    ua: opts.ua ?? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120',
    hidden: opts.hidden ?? false,
    hostname: opts.host ?? 'toosterx.com',
    maxTouchPoints: opts.maxTouchPoints ?? 0,
    standalone: opts.standalone ?? false,
  };

  if (opts.androidApp) sessionStorage.setItem('fcb:android-app', '1');

  vi.useFakeTimers();
  vi.setSystemTime(opts.now ?? DEFAULT_NOW);

  installStubs(opts);
  if (opts.seed) opts.seed();

  vi.resetModules();
  vi.doMock('@/data/auth', () => ({
    getLastKnownAuthUid: () => S.uid,
    inspectQaAccount: (_uid: string) => {
      if (S.qaPending) {
        return new Promise<{ kind: string }>((resolve) => {
          S.qaResolve = resolve;
        });
      }
      return Promise.resolve({ kind: S.qaKind });
    },
  }));
  vi.doMock('@/data/reviewer-mode', () => ({
    readReviewerUid: () => S.reviewerUid,
  }));
  vi.doMock('./android-app', () => ({
    isAndroidApp: () => sessionStorage.getItem('fcb:android-app') === '1',
    isIosApp: () => / ToosterXiOS\/\d/.test(navigator.userAgent),
  }));

  const mod = (await import('./tally-rt')) as typeof import('./tally-rt');

  for (const target of [document, window]) {
    const add = target.addEventListener.bind(target);
    vi.spyOn(target, 'addEventListener').mockImplementation((type: string, fn: unknown) => {
      add(type, fn as EventListener);
      undoListeners.push(() => target.removeEventListener(type, fn as EventListener));
    });
  }

  let sink: Started['sink'] = null;
  let bootError: unknown = null;
  try {
    sink = await mod.boot(
      { roleOf: () => S.role, firstRun: () => S.firstRun },
      (opts.queue ?? []) as never,
    );
  } catch (err) {
    bootError = err;
  }

  const hide = (): void => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const show = (): void => {
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const pagehide = (): void => {
    window.dispatchEvent(new Event('pagehide'));
  };

  return {
    mod,
    sink,
    bootError,
    sent,
    fetchFallbacks,
    qaResolve: (kind: string) => {
      if (S.qaResolve) {
        const r = S.qaResolve;
        S.qaPending = false;
        r({ kind });
      }
    },
    hide,
    show,
    pagehide,
  };
}

afterEach(() => {
  vi.useRealTimers();
  // 每次重載模組都會再掛一組監聽；不拆掉的話，前一項測試的統計會混進下一項。
  for (const undo of undoListeners) undo();
  undoListeners = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  try {
    delete (navigator as unknown as { standalone?: boolean }).standalone;
  } catch {
    /* 忽略 */
  }
});

// ── 開關 ──────────────────────────────────────────

describe('開關（usage × 網域）', () => {
  it.each([
    ['off', 'toosterx.com', false, null],
    ['off', STAGING_HOST, false, null],
    ['staging', 'toosterx.com', false, null],
    ['staging', STAGING_HOST, true, `${ENDPOINT}Stg`],
    ['on', 'toosterx.com', true, ENDPOINT],
    ['on', STAGING_HOST, true, `${ENDPOINT}Stg`],
  ] as const)(
    'usage=%s host=%s → 送出=%s 端點=%s',
    async (usage, host, shouldSend, expectedEndpoint) => {
      const started = await start({ usage, host });
      if (!shouldSend) {
        expect(started.bootError).toBeInstanceOf(Error);
        return;
      }
      expect(started.bootError).toBeNull();
      started.sink!.push(['k', Date.now(), 'fl_signup_1']);
      started.hide();
      expect(started.sent).toHaveLength(1);
      expect(started.sent[0]!.url).toBe(expectedEndpoint);
    },
  );

  it('缺 usage 欄位時丟錯並刪除 fcb:usage', async () => {
    const started = await start({
      configBody: {},
      seed: () => {
        localStorage.setItem(DEVICE_KEY, JSON.stringify({ d: '2027-02-09', t: 1 }));
      },
    });
    expect(started.bootError).toBeInstanceOf(Error);
    expect(localStorage.getItem(DEVICE_KEY)).toBeNull();
  });

  it('usage 為壞值時丟錯並刪除 fcb:usage', async () => {
    const started = await start({
      configBody: { usage: 'bogus' },
      seed: () => {
        localStorage.setItem(DEVICE_KEY, JSON.stringify({ d: '2027-02-09', t: 1 }));
      },
    });
    expect(started.bootError).toBeInstanceOf(Error);
    expect(localStorage.getItem(DEVICE_KEY)).toBeNull();
  });

  it('非 200 時丟錯但保留 fcb:usage', async () => {
    const started = await start({
      configOk: false,
      seed: () => {
        localStorage.setItem(DEVICE_KEY, JSON.stringify({ d: '2027-02-09', t: 1 }));
      },
    });
    expect(started.bootError).toBeInstanceOf(Error);
    expect(localStorage.getItem(DEVICE_KEY)).not.toBeNull();
  });

  it('fetch 丟錯時丟錯但保留 fcb:usage', async () => {
    const started = await start({
      configFetchError: new Error('network'),
      seed: () => {
        localStorage.setItem(DEVICE_KEY, JSON.stringify({ d: '2027-02-09', t: 1 }));
      },
    });
    expect(started.bootError).toBeInstanceOf(Error);
    expect(localStorage.getItem(DEVICE_KEY)).not.toBeNull();
  });

  it('JSON 壞掉時丟錯但保留 fcb:usage', async () => {
    const started = await start({
      configJsonError: new Error('bad json'),
      seed: () => {
        localStorage.setItem(DEVICE_KEY, JSON.stringify({ d: '2027-02-09', t: 1 }));
      },
    });
    expect(started.bootError).toBeInstanceOf(Error);
    expect(localStorage.getItem(DEVICE_KEY)).not.toBeNull();
  });

  it('審查標記時丟錯', async () => {
    const started = await start({ reviewerUid: 'rv1' });
    expect(started.bootError).toBeInstanceOf(Error);
  });

  it('webdriver 時丟錯', async () => {
    const started = await start({ webdriver: true });
    expect(started.bootError).toBeInstanceOf(Error);
  });

  it('Lighthouse UA 時丟錯', async () => {
    const started = await start({ ua: 'Mozilla/5.0 Chrome Lighthouse' });
    expect(started.bootError).toBeInstanceOf(Error);
  });
});

// ── 結果分類 ──────────────────────────────────────

describe('結果分類', () => {
  it.each([
    ['ok=true', [undefined, undefined, undefined, true], '_ok'],
    ['ok=false', [undefined, undefined, undefined, false], '_rej'],
    ['success=false', [undefined, undefined, undefined, undefined, false], '_rej'],
    ['cancelled=false', [undefined, undefined, undefined, undefined, undefined, false], '_rej'],
    ['resumed=false', [undefined, undefined, undefined, undefined, undefined, undefined, false], '_rej'],
    ['cancelled=true', [undefined, undefined, undefined, undefined, undefined, true], '_ok'],
  ] as const)('registerForEvent：%s → %s', async (_label, info, suffix) => {
    const started = await start({ uid: null });
    started.sink!.push(['r', Date.now(), 'registerForEvent', [], info]);
    started.hide();
    expect(started.sent).toHaveLength(1);
    expect(started.sent[0]!.body.n).toHaveProperty(`ac_register_for_event${suffix}`, 1);
  });

  it.each([
    ['reviewerDemo', [true]],
    ['deduplicated', [undefined, true]],
    ['deduped', [undefined, undefined, true]],
  ] as const)('%s 時不計', async (_label, prefix) => {
    const started = await start({ uid: null });
    const info = [...prefix, true];
    started.sink!.push(['r', Date.now(), 'registerForEvent', [], info]);
    started.hide();
    expect(started.sent).toHaveLength(0);
  });

  it.each([
    ['OK', '_ok'],
    ['ALREADY_MEMBER', '_ok'],
    ['OTHER', '_rej'],
    ['', '_rej'],
  ] as const)('subgroupInvite.peek status=%s → %s', async (status, suffix) => {
    const started = await start({ uid: null });
    started.sink!.push([
      'r',
      Date.now(),
      'subgroupInvite',
      ['peek'],
      [undefined, undefined, undefined, undefined, undefined, undefined, undefined, status],
    ]);
    started.hide();
    expect(started.sent).toHaveLength(1);
    expect(started.sent[0]!.body.n).toHaveProperty(`ac_subinvite_peek${suffix}`, 1);
  });
});

// ── 錯誤分類 ──────────────────────────────────────

describe('錯誤分類（一般出口）', () => {
  const rejectionCodes = [
    'failed-precondition',
    'permission-denied',
    'already-exists',
    'not-found',
    'invalid-argument',
    'resource-exhausted',
    'out-of-range',
    'unauthenticated',
  ];
  it.each([...rejectionCodes.map((c) => [c, c, '_rej'] as const),
    ...rejectionCodes.map((c) => [`functions/${c}`, `functions/${c}`, '_rej'] as const)])(
    'code=%s → %s',
    async (_label, code, suffix) => {
      const started = await start({ uid: null });
      started.sink!.push([
        'e',
        Date.now(),
        'someAction',
        [],
        [[code, undefined, undefined, undefined], [undefined, undefined]],
      ]);
      started.hide();
      expect(started.sent).toHaveLength(1);
      expect(started.sent[0]!.body.n).toHaveProperty(`ac_some_action${suffix}`, 1);
    },
  );

  it.each([
    'deadline-exceeded',
    'internal',
    'unavailable',
    'aborted',
    'cancelled',
    'unknown',
    undefined,
  ])('code=%s → err', async (code) => {
    const started = await start({ uid: null });
    started.sink!.push([
      'e',
      Date.now(),
      'someAction',
      [],
      [[code, undefined, undefined, undefined], [undefined, undefined]],
    ]);
    started.hide();
    expect(started.sent).toHaveLength(1);
    expect(started.sent[0]!.body.n).toHaveProperty('ac_some_action_err', 1);
    expect(started.sent[0]!.body.n).not.toHaveProperty('ac_some_action_rej');
  });
});

describe('錯誤分類（cpEntry.registerEntry）', () => {
  it('REG_CLOSED → rej 並記 rs_cp_entry_not_open', async () => {
    const started = await start({ uid: null });
    started.sink!.push([
      'e',
      Date.now(),
      'cpEntry',
      ['registerEntry'],
      [[undefined, 'REG_CLOSED', undefined, undefined], [undefined, undefined]],
    ]);
    await vi.advanceTimersByTimeAsync(0); // 原因檔讀完
    started.hide();
    expect(started.sent).toHaveLength(1);
    expect(started.sent[0]!.body.n).toHaveProperty('ac_cp_register_entry_rej', 1);
    expect(started.sent[0]!.body.n).toHaveProperty('rs_cp_entry_not_open', 1);
  });

  it.each([
    'UNKNOWN',
    'INTERNAL',
    'UNKNOWN_FIELD',
    'UNKNOWN_ACTION',
    'MAIN_DB_UNAVAILABLE',
    'HOST_PERMISSION_UNAVAILABLE',
    '',
  ])('reason=%s → err', async (reason) => {
    const started = await start({ uid: null });
    started.sink!.push([
      'e',
      Date.now(),
      'cpEntry',
      ['registerEntry'],
      [[undefined, reason, undefined, undefined], [undefined, undefined]],
    ]);
    started.hide();
    expect(started.sent).toHaveLength(1);
    expect(started.sent[0]!.body.n).toHaveProperty('ac_cp_register_entry_err', 1);
  });
});

describe('錯誤分類（推播）', () => {
  it.each(['timeout', 'internal'])('code=%s → err', async (code) => {
    const started = await start({ uid: null });
    started.sink!.push([
      'e',
      Date.now(),
      'registerWebPushSubscription',
      [],
      [[code, undefined, undefined, undefined], [undefined, undefined]],
    ]);
    started.hide();
    expect(started.sent).toHaveLength(1);
    expect(started.sent[0]!.body.n).toHaveProperty('ac_web_push_on_err', 1);
  });
});

// ── 原因 ──────────────────────────────────────────

describe('被拒原因', () => {
  it('registerForEvent failed-precondition + message PROFILE_INCOMPLETE → rs_signup_profile', async () => {
    const started = await start({ uid: null });
    started.sink!.push([
      'e',
      Date.now(),
      'registerForEvent',
      [],
      [['failed-precondition', undefined, undefined, 'PROFILE_INCOMPLETE'], [undefined, undefined]],
    ]);
    await vi.advanceTimersByTimeAsync(0); // 原因檔讀完
    started.hide();
    expect(started.sent).toHaveLength(1);
    expect(started.sent[0]!.body.n).toHaveProperty('rs_signup_profile', 1);
  });

  it('原因不在白名單 → rs_signup_other', async () => {
    const started = await start({ uid: null });
    started.sink!.push([
      'e',
      Date.now(),
      'registerForEvent',
      [],
      [['failed-precondition', undefined, undefined, 'SOMETHING_ELSE'], [undefined, undefined]],
    ]);
    await vi.advanceTimersByTimeAsync(0); // 原因檔讀完
    started.hide();
    expect(started.sent).toHaveLength(1);
    expect(started.sent[0]!.body.n).toHaveProperty('rs_signup_other', 1);
  });

  it('CONSTRUCTOR 類未知字 → rs_signup_other', async () => {
    const started = await start({ uid: null });
    started.sink!.push([
      'e',
      Date.now(),
      'registerForEvent',
      [],
      [['failed-precondition', undefined, undefined, 'CONSTRUCTOR'], [undefined, undefined]],
    ]);
    await vi.advanceTimersByTimeAsync(0); // 原因檔讀完
    started.hide();
    expect(started.sent).toHaveLength(1);
    expect(started.sent[0]!.body.n).toHaveProperty('rs_signup_other', 1);
  });

  it('原因檔第一次讀不到：不記、不丟錯，下次被拒再讀', async () => {
    const started = await start({ uid: null });
    const reject = ['e', Date.now(), 'registerForEvent', [], [['failed-precondition', undefined, undefined, 'PROFILE_INCOMPLETE'], [undefined, undefined]]] as never;
    vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'));
    started.sink!.push(reject);
    await vi.advanceTimersByTimeAsync(0);
    started.sink!.push(reject);
    await vi.advanceTimersByTimeAsync(0);
    started.hide();
    expect(started.sent[0]!.body.n).toMatchObject({ ac_register_for_event_rej: 2, rs_signup_profile: 1 });
  });

  it('err 不記原因', async () => {
    const started = await start({ uid: null });
    started.sink!.push([
      'e',
      Date.now(),
      'registerForEvent',
      [],
      [['internal', undefined, undefined, 'PROFILE_INCOMPLETE'], [undefined, undefined]],
    ]);
    await vi.advanceTimersByTimeAsync(0); // 原因檔讀完
    started.hide();
    expect(started.sent).toHaveLength(1);
    expect(started.sent[0]!.body.n).toHaveProperty('ac_register_for_event_err', 1);
    const reasons = Object.keys(started.sent[0]!.body.n).filter((k) => k.startsWith('rs_'));
    expect(reasons).toHaveLength(0);
  });
});

// ── 身分 ──────────────────────────────────────────

describe('身分', () => {
  it('uid=undefined → unknown', async () => {
    const started = await start({ uid: undefined });
    started.sink!.push(['k', Date.now(), 'zz_a']);
    started.hide();
    expect(started.sent).toHaveLength(1);
    expect(started.sent[0]!.body.w).toBe('unknown');
  });

  it('uid=null → guest', async () => {
    const started = await start({ uid: null });
    started.sink!.push(['k', Date.now(), 'zz_a']);
    started.hide();
    expect(started.sent).toHaveLength(1);
    expect(started.sent[0]!.body.w).toBe('guest');
  });

  it('登入但 QA 未確認：hide 不送，確認 regular 後 60 秒內送出且身分正確', async () => {
    const started = await start({ uid: 'u1', role: 'user', qaPending: true });
    started.sink!.push(['k', Date.now(), 'zz_a']);
    started.hide();
    expect(started.sent).toHaveLength(0);

    started.qaResolve('regular');
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(started.sent).toHaveLength(1);
    expect(started.sent[0]!.body.w).toBe('member');
  });

  it('qa → 清空、不送、刪 fcb:usage', async () => {
    const started = await start({
      uid: 'u1',
      role: 'user',
      qaPending: true,
      seed: () => {
        localStorage.setItem(DEVICE_KEY, JSON.stringify({ d: '2027-02-09', t: 1 }));
      },
    });
    started.sink!.push(['k', Date.now(), 'zz_a']);
    started.qaResolve('qa');
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(started.sent).toHaveLength(0);
    expect(localStorage.getItem(DEVICE_KEY)).toBeNull();
  });

  it('unknown（讀不到）→ 不送但保留 fcb:usage', async () => {
    const started = await start({
      uid: 'u1',
      role: 'user',
      qaPending: true,
      seed: () => {
        localStorage.setItem(DEVICE_KEY, JSON.stringify({ d: '2027-02-09', t: 1 }));
      },
    });
    started.sink!.push(['k', Date.now(), 'zz_a']);
    started.hide();
    started.qaResolve('unknown');
    await vi.advanceTimersByTimeAsync(60_000);
    started.sink!.push(['k', Date.now(), 'zz_b']);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(started.sent).toHaveLength(0);
    expect(localStorage.getItem(DEVICE_KEY)).not.toBeNull();
  });

  it('角色 null → unknown', async () => {
    const started = await start({ uid: 'u1', role: null });
    started.sink!.push(['k', Date.now(), 'zz_a']);
    await vi.advanceTimersByTimeAsync(0);
    started.hide();
    expect(started.sent).toHaveLength(1);
    expect(started.sent[0]!.body.w).toBe('unknown');
  });

  it.each(['admin', 'super_admin'])('角色 %s → staff', async (role) => {
    const started = await start({ uid: 'u1', role });
    started.sink!.push(['k', Date.now(), 'zz_a']);
    await vi.advanceTimersByTimeAsync(0);
    started.hide();
    expect(started.sent).toHaveLength(1);
    expect(started.sent[0]!.body.w).toBe('staff');
  });

  it.each(['user', 'coach', 'custom_role'])('角色 %s → member', async (role) => {
    const started = await start({ uid: 'u1', role });
    started.sink!.push(['k', Date.now(), 'zz_a']);
    await vi.advanceTimersByTimeAsync(0);
    started.hide();
    expect(started.sent).toHaveLength(1);
    expect(started.sent[0]!.body.w).toBe('member');
  });

  it('guest 變 member 時先送出 guest 那包', async () => {
    const started = await start({ uid: null, role: 'user' });
    started.sink!.push(['k', Date.now(), 'zz_a']);
    await vi.advanceTimersByTimeAsync(0);
    S.uid = 'u1';
    started.sink!.push(['k', Date.now(), 'zz_b']);
    await vi.advanceTimersByTimeAsync(0);
    started.hide();
    expect(started.sent.map(({ body }) => [body.w, body.n])).toEqual([
      ['guest', { zz_a: 1 }],
      ['member', { zz_b: 1 }],
    ]);
  });

  it('登出後（uid 變 null）先前操作仍以 member 送出', async () => {
    const started = await start({ uid: 'u1', role: 'user' });
    started.sink!.push(['k', Date.now(), 'zz_a']);
    await vi.advanceTimersByTimeAsync(0);
    S.uid = null;
    started.hide();
    expect(started.sent).toHaveLength(1);
    expect(started.sent[0]!.body.w).toBe('member');
  });

  it('unknown 期間的事件在身分確定後併入同一包', async () => {
    const started = await start({ uid: 'u1', role: 'user', qaPending: true });
    started.sink!.push(['k', Date.now(), 'zz_a']);
    started.sink!.push(['k', Date.now(), 'zz_b']);
    started.qaResolve('regular');
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(started.sent).toHaveLength(1);
    expect(started.sent[0]!.body.w).toBe('member');
    expect(started.sent[0]!.body.n).toMatchObject({ zz_a: 1, zz_b: 1 });
  });
});

// ── 送出 ──────────────────────────────────────────

describe('送出', () => {
  it('40 種鍵立即送', async () => {
    const started = await start({ uid: null });
    for (let i = 0; i < 40; i++) started.sink!.push(['k', Date.now(), `zz_k${i}`]);
    expect(started.sent).toHaveLength(1);
    expect(Object.keys(started.sent[0]!.body.n)).toHaveLength(40);
  });

  it('60 秒送', async () => {
    const started = await start({ uid: null });
    started.sink!.push(['k', Date.now(), 'zz_a']);
    expect(started.sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(started.sent).toHaveLength(1);
  });

  it('hide 後緊接 pagehide 只送一次', async () => {
    const started = await start({ uid: null });
    started.sink!.push(['k', Date.now(), 'zz_a']);
    started.hide();
    started.pagehide();
    expect(started.sent).toHaveLength(1);
  });

  it.each(['false', 'throw', 'missing'] as const)(
    'sendBeacon %s → fetch keepalive no-cors',
    async (mode) => {
      const started = await start({ uid: null, sendBeaconMode: mode });
      started.sink!.push(['k', Date.now(), 'zz_a']);
      started.hide();
      expect(started.sent).toHaveLength(0);
      expect(started.fetchFallbacks).toHaveLength(1);
      const init = started.fetchFallbacks[0]!.init!;
      expect(init.method).toBe('POST');
      expect(init.mode).toBe('no-cors');
      expect(init.keepalive).toBe(true);
    },
  );

  it('同鍵超過 500 次封頂 500', async () => {
    const started = await start({ uid: null });
    for (let i = 0; i < 600; i++) started.sink!.push(['k', Date.now(), 'zz_a']);
    started.hide();
    expect(started.sent).toHaveLength(1);
    expect(started.sent[0]!.body.n['zz_a']).toBe(500);
  });

  it('包內只有 v、p、w、n', async () => {
    const started = await start({ uid: null });
    started.sink!.push(['k', Date.now(), 'zz_a']);
    started.hide();
    expect(started.sent[0]!.body).toEqual({ v: 1, p: 'web', w: 'guest', n: { zz_a: 1 } });
  });
});

// ── 平台 ──────────────────────────────────────────

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1';

describe('平台', () => {
  it.each<[string, StartOpts, string]>([
    ['LINE', { ua: `${IPHONE} Line/15.0`, standalone: true }, 'line'],
    ['Android App（顯示模式也是 standalone）', { androidApp: true, standalone: true }, 'android'],
    ['iPhone App', { ua: `${IPHONE} ToosterXiOS/1.0` }, 'ios'],
    ['iPad App', { ua: `${MAC} ToosterXiOS/1.0`, maxTouchPoints: 5 }, 'ios'],
    ['桌面捷徑', { ua: IPHONE, standalone: true }, 'pwa'],
    ['iPhone', { ua: IPHONE }, 'web_ios'],
    ['iPad', { ua: MAC, maxTouchPoints: 5 }, 'web_ios'],
    ['Mac 桌面', { ua: MAC }, 'web'],
    ['Windows 桌面', {}, 'web'],
  ])('%s', async (_label, opts, expected) => {
    const { mod } = await start(opts);
    expect(mod.platform()).toBe(expected);
  });
});

// ── 停留 ──────────────────────────────────────────

/** 全部送出的次數加總。 */
function totals(started: Started): Record<string, number> {
  const out: Record<string, number> = {};
  for (const { body } of started.sent) for (const [k, n] of Object.entries(body.n)) out[k] = (out[k] ?? 0) + n;
  return out;
}
const stays = (started: Started): Record<string, number> =>
  Object.fromEntries(Object.entries(totals(started)).filter(([k]) => k.startsWith('st_')));

describe('停留', () => {
  it.each([
    [9_999, 'a'],
    [10_000, 'b'],
    [59_999, 'b'],
    [60_000, 'c'],
  ])('%d 毫秒 → %s', async (ms, bucket) => {
    const started = await start({ uid: null });
    started.sink!.push(['p', Date.now(), '/events/:id']);
    vi.setSystemTime(Date.now() + ms);
    started.hide();
    expect(stays(started)).toEqual({ [`st_events_id_${bucket}`]: 1 });
  });

  it('同一次瀏覽只計一次：切走、關頁、切回、換頁都不重複', async () => {
    const started = await start({ uid: null });
    started.sink!.push(['p', Date.now(), '/']);
    started.hide();
    started.pagehide();
    started.show();
    vi.setSystemTime(Date.now() + 70_000);
    started.sink!.push(['p', Date.now(), '/events/:id']);
    started.pagehide();
    expect(stays(started)).toEqual({ st_home_a: 1, st_events_id_a: 1 });
  });

  it('排隊補算用事件當下的時間，不是接手的時間', async () => {
    const at = DEFAULT_NOW - 15_000;
    const started = await start({ uid: null, queue: [['p', at, '/'], ['p', at + 3_000, '/events/:id']] });
    expect(stays(started)).toEqual({});
    started.hide();
    expect(stays(started)).toEqual({ st_home_a: 1, st_events_id_b: 1 });
  });

  it('對不到的頁面只計瀏覽，不計停留', async () => {
    const started = await start({ uid: null });
    started.sink!.push(['p', Date.now(), 'other']);
    started.hide();
    expect(totals(started)).toMatchObject({ pv_other: 1 });
    expect(stays(started)).toEqual({});
  });

  it('背景開啟的頁面，切到畫面後才開始算', async () => {
    const started = await start({ uid: null, hidden: true });
    started.sink!.push(['p', Date.now(), '/']);
    vi.setSystemTime(Date.now() + 90_000);
    started.show();
    vi.setSystemTime(Date.now() + 5_000);
    started.hide();
    expect(stays(started)).toEqual({ st_home_a: 1 });
  });

  it.each(['/qa-login', '/review-login'])('%s 不計', async (path) => {
    const started = await start({ uid: null });
    started.sink!.push(['p', Date.now(), path]);
    started.hide();
    expect(started.sent).toEqual([]);
  });
});

// ── 裝置與造訪 ────────────────────────────────────

const DAY = 86_400_000;
const stored = (): { f?: string; d: string; t: number } => JSON.parse(localStorage.getItem(DEVICE_KEY)!);
const seedDevice = (value: unknown) => () => localStorage.setItem(DEVICE_KEY, JSON.stringify(value));

/** 換到首頁後送出，回傳裝置與造訪相關的次數。 */
async function visitHome(opts: StartOpts): Promise<Record<string, number>> {
  const started = await start({ uid: null, ...opts });
  started.sink!.push(['p', Date.now(), '/']);
  started.hide();
  const all = totals(started);
  expect(all.pv_home).toBe(1);
  return Object.fromEntries(Object.entries(all).filter(([k]) => /^(dev|ret|visit)/.test(k)));
}

describe('裝置與造訪', () => {
  it('第一次使用本站 → 新裝置，記下首次日', async () => {
    expect(await visitHome({ firstRun: true })).toEqual({ dev_new: 1, dev_day: 1, visit: 1 });
    expect(stored()).toEqual({ f: '2027-02-10', d: '2027-02-10', t: DEFAULT_NOW });
  });

  it('以前用過本站但沒有紀錄 → 既有裝置，不記首次日', async () => {
    expect(await visitHome({ firstRun: false })).toEqual({ dev_existing: 1, dev_day: 1, visit: 1 });
    expect(stored().f).toBeUndefined();
  });

  it.each([
    [29, {}],
    [31, { visit: 1 }],
  ])('同一天隔 %d 分鐘', async (minutes, expected) => {
    expect(await visitHome({ seed: seedDevice({ d: '2027-02-10', t: DEFAULT_NOW - minutes * 60_000 }) })).toEqual(expected);
  });

  it('跨過台北午夜算新的一天', async () => {
    const now = Date.parse('2027-02-10T16:01:00Z');
    expect(await visitHome({ now, seed: seedDevice({ d: '2027-02-10', t: now - 120_000 }) })).toEqual({ dev_day: 1, visit: 1 });
    expect(stored().d).toBe('2027-02-11');
  });

  it.each([
    [1, { ret_1: 1 }],
    [2, {}],
    [7, { ret_7: 1 }],
  ])('首次使用後第 %d 天回來', async (days, extra) => {
    const t = DEFAULT_NOW - DAY;
    const f = new Date(DEFAULT_NOW - days * DAY).toISOString().slice(0, 10);
    expect(await visitHome({ seed: seedDevice({ f, d: '2027-02-09', t }) })).toEqual({ dev_day: 1, visit: 1, ...extra });
    expect(stored().f).toBe(f);
  });

  it('伺服器動作不算活動', async () => {
    const t = DEFAULT_NOW - DAY;
    const started = await start({ uid: null, seed: seedDevice({ d: '2027-02-09', t }) });
    started.sink!.push(['r', Date.now(), 'registerForEvent', [], [undefined, undefined, undefined, true]]);
    started.hide();
    expect(totals(started)).toEqual({ ac_register_for_event_ok: 1 });
    expect(stored().t).toBe(t);
  });

  it('本機寫不進去：不計裝置，頁面照計', async () => {
    const spy = vi.fn(() => {
      throw new Error('quota');
    });
    expect(
      await visitHome({
        firstRun: true,
        seed: () => vi.stubGlobal('localStorage', { getItem: () => null, setItem: spy, removeItem: () => undefined, clear: () => undefined }),
      }),
    ).toEqual({});
    expect(spy).toHaveBeenCalled();
  });

  it.each(['壞掉', 'null', '{"d":1}'])('紀錄內容壞掉（%s）不算新裝置', async (raw) => {
    expect(await visitHome({ firstRun: true, seed: () => localStorage.setItem(DEVICE_KEY, raw) })).toEqual({});
    expect(stored().d).toBe('2027-02-10');
  });
});

describe('伺服器擋下的文字', () => {
  const refused = (name: string, detailsCode: string, action?: string): unknown => (
    ['e', Date.now(), name, [action], [['functions/failed-precondition', undefined, true, '測試文字'], [detailsCode, undefined]]]
  );
  const counts = (started: Started): Record<string, number> => {
    started.hide();
    return Object.fromEntries(Object.entries(started.sent[0]!.body.n).filter(([key]) => key.startsWith('tb_')));
  };

  it('私訊、改訊息、群組與建立俱樂部各記一次；送出的只有鍵名與次數', async () => {
    const started = await start({ uid: null });
    started.sink!.push(refused('sendPrivateMessage', 'CONTENT_BLOCKED'));
    started.sink!.push(refused('editPrivateMessage', 'CONTENT_REVISE'));
    started.sink!.push(refused('pmGroupAction', 'CONTENT_REVISE', 'rename'));
    started.sink!.push(refused('createUserTeam', 'CONTENT_BLOCKED'));
    expect(counts(started)).toEqual({ tb_message: 3, tb_team: 1 });
    expect(JSON.stringify(started.sent)).not.toContain('測試文字');
  });

  it('其他被拒原因、其他動作不記', async () => {
    const started = await start({ uid: null });
    started.sink!.push(refused('sendPrivateMessage', 'RATE_LIMITED'));
    started.sink!.push(refused('registerForEvent', 'CONTENT_BLOCKED'));
    expect(counts(started)).toEqual({});
  });
});

describe('從廣告開團', () => {
  const ON = { uid: 'u1', role: 'user', configBody: { usage: 'on', ads: 'on' } } satisfies StartOpts;
  type Run = Awaited<ReturnType<typeof start>>;
  const put = (run: Run, ...keys: string[]): void => keys.forEach((key) => {
    run.sink!.push([key.startsWith('/') ? 'p' : 'k', Date.now(), key]);
  });
  /** 登入者要先查完是不是測試帳號才會送：先等它查完。 */
  const begin = async (opts: StartOpts): Promise<Run> => {
    const run = await start(opts);
    put(run, 'zz_warm');
    await vi.advanceTimersByTimeAsync(0);
    return run;
  };
  const OPEN = ['ad_m01a_1', 'ad_m01a_2', 'ad_m01a_3'];
  const SAVED = 'wr_event_create_ok';
  /** 送出的全部廣告次數。 */
  const ads = (run: Run): Record<string, number> => {
    run.hide();
    const sum: Record<string, number> = {};
    for (const { body } of run.sent) for (const [key, value] of Object.entries(body.a ?? {})) sum[key] = (sum[key] ?? 0) + value;
    return sum;
  };
  const THREE = { m01a_1: 1, m01a_2: 1, m01a_3: 1 };

  it.each([SAVED, 'wr_event_create_batch_ok'])('四步各一次；%s 再來一次不重複', async (saved) => {
    const run = await begin(ON);
    put(run, ...OPEN, saved, saved, 'ad_end', saved);
    expect(ads(run)).toEqual({ ...THREE, m01a_4: 1 });
  });

  it('只送 v、p、w、n、a；廣告的鍵不進一般次數，也不寫進任何儲存空間', async () => {
    const run = await begin(ON);
    put(run, ...OPEN, SAVED);
    const stored = JSON.stringify([{ ...localStorage }, { ...sessionStorage }]);
    expect(stored).not.toMatch(/m01a|ad_/);
    run.hide();
    expect(run.sent).toHaveLength(1);
    expect(Object.keys(run.sent[0]!.body)).toEqual(['v', 'p', 'w', 'n', 'a']);
    expect(Object.keys(run.sent[0]!.body.n).filter((key) => /ad|m01a/.test(key))).toEqual([]);
    expect(run.sent[0]!.body.n[SAVED]).toBe(1);
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toMatch(/m01a|ad_/);
  });

  it('只有廣告次數也送得出去，n 是空的', async () => {
    const run = await start({ ...ON, uid: null });
    put(run, 'ad_other_1');
    run.hide();
    expect(run.sent[0]!.body).toEqual({ v: 1, p: 'web', w: 'guest', n: {}, a: { other_1: 1 } });
  });

  it('登入回來是新的一頁：從第 2 步接上；同一步重報不重複', async () => {
    const run = await begin(ON);
    put(run, 'ad_m01a_2', 'ad_m01a_2', 'ad_m01a_3', 'ad_m01a_2', SAVED);
    expect(ads(run)).toEqual({ m01a_2: 1, m01a_3: 1, m01a_4: 1 });
  });

  it('進站時是訪客、登入後才開團：兩種身分分開送', async () => {
    const run = await start({ ...ON, uid: null });
    put(run, 'ad_m01a_1');
    S.uid = 'u1';
    put(run, 'ad_m01a_2');
    await vi.advanceTimersByTimeAsync(0);
    put(run, 'ad_m01a_3');
    run.hide();
    expect(run.sent.map(({ body }) => [body.w, body.a])).toEqual([['guest', { m01a_1: 1 }], ['member', { m01a_2: 1, m01a_3: 1 }]]);
  });

  it.each([
    ['關掉表單', ['ad_end']],
    ['換到別頁', ['/activities']],
    ['另外按了「我要開團」', ['fl_create_event_1']],
  ])('%s之後建立的活動不算', async (_name, between) => {
    const run = await begin(ON);
    put(run, ...OPEN, ...between, SAVED);
    expect(ads(run)).toEqual(THREE);
  });

  it('還沒開出表單就建立成功不算', async () => {
    const run = await begin(ON);
    put(run, 'ad_m01a_1', 'ad_m01a_2', SAVED);
    expect(ads(run)).toEqual({ m01a_1: 1, m01a_2: 1 });
  });

  it('一般開團完全沒有 a', async () => {
    const run = await begin(ON);
    put(run, 'fl_create_event_1', 'fl_create_event_2', SAVED);
    run.hide();
    expect(run.sent).toHaveLength(1);
    expect('a' in run.sent[0]!.body).toBe(false);
  });

  it('表單放過台北午夜才送出不算', async () => {
    const run = await begin({ ...ON, now: Date.parse('2027-02-10T15:59:50Z') });
    put(run, ...OPEN);
    vi.setSystemTime(Date.parse('2027-02-10T16:00:01Z'));
    put(run, SAVED);
    expect(ads(run)).toEqual(THREE);
  });

  it('換一則廣告重新開始；同一步最多送 5 次', async () => {
    const run = await begin(ON);
    put(run, ...OPEN, 'ad_other_1', SAVED);
    for (let i = 0; i < 9; i += 1) put(run, 'ad_m01a_1');
    expect(ads(run)).toEqual({ ...THREE, m01a_1: 5, other_1: 1 });
  });

  it.each([
    ['沒有這個欄位', { usage: 'on' }, 'toosterx.com'],
    ['off', { usage: 'on', ads: 'off' }, 'toosterx.com'],
    ['壞值', { usage: 'on', ads: true }, 'toosterx.com'],
    ['正式網域遇到 staging', { usage: 'on', ads: 'staging' }, 'toosterx.com'],
  ])('開關%s：沒有 a，其他次數照送', async (_name, configBody, host) => {
    const run = await begin({ ...ON, configBody, host });
    put(run, ...OPEN, SAVED);
    run.hide();
    expect(run.sent).toHaveLength(1);
    expect('a' in run.sent[0]!.body).toBe(false);
    expect(run.sent[0]!.body.n[SAVED]).toBe(1);
  });

  it('staging 在測試站：送到測試端點', async () => {
    const run = await begin({ ...ON, configBody: { usage: 'on', ads: 'staging' }, host: STAGING_HOST });
    put(run, ...OPEN);
    expect(ads(run)).toEqual(THREE);
    expect(run.sent.map(({ url }) => url)).toEqual([`${ENDPOINT}Stg`]);
  });

  it('統計總開關關著時廣告也不計', async () => {
    const run = await start({ ...ON, configBody: { usage: 'off', ads: 'on' } });
    expect(run.sink).toBeNull();
  });

  it('QA 帳號：連同等待中的廣告次數一起丟掉', async () => {
    const run = await start({ ...ON, qaPending: true });
    put(run, ...OPEN);
    run.qaResolve('qa');
    await vi.advanceTimersByTimeAsync(0);
    put(run, SAVED);
    expect(ads(run)).toEqual({});
    expect(run.sent).toEqual([]);
  });

  it('Android App 照計', async () => {
    const run = await begin({ ...ON, androidApp: true, standalone: true });
    put(run, ...OPEN);
    run.hide();
    expect(run.sent[0]!.body).toMatchObject({ p: 'android', a: THREE });
  });
});
