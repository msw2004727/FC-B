// 觀眾直播畫面：按鈕位置與條件、三種身分、打開才讀、登入後不自動送出、檢舉後隱藏、主辦開關、錯誤文字。
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCurrentLocale } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';
import { CpCallError } from '../data/cp-callables';
import type { AudiencePorts } from '../data/audience';
import { rememberFanComp, type FanItem, type FanPorts } from '../data/fan-live';
import { CP_REASON_CODES } from '../data/reasons';
import type { ScheduleGroup } from '../data/schedule-present';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { ctOrKey, loadCompetitionsDict, makeCompetitionsT, useCompetitionsT } from '../i18n';
import { fanErrorText } from '../live-link/FanDialog';
import { liveMatchEnv, P3_NOW } from '../testing/p3-public-fixtures';
import { adultDivision, competition, screenEnv } from '../testing/screen-fixtures';
import { MatchSchedule } from '../ui/schedule-board';
import CompetitionDetailPage from './CompetitionDetailPage';
import LiveMatchPage from './LiveMatchPage';

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
  await loadCompetitionsDict(getCurrentLocale());
});
beforeEach(() => { vi.spyOn(toast, 'show').mockImplementation(() => 1); window.localStorage.clear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const HOUR = 3_600_000;
const F1 = 'fan_000000000001';
const F2 = 'fan_000000000002';
const rows: FanItem[] = [
  { f: F1, id: 'video_00001', n: '小豪爸爸', at: P3_NOW },
  { f: F2, id: 'video_00002', n: '阿哲', at: P3_NOW },
];

function fakePorts(over: Partial<FanPorts> = {}): FanPorts {
  return {
    readList: vi.fn(async () => rows),
    readMine: vi.fn(async () => null),
    myName: vi.fn(async () => '山貓隊後援會'),
    repClubIds: vi.fn(async () => []),
    share: vi.fn(async () => ({ f: 'fan_000000000009', id: 'aqz-KE-bpKQ', n: '山貓隊後援會', count: 3 })),
    withdraw: vi.fn(async () => ({ count: 1 })),
    remove: vi.fn(async () => ({ count: 1 })),
    report: vi.fn(async () => ({})),
    setOpen: vi.fn(async () => ({})),
    ...over,
  };
}

interface Who { uid: string | null; role?: string }

function matchEnv(ports: FanPorts, who: Who, opts: { fanLive?: false; status?: string; kickoffAt?: number | null; fan?: number } = {}): CpInjectedEnv {
  const base = liveMatchEnv('live');
  const audience = base.audience!;
  const watchMatch: AudiencePorts['watchMatch'] = (input, onMatch) => audience.watchMatch(input, (r) => onMatch(r.kind === 'ok' ? {
    kind: 'ok',
    match: {
      ...r.match,
      ...(opts.status ? { status: opts.status as typeof r.match.status } : {}),
      ...(opts.kickoffAt !== undefined ? { kickoffAt: opts.kickoffAt } : {}),
      ...(opts.fan ? { fan: opts.fan } : {}),
    },
  } : r));
  const doc = { ...competition(), ...(opts.fanLive === false ? { fanLive: false as const } : {}) };
  return {
    ...base,
    actor: { ...base.actor, uid: who.uid, role: who.role ?? 'user', repClubs: [] },
    audience: { ...audience, watchMatch },
    repo: { ...base.repo, getCompetition: vi.fn(async () => doc), getStaff: vi.fn(async () => null) },
    fan: ports,
    signIn: vi.fn(async () => {}),
  };
}

function open(env: CpInjectedEnv) {
  return render(<LocationProvider><CpEnvProvider value={env}><LiveMatchPage /></CpEnvProvider></LocationProvider>);
}

const fanButton = () => screen.queryByRole('button', { name: /^(觀眾直播|分享直播)/ });
const dialog = () => screen.getByRole('dialog');

async function openDialog(env: CpInjectedEnv) {
  open(env);
  fireEvent.click(await screen.findByRole('button', { name: /^(觀眾直播|分享直播)/ }));
  await waitFor(() => expect(within(dialog()).getByText('阿哲')).toBeTruthy());
}

describe('單場頁按鈕', () => {
  it('沒打開不讀清單；打開讀一次', async () => {
    const ports = fakePorts();
    open(matchEnv(ports, { uid: null }));
    await screen.findByRole('button', { name: '分享直播' });
    expect(ports.readList).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '分享直播' }));
    await waitFor(() => expect(within(dialog()).getByText('阿哲')).toBeTruthy());
    expect(ports.readList).toHaveBeenCalledTimes(1);
    expect(ports.readMine).not.toHaveBeenCalled();
  });

  it.each([
    ['主辦關閉', { fanLive: false as const, fan: 2 }],
    ['場次取消', { status: 'cancelled', fan: 2 }],
  ])('%s：不顯示', async (_label, opts) => {
    const env = matchEnv(fakePorts(), { uid: 'uid_member' }, opts);
    open(env);
    await waitFor(() => expect(document.querySelector('.cps-vh')).toBeTruthy());
    await new Promise((r) => setTimeout(r, 20));
    expect(fanButton()).toBeNull();
  });

  it.each([
    ['沒有開賽時間', null],
    ['開賽前很久', P3_NOW + 60 * 24 * HOUR],
    ['結束很久', P3_NOW - 400 * 24 * HOUR],
  ])('%s：按鈕與分享鈕都在', async (_label, kickoffAt) => {
    await openDialog(matchEnv(fakePorts(), { uid: 'uid_member' }, { kickoffAt }));
    expect(within(dialog()).getByRole('button', { name: '分享我的直播' })).toBeTruthy();
  });

  it('直接開網址只讀一次賽事文件；詳情頁剛讀過就不再讀；主辦關閉照樣隱藏；場次取消不讀', async () => {
    const direct = matchEnv(fakePorts(), { uid: null });
    open(direct);
    await screen.findByRole('button', { name: '分享直播' });
    expect(direct.repo.getCompetition).toHaveBeenCalledTimes(1);
    cleanup();

    for (const closed of [false, true]) {
      const env = matchEnv(fakePorts(), { uid: null });
      rememberFanComp(env.repo, { ...competition(), ...(closed ? { fanLive: false as const } : {}) });
      open(env);
      await waitFor(() => expect(document.querySelector('.cps-vh')).toBeTruthy());
      await new Promise((r) => setTimeout(r, 20));
      expect(fanButton() != null).toBe(!closed);
      expect(env.repo.getCompetition).not.toHaveBeenCalled();
      cleanup();
    }

    const cancelled = matchEnv(fakePorts(), { uid: null }, { status: 'cancelled' });
    open(cancelled);
    await waitFor(() => expect(document.querySelector('.cps-vh')).toBeTruthy());
    expect(cancelled.repo.getCompetition).not.toHaveBeenCalled();
  });
});

