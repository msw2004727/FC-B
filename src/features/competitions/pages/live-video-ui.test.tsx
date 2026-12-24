// 多直播與精華回顧的觀眾畫面：數量標記、點開才讀、播放與封面。
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { getCurrentLocale } from '@/i18n/i18n';
import type { AudiencePorts } from '../data/audience';
import type { ScheduleGroup } from '../data/schedule-present';
import { CpEnvProvider } from '../env';
import { ctOrKey, loadCompetitionsDict, useCompetitionsT } from '../i18n';
import type { MatchVideos } from '../live-link/LiveLinks';
import type { LiveLink, SummaryLiveLink } from '../live-link/platforms';
import { liveMatchEnv } from '../testing/p3-public-fixtures';
import { screenEnv } from '../testing/screen-fixtures';
import { MatchSchedule } from '../ui/schedule-board';
import CompetitionDetailPage from './CompetitionDetailPage';
import LiveMatchPage from './LiveMatchPage';

vi.mock('@/core/open-external', async (orig) => ({ ...(await orig<typeof import('@/core/open-external')>()), openExternal: vi.fn() }));
import { openExternal } from '@/core/open-external';

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
  await loadCompetitionsDict(getCurrentLocale());
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.mocked(openExternal).mockClear(); });

const id = (i: number): string => `video_${String(i).padStart(5, '0')}`;
const yt = (n: number): LiveLink[] => Array.from({ length: n }, (_, i) => ({ p: 'youtube' as const, id: id(i), ...(i === 0 ? { n: '主鏡頭' } : {}) }));
const summary = (n: number): SummaryLiveLink[] => [{ p: 'youtube', id: id(0), ...(n > 1 ? { c: n } : {}) }];

interface BoardProps {
  lv?: SummaryLiveLink[];
  hl?: number;
  ended?: boolean;
  read?: (mtId: string) => Promise<MatchVideos | null>;
  onOpen?: (mtId: string) => void;
}

function Board({ lv = [], hl = 0, ended = false, read, onOpen }: BoardProps) {
  const ct = ctOrKey(useCompetitionsT());
  const groups = [{
    divisionId: 'dv',
    days: [{
      key: 'd', label: '1月9日',
      matches: [{
        id: 'mt_1', time: '09:00', venue: 'A 場', homeId: 'h', homeName: '海風隊', awayId: 'a', awayName: '山貓隊',
        score: [2, 1], mark: null, reason: null, live: false, corrected: false, pk: null, homeLogo: null, awayLogo: null,
        liveLinks: lv, highlights: hl, ended,
      }],
    }],
  }] as ScheduleGroup[];
  return <MatchSchedule ct={ct} groups={groups} standings={[]} crests={[]} readMatch={read} onOpenMatch={onOpen} />;
}

const dialog = () => screen.getByRole('dialog');
const frame = () => document.querySelector('iframe');
const items = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.lvl-it'));
const close = () => fireEvent.click(document.querySelector('.ui-modal__close') as HTMLElement);
const chip = () => screen.getByRole('button', { name: /觀看 YouTube/ });

