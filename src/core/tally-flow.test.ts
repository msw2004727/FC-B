import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { TallySink } from './tally';

// 使用次數統計的流程計次（延後檔 tally-rt.ts）：順序、重複、時限、離站前後銜接。
let reviewer: string | null = null;
vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => null, inspectQaAccount: async () => ({ kind: 'regular' }) }));
vi.mock('@/data/reviewer-mode', () => ({ readReviewerUid: () => reviewer }));

const FLOW = 'fcb:flow';
const T0 = Date.parse('2026-12-22T04:00:00Z');
let sent: Record<string, number>;
let usage: unknown;

async function open(): Promise<TallySink> {
  vi.resetModules();
  const { boot } = await import('./tally-rt');
  return boot({ roleOf: () => 'user', firstRun: () => false }, []);
}
const out = (): Record<string, number> => {
  dispatchEvent(new Event('pagehide'));
  return sent;
};
const flows = (): Record<string, number> => Object.fromEntries(Object.entries(out()).filter(([key]) => /^f[lx]_/.test(key)));
/** 伺服器回應欄位的順序同 tallyCall；[8]＝waitlisted。 */
const reply = (deduplicated: boolean, waitlisted?: unknown): unknown[] => {
  const info = Array<unknown>(9).fill(undefined);
  info[1] = deduplicated;
  info[8] = waitlisted;
  return info;
};