describe('三種身分看到的按鈕', () => {
  it('訪客：沒有移除與檢舉；按分享只走登入、不送出', async () => {
    const ports = fakePorts();
    const env = matchEnv(ports, { uid: null });
    await openDialog(env);
    expect(within(dialog()).queryByRole('button', { name: /移除|檢舉/ })).toBeNull();
    fireEvent.click(within(dialog()).getByRole('button', { name: '分享我的直播' }));
    await waitFor(() => expect(env.signIn).toHaveBeenCalledTimes(1));
    expect(ports.share).not.toHaveBeenCalled();
    expect(within(dialog()).queryByLabelText('YouTube 直播網址')).toBeNull();
  });

  it('會員：自己那筆移除、別人的檢舉', async () => {
    await openDialog(matchEnv(fakePorts({ readMine: vi.fn(async () => F1) }), { uid: 'uid_member' }));
    expect(within(dialog()).getByRole('button', { name: '移除 小豪爸爸 的直播' })).toBeTruthy();
    expect(within(dialog()).getByRole('button', { name: '檢舉 阿哲 的直播' })).toBeTruthy();
    expect(within(dialog()).queryByRole('button', { name: '移除 阿哲 的直播' })).toBeNull();
    expect(within(dialog()).getByRole('button', { name: '更換我的直播' })).toBeTruthy();
  });

  it('管理員：每一筆都能移除', async () => {
    await openDialog(matchEnv(fakePorts(), { uid: 'uid_admin', role: 'admin' }));
    expect(within(dialog()).getAllByRole('button', { name: /^移除 / })).toHaveLength(2);
    expect(within(dialog()).queryByRole('button', { name: /檢舉/ })).toBeNull();
  });
});