describe('賽程：同平台數量', () => {
  it.each([1, 3, 10])('%i 個：一顆圖示、2 個以上才有數字', (n) => {
    render(<Board lv={summary(n)} />);
    expect(document.querySelectorAll('.lvl-chip')).toHaveLength(1);
    expect(document.querySelector('.lvl-chip__n')?.textContent ?? null).toBe(n > 1 ? String(n) : null);
    expect(chip().getAttribute('aria-label')).toBe(n > 1 ? `觀看 YouTube 直播（${n} 個）` : '觀看 YouTube 直播');
  });

  it('打完的場次朗讀「回放」', () => {
    render(<Board lv={summary(1)} ended />);
    expect(chip().getAttribute('aria-label')).toBe('觀看 YouTube 回放');
    cleanup();
    render(<Board lv={summary(3)} ended />);
    expect(chip().getAttribute('aria-label')).toBe('觀看 YouTube 回放（3 個）');
  });

  it('1 個：直接播放，不讀場次', async () => {
    const read = vi.fn(async () => null);
    render(<Board lv={summary(1)} read={read} />);
    fireEvent.click(chip());
    await waitFor(() => expect(frame()).toBeTruthy());
    expect(frame()!.getAttribute('src')).toContain(`/embed/${id(0)}?autoplay=1&mute=1`);
    expect(read).not.toHaveBeenCalled();
    expect(document.querySelector('.lvl-list')).toBeNull();
  });

  it.each([3, 10])('%i 個：點開讀一次；讀完前沒有播放器；換片換一個播放器；關閉停止', async (n) => {
    let resolve!: (value: MatchVideos) => void;
    const read = vi.fn(() => new Promise<MatchVideos>((r) => { resolve = r; }));
    const onOpen = vi.fn();
    render(<Board lv={summary(n)} read={read} onOpen={onOpen} />);
    expect(read).not.toHaveBeenCalled();
    fireEvent.click(chip());
    expect(onOpen).not.toHaveBeenCalled();
    await waitFor(() => expect(read).toHaveBeenCalledWith('mt_1'));
    expect(dialog().querySelector('.ui-modal__loading')).toBeTruthy();
    expect(frame()).toBeNull();
    resolve({ live: [...yt(n), { p: 'discord', id: 'demo-cup' }] });
    await waitFor(() => expect(frame()).toBeTruthy());
    expect(screen.getByText('YouTube 直播')).toBeTruthy();
    expect(items()).toHaveLength(n);
    expect(items()[2 % n]!.textContent).toContain('直播 3');
    expect(items()[0]!.textContent).toContain('主鏡頭');
    const first = frame()!;
    expect(first.getAttribute('src')).toContain('mute=1');
    expect(first.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin allow-popups');
    fireEvent.click(items()[1]!);
    await waitFor(() => expect(frame()!.getAttribute('src')).toContain(`/embed/${id(1)}?`));
    expect(frame()).not.toBe(first);
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
    expect(items()[1]!.getAttribute('aria-current')).toBe('true');
    expect(items()[1]!.textContent).toContain('播放中');
    fireEvent.click(screen.getByRole('button', { name: '在 YouTube 開啟' }));
    expect(openExternal).toHaveBeenCalledWith(`https://www.youtube.com/watch?v=${id(1)}`);
    expect(read).toHaveBeenCalledTimes(1);
    close();
    await waitFor(() => expect(frame()).toBeNull());
  });

  it('讀取失敗：顯示訊息可重試，不播任何東西', async () => {
    const read = vi.fn<() => Promise<MatchVideos>>().mockRejectedValueOnce(new Error('net')).mockResolvedValue({ live: yt(3) });
    render(<Board lv={summary(3)} read={read} />);
    fireEvent.click(chip());
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(frame()).toBeNull();
    fireEvent.click(within(dialog()).getByRole('button', { name: '重試' }));
    await waitFor(() => expect(frame()).toBeTruthy());
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('Discord 多個：連結清單', async () => {
    const read = vi.fn(async (): Promise<MatchVideos> => ({ live: [{ p: 'discord', id: 'demo-cup', n: '主播頻道' }, { p: 'discord', id: 'other-cup' }] }));
    render(<Board lv={[{ p: 'discord', id: 'demo-cup', c: 2 }]} read={read} />);
    fireEvent.click(screen.getByRole('button', { name: '觀看 Discord 直播（2 個）' }));
    fireEvent.click(await screen.findByRole('button', { name: '開啟 直播 2' }));
    expect(openExternal).toHaveBeenCalledWith('https://discord.gg/other-cup');
    expect(screen.getByText('主播頻道')).toBeTruthy();
    expect(frame()).toBeNull();
  });
});

describe('精華回顧', () => {
  const hl = [{ id: id(1), n: '致勝球' }, { id: id(2) }];
  const hlButton = () => screen.getByRole('button', { name: '精華回顧 2' });

  it('沒有就沒有按鈕', () => {
    render(<Board />);
    expect(screen.queryByRole('button', { name: /精華回顧/ })).toBeNull();
  });

  it('點了才讀；第一支只放封面不自動播；切換後播放；不進單場頁', async () => {
    const read = vi.fn(async (): Promise<MatchVideos> => ({ hl }));
    const onOpen = vi.fn();
    render(<Board hl={2} read={read} onOpen={onOpen} />);
    expect(read).not.toHaveBeenCalled();
    expect(document.querySelector('img[src*="ytimg"]')).toBeNull();
    fireEvent.click(hlButton());
    expect(onOpen).not.toHaveBeenCalled();
    const poster = await screen.findByRole('button', { name: '播放 致勝球' });
    expect(frame()).toBeNull();
    expect(screen.queryByText('播放中')).toBeNull();
    expect(screen.getByText('海風隊 2 : 1 山貓隊')).toBeTruthy();
    expect(items()[1]!.textContent).toContain('精華 2');
    const img = poster.querySelector('img')!;
    expect(img.getAttribute('src')).toBe(`https://i.ytimg.com/vi/${id(1)}/mqdefault.jpg`);
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(img.getAttribute('referrerpolicy')).toBe('no-referrer');
    fireEvent.click(poster);
    await waitFor(() => expect(frame()).toBeTruthy());
    expect(frame()!.getAttribute('src')).toBe(`https://www.youtube-nocookie.com/embed/${id(1)}?autoplay=1&playsinline=1&rel=0`);
    fireEvent.click(items()[1]!);
    await waitFor(() => expect(frame()!.getAttribute('src')).toContain(`/embed/${id(2)}?`));
    close();
    await waitFor(() => expect(frame()).toBeNull());
  });

  it('封面載不到改顯示平台圖示', async () => {
    render(<Board hl={2} read={async () => ({ hl })} />);
    fireEvent.click(hlButton());
    const poster = await screen.findByRole('button', { name: '播放 致勝球' });
    fireEvent.error(poster.querySelector('img')!);
    await waitFor(() => expect(poster.querySelector('img')).toBeNull());
    expect(poster.querySelector('.lvl-cover .lvl-logo')).toBeTruthy();
  });

  it('讀不到場次：可重試', async () => {
    const read = vi.fn<() => Promise<MatchVideos | null>>().mockResolvedValueOnce(null).mockResolvedValue({ hl });
    render(<Board hl={2} read={read} />);
    fireEvent.click(hlButton());
    fireEvent.click(await screen.findByRole('button', { name: '重試' }));
    expect(await screen.findByRole('button', { name: '播放 致勝球' })).toBeTruthy();
  });
});

describe('接線', () => {
  it('賽事詳情頁：點開多直播用 getMatch 讀該場', async () => {
    const env = screenEnv('real-live');
    const schedule = env.schedule!;
    const entry = schedule.summary.find((row) => row.st === 'finished')!;
    env.schedule = { ...schedule, summary: schedule.summary.map((row) => (row === entry ? { ...row, lv: summary(3), hn: 2 } : row)) };
    const getMatch = vi.fn(async () => null);
    env.repo.getMatch = getMatch;
    render(<LocationProvider><CpEnvProvider value={env}><CompetitionDetailPage /></CpEnvProvider></LocationProvider>);
    expect(await screen.findByRole('button', { name: '精華回顧 2' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '觀看 YouTube 回放（3 個）' }));
    await waitFor(() => expect(getMatch).toHaveBeenCalledWith(env.route?.cid ?? 'cup', entry.id));
  });

  it('單場頁：完整清單直接用，有直播數量與精華按鈕', async () => {
    const base = liveMatchEnv('live');
    const ports = base.audience!;
    const watchMatch: AudiencePorts['watchMatch'] = (input, onMatch) => ports.watchMatch(input, (r) => onMatch(
      r.kind === 'ok' ? { kind: 'ok', match: { ...r.match, live: yt(3), hl: [{ id: id(5) }] } } : r,
    ));
    const env = { ...base, audience: { ...ports, watchMatch } };
    render(<LocationProvider><CpEnvProvider value={env}><LiveMatchPage /></CpEnvProvider></LocationProvider>);
    fireEvent.click(await screen.findByRole('button', { name: '觀看 YouTube 直播（3 個）' }));
    await waitFor(() => expect(items()).toHaveLength(3));
    close();
    await waitFor(() => expect(frame()).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: '精華回顧 1' }));
    expect(await screen.findByRole('button', { name: '播放 精華 1' })).toBeTruthy();
    expect(frame()).toBeNull();
  });
});