beforeEach(() => {
  reviewer = null;
  usage = 'on';
  sent = {};
  localStorage.clear();
  sessionStorage.clear();
  vi.useFakeTimers({ now: T0 });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ usage }) })));
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  Object.defineProperty(navigator, 'webdriver', { value: false, configurable: true });
  Object.defineProperty(navigator, 'sendBeacon', {
    configurable: true,
    value: (_url: string, body: string) => {
      for (const [key, n] of Object.entries((JSON.parse(body) as { n: Record<string, number> }).n)) sent[key] = (sent[key] ?? 0) + n;
      return true;
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('八個流程走完一遍', () => {
  const page = (path: string) => ['p', T0, path] as const;
  const key = (name: string) => ['k', T0, name] as const;
  const call = (fn: string, action?: string) => ['r', T0, fn, action ? [action] : [], reply(false)] as const;
  it.each([
    ['signup', 4, [page('/events/:id'), key('fl_signup_2'), key('fl_signup_3'), call('registerForEvent')]],
    ['cancel', 3, [key('fl_cancel_1'), key('fl_cancel_2'), call('cancelRegistration')]],
    ['login', 4, [key('fl_login_1'), key('fl_login_2'), key('fl_login_3'), key('wr_profile_first_ok')]],
    ['autologin', 2, [key('fl_autologin_1'), key('fl_login_2')]],
    ['create_event', 5, [key('fl_create_event_1'), key('fl_create_event_2'), key('fl_create_event_3'), key('fl_create_event_4'), key('wr_event_create_ok')]],
    ['join_club', 3, [page('/teams/:id'), key('fl_join_club_2'), key('fl_join_club_3')]],
    ['cp_entry', 5, [page('/competitions/:cid'), key('fl_cp_entry_2'), key('fl_cp_entry_3'), key('fl_cp_entry_4'), call('cpEntry', 'registerEntry')]],
    ['cp_create', 4, [page('/competitions/manage'), key('fl_cp_create_2'), call('cpHost', 'create'), call('cpHost', 'publish')]],
    ['checkin', 4, [page('/checkin'), key('fl_checkin_2'), key('fl_checkin_3'), key('wr_attendance_save_ok')]],
  ] as const)('%s 共 %i 步，各計一次', async (id, steps, items) => {
    const sink = await open();
    for (const item of items) sink.push(item as never);
    expect(flows()).toEqual(Object.fromEntries(Array.from({ length: steps }, (_, i) => [`fl_${id}_${i + 1}`, 1])));
  });
});

describe('順序與重複', () => {
  it('重複與亂序不計；重複送出算到達但不計動作次數', async () => {
    const sink = await open();
    sink.push(['k', T0, 'fl_signup_3']);
    sink.push(['p', T0, '/events/:id']);
    sink.push(['p', T0, '/events/:id']);
    sink.push(['k', T0, 'fl_signup_2']);
    sink.push(['k', T0, 'fl_signup_2']);
    sink.push(['k', T0, 'fl_signup_3']);
    sink.push(['r', T0, 'registerForEvent', [], reply(true)]);
    const n = out();
    expect([1, 2, 3, 4].map((i) => n[`fl_signup_${i}`])).toEqual([1, 1, 1, 1]);
    expect(n).not.toHaveProperty('ac_register_for_event_ok');
    expect(n.pv_events_id).toBe(2);
  });

  it('伺服器拒絕不算到達', async () => {
    const sink = await open();
    sink.push(['k', T0, 'fl_cancel_1']);
    sink.push(['k', T0, 'fl_cancel_2']);
    sink.push(['r', T0, 'cancelRegistration', [], [undefined, undefined, undefined, false]]);
    sink.push(['e', T0, 'cancelRegistration', [], [['internal'], []]]);
    expect(flows()).toEqual({ fl_cancel_1: 1, fl_cancel_2: 1 });
  });
});

describe('候補標記', () => {
  const signup = (sink: TallySink): void => {
    sink.push(['p', T0, '/events/:id']);
    sink.push(['k', T0, 'fl_signup_2']);
    sink.push(['k', T0, 'fl_signup_3']);
  };
  it('活動報名走到第 4 步而且是候補才記', async () => {
    const sink = await open();
    signup(sink);
    sink.push(['r', T0, 'registerForEvent', [], reply(false, 1)]);
    const n = flows();
    expect(n.fl_signup_4).toBe(1);
    expect(n.fx_signup_waitlist).toBe(1);
  });
  it('正取（0）不記；沒走到第 4 步不記；已走過第 4 步不再記', async () => {
    const sink = await open();
    sink.push(['r', T0, 'registerForEvent', [], reply(false, 1)]);
    signup(sink);
    sink.push(['r', T0, 'registerForEvent', [], reply(false, 0)]);
    sink.push(['r', T0, 'registerForEvent', [], reply(false, 1)]);
    const n = flows();
    expect(n.fl_signup_4).toBe(1);
    expect(n).not.toHaveProperty('fx_signup_waitlist');
  });
  it('其他流程推進、回應剛好有候補欄位時不記', async () => {
    const sink = await open();
    sink.push(['k', T0, 'fl_cancel_1']);
    sink.push(['k', T0, 'fl_cancel_2']);
    sink.push(['r', T0, 'cancelRegistration', [], reply(false, 3)]);
    const n = flows();
    expect(n.fl_cancel_3).toBe(1);
    expect(n).not.toHaveProperty('fx_signup_waitlist');
  });
});

describe('登入', () => {
  it('第 1 步一計到就馬上送出，不等離站', async () => {
    const sink = await open();
    sink.push(['k', T0, 'fl_autologin_1']);
    expect(sent).toEqual({ fl_autologin_1: 1 });
    sink.push(['k', T0, 'fl_login_1']);
    expect(sent).toEqual({ fl_autologin_1: 1, fl_login_1: 1 });
  });
  it.each([['fl_autologin_1', 'fl_autologin_2'], ['fl_login_1', 'fl_login_2']])('%s 離站再回來 → %s', async (first, second) => {
    (await open()).push(['k', T0, first]);
    out();
    sent = {};
    (await open()).push(['k', T0 + 90_000, 'fl_login_2']);
    expect(flows()).toEqual({ [second]: 1 });
  });
  it('自動登入失敗後改按手動：第 2 步算手動', async () => {
    const sink = await open();
    sink.push(['k', T0, 'fl_autologin_1']);
    sink.push(['k', T0, 'fx_login_failed']);
    sink.push(['k', T0, 'fl_login_1']);
    sink.push(['k', T0, 'fl_login_2']);
    expect(flows()).toEqual({ fl_autologin_1: 1, fx_login_failed: 1, fl_login_1: 1, fl_login_2: 1 });
  });
  it('沒有第 1 步紀錄的回站不猜', async () => {
    (await open()).push(['k', T0, 'fl_login_2']);
    expect(flows()).toEqual({});
  });
});

describe('時限', () => {
  it('滿 30 分鐘沒動作就重新開始', async () => {
    const sink = await open();
    sink.push(['p', T0, '/teams/:id']);
    sink.push(['k', T0 + 1_800_000, 'fl_join_club_2']);
    expect(flows()).toEqual({ fl_join_club_1: 1 });
  });
  it('中間有任何動作就接續', async () => {
    const sink = await open();
    sink.push(['p', T0, '/teams/:id']);
    sink.push(['p', T0 + 1_200_000, '/teams']);
    sink.push(['k', T0 + 2_400_000, 'fl_join_club_2']);
    expect(flows()).toEqual({ fl_join_club_1: 1, fl_join_club_2: 1 });
  });
  it('中間的動作在重新整理後也記得', async () => {
    let sink = await open();
    sink.push(['p', T0, '/teams/:id']);
    vi.setSystemTime(T0 + 1_200_000);
    sink.push(['k', T0 + 1_200_000, 'pv_teams']);
    out();
    sink = await open();
    sink.push(['k', T0 + 2_400_000, 'fl_join_club_2']);
    expect(flows()).toEqual({ fl_join_club_1: 1, fl_join_club_2: 1 });
  });
  it('停在同一頁很久才切出去再回來：離開與回來都算動作', async () => {
    const hide = (hidden: boolean): void => {
      Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    const sink = await open();
    sink.push(['p', T0, '/teams/:id']);
    vi.setSystemTime(T0 + 1_500_000);
    hide(true);
    vi.setSystemTime(T0 + 2_100_000);
    hide(false);
    vi.setSystemTime(T0 + 3_600_000);
    sink.push(['k', T0 + 3_600_000, 'fl_join_club_2']);
    expect(flows()).toEqual({ fl_join_club_1: 1, fl_join_club_2: 1 });
  });
  it('跨過台北午夜重新開始', async () => {
    const night = Date.parse('2026-12-22T15:59:00Z');
    const sink = await open();
    sink.push(['p', night, '/teams/:id']);
    sink.push(['k', night + 120_000, 'fl_join_club_2']);
    expect(flows()).toEqual({ fl_join_club_1: 1 });
  });
});

describe('本機紀錄', () => {
  it('只有流程名、步數、時間與登入種類', async () => {
    const sink = await open();
    sink.push(['k', T0, 'fl_login_1']);
    sink.push(['p', T0 + 5, '/events/:id']);
    expect(JSON.parse(sessionStorage.getItem(FLOW)!)).toEqual({ t: T0 + 5, l: 'login', login: 1, signup: 1 });
  });
  it('開關關著：不寫，已有的刪掉', async () => {
    usage = 'off';
    sessionStorage.setItem(FLOW, '{"t":1}');
    await expect(open()).rejects.toThrow('off');
    expect(sessionStorage.getItem(FLOW)).toBeNull();
    expect(localStorage.getItem('fcb:usage')).toBeNull();
  });
  it('中途變成審查帳號：刪掉後不再寫回', async () => {
    const sink = await open();
    sink.push(['p', T0, '/events/:id']);
    expect(sessionStorage.getItem(FLOW)).not.toBeNull();
    reviewer = 'reviewer';
    sink.push(['k', T0, 'fl_signup_2']);
    out();
    expect(sessionStorage.getItem(FLOW)).toBeNull();
  });
  it('審查帳號只是離開畫面、沒有新的次數：也不寫', async () => {
    const sink = await open();
    reviewer = 'reviewer';
    sink.push(['p', T0, '/review-login']);
    out();
    expect(sessionStorage.getItem(FLOW)).toBeNull();
  });
  it('存不了就只記在記憶體', async () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    const sink = await open();
    sink.push(['p', T0, '/teams/:id']);
    sink.push(['k', T0, 'fl_join_club_2']);
    expect(flows()).toEqual({ fl_join_club_1: 1, fl_join_club_2: 1 });
    spy.mockRestore();
  });
});