describe('分享與檢舉', () => {
  it('網址即時檢查；寫明公開暱稱與時間與拍攝提醒；送出後回清單', async () => {
    const ports = fakePorts();
    await openDialog(matchEnv(ports, { uid: 'uid_member' }));
    fireEvent.click(within(dialog()).getByRole('button', { name: '分享我的直播' }));
    const input = within(dialog()).getByLabelText('YouTube 直播網址');
    expect(await screen.findByText('大家會看到你的暱稱「山貓隊後援會」和分享時間。')).toBeTruthy();
    expect(screen.getByText('請勿拍攝未經同意的兒少特寫。')).toBeTruthy();
    const send = () => within(dialog()).getByRole('button', { name: '分享' }) as HTMLButtonElement;
    expect(send().disabled).toBe(true);
    fireEvent.input(input, { target: { value: 'https://example.com/x' } });
    expect(screen.getByRole('alert').textContent).toBe('請貼 YouTube 影片網址');
    fireEvent.input(input, { target: { value: 'https://youtube.com/live/aqz-KE-bpKQ' } });
    fireEvent.click(send());
    await waitFor(() => expect(within(dialog()).getAllByText('山貓隊後援會').length).toBeGreaterThan(0), { timeout: 3000 });
    expect(ports.share).toHaveBeenCalledWith({ cid: 'cup', mtId: 'mt1', url: 'https://youtube.com/live/aqz-KE-bpKQ' });
    expect(ports.readList).toHaveBeenCalledTimes(1);
  });

  it('檢舉送出後那筆在這台裝置隱藏', async () => {
    const ports = fakePorts();
    const env = matchEnv(ports, { uid: 'uid_member' });
    await openDialog(env);
    fireEvent.click(within(dialog()).getByRole('button', { name: '檢舉 阿哲 的直播' }));
    fireEvent.click(within(dialog()).getByRole('button', { name: '送出檢舉' }));
    await waitFor(() => expect(within(dialog()).queryByText('阿哲')).toBeNull(), { timeout: 3000 });
    expect(ports.report).toHaveBeenCalledWith({ cid: 'cup', mtId: 'mt1', f: F2, reason: 'inappropriate' });
    cleanup();
    open(env);
    fireEvent.click(await screen.findByRole('button', { name: /^(觀眾直播|分享直播)/ }));
    await waitFor(() => expect(within(dialog()).getAllByText('小豪爸爸').length).toBeGreaterThan(0));
    expect(within(dialog()).queryByText('阿哲')).toBeNull();
  });

  it('沒有人分享：空狀態；讀取失敗可重試', async () => {
    const readList = vi.fn<FanPorts['readList']>().mockRejectedValueOnce(new Error('offline')).mockResolvedValue([]);
    open(matchEnv(fakePorts({ readList }), { uid: 'uid_member' }));
    fireEvent.click(await screen.findByRole('button', { name: '分享直播' }));
    fireEvent.click(await screen.findByRole('button', { name: '重試' }));
    expect(await screen.findByText('還沒有人分享直播')).toBeTruthy();
    expect(within(dialog()).getByRole('button', { name: '分享我的直播' })).toBeTruthy();
  });
});

describe('賽程列', () => {
  function Board({ fans, mark = null, hl = 0 }: { fans?: number; mark?: string | null; hl?: number }) {
    const ct = ctOrKey(useCompetitionsT());
    const groups = [{
      divisionId: 'dv',
      days: [{
        key: 'd', label: '1月9日',
        matches: [{
          id: 'mt_1', time: '09:00', venue: 'A 場', homeId: 'h', homeName: '海風隊', awayId: 'a', awayName: '山貓隊',
          score: null, mark, reason: null, live: false, corrected: false, pk: null, homeLogo: null, awayLogo: null,
          highlights: hl, ...(fans ? { fans } : {}),
        }],
      }],
    }] as ScheduleGroup[];
    return <MatchSchedule ct={ct} groups={groups} standings={[]} crests={[]} fan={{ counts: {}, open: () => {} }} />;
  }
  const labels = () => Array.from(document.querySelectorAll('.lvl-hl')).map((el) => el.textContent);

  it('觀眾直播在精華回顧左邊並排', () => {
    render(<Board fans={3} hl={4} />);
    expect(labels()).toEqual(['觀眾直播 3', '精華回顧 4']);
    expect(document.querySelector('.lvl-row')).toBeTruthy();
  });

  it('取消的場次不顯示；沒有人分享、沒有開賽時間照樣顯示', () => {
    render(<Board fans={3} mark="cancelled" />);
    expect(labels()).toEqual([]);
    cleanup();
    render(<Board />);
    expect(labels()).toEqual(['分享直播']);
  });
});

describe('詳情頁賽程列表', () => {
  it('已結束的賽事照樣有按鈕；只靠摘要畫，不讀清單、歸屬、場次或賽事文件', async () => {
    const base = screenEnv('real-host-matches');
    const ports = fakePorts();
    const spies = { getCompetition: vi.fn(async () => null), getMatch: vi.fn(async () => null) };
    const row = (id: string, fn?: number) => ({
      id, dv: adultDivision.dvId, r: 1, no: null, k: P3_NOW - 30 * 24 * HOUR, v: null,
      h: { id: `${id}h`, n: '海風隊' }, a: { id: `${id}a`, n: '山貓隊' }, s: [1, 0] as [number, number], st: 'confirmed', wo: null, ...(fn ? { fn } : {}),
    });
    const env: CpInjectedEnv = {
      ...base,
      fan: ports,
      repo: { ...base.repo, ...spies },
      bundle: {
        competition: competition({ endedAt: P3_NOW - 29 * 24 * HOUR, endedBy: 'host' }),
        divisions: [adultDivision], entries: [], roster: [], privates: [], staff: null,
      },
      schedule: { summary: [row('mt_a'), row('mt_b', 2)], standings: [] },
    };
    render(<LocationProvider><CpEnvProvider value={env}><CompetitionDetailPage /></CpEnvProvider></LocationProvider>);
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^(觀眾直播|分享直播)/ }).map((el) => el.textContent)).toEqual(['分享直播', '觀眾直播 2']));
    await new Promise((r) => setTimeout(r, 20));
    for (const spy of [ports.readList, ports.readMine, ports.repClubIds, spies.getCompetition, spies.getMatch]) expect(spy).not.toHaveBeenCalled();
  });
});

describe('錯誤碼文字', () => {
  it('每個錯誤碼都有自己的句子；時段帶起訖時間；偶發內部錯誤用通用句', async () => {
    const ct = makeCompetitionsT(await loadCompetitionsDict('zh-TW'));
    const text = (reason: string, params: Record<string, unknown> = {}) => fanErrorText(ct, new CpCallError(reason, params));
    const generic = '操作失敗，請稍後再試';
    const codes = [
      'LIVE_LINK_NOT_ALLOWED', 'FAN_LIVE_DISABLED', 'ACCOUNT_UNAVAILABLE', 'COMPETITION_CLOSED', 'FAN_LIVE_OFF', 'MATCH_STATE',
      'FAN_LIVE_NO_KICKOFF', 'FAN_LIVE_TOO_EARLY', 'FAN_LIVE_TOO_LATE', 'FAN_LIVE_BLOCKED', 'FAN_LIVE_SELF_REPORT', 'COMPETITION_DELETING',
      'FAN_LIVE_EDIT_LIMIT', 'FAN_LIVE_DAILY_LIMIT', 'FAN_LIVE_TOO_FAST', 'FAN_LIVE_FULL', 'REPORT_RATE_LIMITED', 'FAN_LIVE_DUP', 'COMPETITION_NOT_FOUND',
      'MATCH_NOT_FOUND', 'FAN_LIVE_NOT_FOUND', 'NOT_HOST', 'MAIN_DB_UNAVAILABLE',
    ];
    for (const code of codes) {
      expect(CP_REASON_CODES, code).toContain(code);
      const shown = text(code, { from: P3_NOW, to: P3_NOW + HOUR, max: 5, retryAfterSec: 12, scope: 'match' });
      expect(shown, code).not.toBe(generic);
      expect(shown, code).not.toMatch(/[{}]|FAN_LIVE/);
    }
    expect(text('FAN_LIVE_TOO_EARLY', { from: P3_NOW, to: P3_NOW + HOUR })).toContain('01/09 12:00～01/09 13:00');
    expect(text('FAN_LIVE_DAILY_LIMIT', { max: 30 })).toBe('24 小時內最多分享 30 場，請晚點再試');
    expect(text('FAN_LIVE_BLOCKED', { scope: 'competition' })).toBe('你在這場賽事不能再分享直播');
    expect(text('INTERNAL')).toBe(generic);
  });
});
