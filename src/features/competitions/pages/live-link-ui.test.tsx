// 場次直播連結（站長 12-09）：觀眾賽程圖示與彈窗、主辦 ⋮ → 直播連結面板。
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCurrentLocale } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';
import { CpCallError } from '../data/cp-callables';
import type { MatchDoc } from '../data/types';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { taipeiMs } from '../format';
import { ctOrKey, loadCompetitionsDict, useCompetitionsT } from '../i18n';
import { createFakeCpRepo } from '../testing/fake-cp-repo';
import { adultDivision, competition, hostActor, idleActions } from '../testing/screen-fixtures';
import { MatchSchedule } from '../ui/schedule-board';
import type { ScheduleGroup } from '../data/schedule-present';
import type { LiveLink } from '../live-link/platforms';
import HostMatchesPage from './HostMatchesPage';

vi.mock('@/core/open-external', async (orig) => ({ ...(await orig<typeof import('@/core/open-external')>()), openExternal: vi.fn() }));
import { openExternal } from '@/core/open-external';

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
  await loadCompetitionsDict(getCurrentLocale());
});
beforeEach(() => { vi.spyOn(toast, 'show').mockImplementation(() => 1); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.mocked(openExternal).mockClear(); });

const YT: LiveLink = { p: 'youtube', id: 'aqz-KE-bpKQ' };
const DC: LiveLink = { p: 'discord', id: 'demo-cup' };
const XB: LiveLink = { p: 'xbotgo', id: 't16k6j' };

function groups(liveLinks: LiveLink[], mark: string | null = null): ScheduleGroup[] {
  return [{
    divisionId: 'dv_adult',
    days: [{
      key: 'd20270109', label: '1月9日',
      matches: [{
        id: 'mt_1', time: '09:00', venue: 'A 場', homeId: 'en_h', homeName: '海風隊', awayId: 'en_a', awayName: '山貓隊',
        score: null, mark, reason: null, live: false, corrected: false, pk: null, homeLogo: null, awayLogo: null, liveLinks,
      }],
    }],
  }] as ScheduleGroup[];
}

function Board({ links, onOpen, mark = null }: { links: LiveLink[]; onOpen: (id: string) => void; mark?: string | null }) {
  const ct = ctOrKey(useCompetitionsT());
  return <MatchSchedule ct={ct} groups={groups(links, mark)} standings={[]} crests={[]} onOpenMatch={onOpen} />;
}

describe('觀眾賽程：平台圖示與播放彈窗', () => {
  it('沒有連結不畫圖示', () => {
    render(<Board links={[]} onOpen={() => {}} />);
    expect(screen.queryByRole('button', { name: /直播/ })).toBeNull();
  });
  it('已取消的場次不畫圖示', () => {
    render(<Board links={[YT]} mark="cancelled" onOpen={() => {}} />);
    expect(screen.queryByRole('button', { name: /直播/ })).toBeNull();
  });

  it('點 YouTube：彈窗 iframe 用樣板網址、不進單場頁；關閉後 iframe 移除', async () => {
    const onOpen = vi.fn();
    render(<Board links={[YT, DC]} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole('button', { name: '觀看 YouTube 直播' }));
    expect(onOpen).not.toHaveBeenCalled();
    const frame = await waitFor(() => {
      const f = document.querySelector('iframe');
      if (!f) throw new Error('no iframe');
      return f;
    });
    expect(frame.getAttribute('src')).toBe('https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?autoplay=1&mute=1&playsinline=1&rel=0');
    expect(frame.getAttribute('allow')).toContain('autoplay');
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin allow-popups');
    fireEvent.click(screen.getByRole('button', { name: '在 YouTube 開啟' }));
    expect(openExternal).toHaveBeenCalledWith('https://www.youtube.com/watch?v=aqz-KE-bpKQ');
    fireEvent.click(document.querySelector('.ui-modal__close, [aria-label="關閉"]') as HTMLElement);
    await waitFor(() => expect(document.querySelector('iframe')).toBeNull());
  });

  it('點 Discord：不嵌入，給開啟按鈕', async () => {
    render(<Board links={[YT, DC]} onOpen={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: '觀看 Discord 直播' }));
    expect(await screen.findByText('Discord 無法在這裡播放')).toBeTruthy();
    expect(document.querySelector('iframe')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '開啟 Discord' }));
    expect(openExternal).toHaveBeenCalledWith('https://discord.gg/demo-cup');
  });

  it('點 XbotGo：站內 iframe 用短網址樣板、沒有靜音提示', async () => {
    render(<Board links={[YT, DC, XB]} onOpen={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: '觀看 XbotGo 直播' }));
    const frame = await waitFor(() => {
      const f = document.querySelector('iframe');
      if (!f) throw new Error('no iframe');
      return f;
    });
    expect(frame.getAttribute('src')).toBe('https://s.xbotgo.com/j/t16k6j');
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin allow-popups');
    expect(screen.queryByText('已靜音播放，點畫面可開聲音')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '在 XbotGo 開啟' }));
    expect(openExternal).toHaveBeenCalledWith('https://s.xbotgo.com/j/t16k6j');
  });
});

function match(partial: Partial<MatchDoc> & Pick<MatchDoc, 'id' | 'status'>): MatchDoc {
  return {
    divisionId: 'dv_adult', stageId: 'group', groupId: 'A', round: 1, matchNo: 1, label: null, matchKey: null,
    kickoffAt: taipeiMs(2027, 1, 9, 9, 0), venueIdx: 0, venueName: '示範球場',
    home: { teamId: 'en_h', name: '海風隊' }, away: { teamId: 'en_a', name: '山貓隊' }, teamIds: ['en_h', 'en_a'],
    score: { home: 0, away: 0 }, penaltyScore: null, rev: 3, resetRev: 0, lock: { locked: false },
    clockBase: { startedAt: null, pausedSec: 0, running: false, period: 'pre' },
    finishedAt: null, confirmedAt: null, walkoverSide: null, result: null, resultSource: null, updatedAt: null,
    cancelReason: null, cancelledAt: null,
    ...partial,
  };
}

function hostEnv(rows: MatchDoc[], setMatchLive: CpInjectedEnv['actions']['setMatchLive']): CpInjectedEnv {
  return {
    actor: hostActor,
    repo: createFakeCpRepo(),
    actions: { ...idleActions(), setMatchLive },
    now: taipeiMs(2027, 1, 9, 12, 0),
    route: { cid: 'cup' },
    bundle: { competition: competition(), divisions: [adultDivision], entries: [], roster: [], privates: [], staff: { uid: 'uid_host', roles: ['host'] } },
    matches: rows,
  };
}

function openLiveSheet(): void {
  const row = document.querySelector('.cph-mg') as HTMLElement;
  fireEvent.click(within(row).getByRole('button', { name: /^更多 / }));
  fireEvent.click(within(row).getByRole('menuitem', { name: '直播連結' }));
}

function drawHost(env: CpInjectedEnv) {
  return render(<LocationProvider><CpEnvProvider value={env}><HostMatchesPage /></CpEnvProvider></LocationProvider>);
}

describe('主辦：⋮ → 直播連結', () => {
  it('貼網址自動認平台；送出原始網址給後端；成功後關閉', async () => {
    const setMatchLive = vi.fn(async () => ({}));
    drawHost(hostEnv([match({ id: 'mt_1', status: 'scheduled' })], setMatchLive));
    openLiveSheet();
    const input = await screen.findByLabelText('直播網址') as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'https://example.com/x' } });
    expect(await screen.findByText(/認不出這個網址/)).toBeTruthy();
    expect((screen.getByRole('button', { name: '儲存' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.input(input, { target: { value: 'https://youtu.be/aqz-KE-bpKQ' } });
    fireEvent.click(screen.getByRole('button', { name: '＋ 新增連結' }));
    const second = document.getElementById('cp-live-1') as HTMLInputElement;
    fireEvent.input(second, { target: { value: 'https://www.youtube.com/watch?v=4t4AQ15yj1M' } });
    expect(await screen.findByText('YouTube 已經有一個連結')).toBeTruthy();
    fireEvent.input(second, { target: { value: 'https://discord.gg/demo-cup' } });
    fireEvent.click(screen.getByRole('button', { name: '＋ 新增連結' }));
    const third = document.getElementById('cp-live-2') as HTMLInputElement;
    fireEvent.input(third, { target: { value: 'https://s.xbotgo.com/j/t16k6j' } });
    expect(screen.queryByRole('button', { name: '＋ 新增連結' })).toBeNull(); // 三個平台各一欄就滿了
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    await waitFor(() => expect(setMatchLive).toHaveBeenCalledWith({
      cid: 'cup', mtId: 'mt_1', links: ['https://youtu.be/aqz-KE-bpKQ', 'https://discord.gg/demo-cup', 'https://s.xbotgo.com/j/t16k6j'],
    }));
    await waitFor(() => expect(screen.queryByLabelText('直播網址')).toBeNull());
  });

  it('已有連結時回填；清空儲存＝送空陣列；後端拒絕顯示原因、面板留著', async () => {
    const setMatchLive = vi.fn(async () => { throw new CpCallError('LIVE_LINK_NOT_ALLOWED', { field: 'links.0' }); });
    drawHost(hostEnv([match({ id: 'mt_1', status: 'live', live: [YT] })], setMatchLive));
    openLiveSheet();
    const input = await screen.findByLabelText('直播網址') as HTMLInputElement;
    expect(input.value).toBe('https://www.youtube.com/watch?v=aqz-KE-bpKQ');
    fireEvent.input(input, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    await waitFor(() => expect(setMatchLive).toHaveBeenCalledWith({ cid: 'cup', mtId: 'mt_1', links: [] }));
    expect(await screen.findByText('直播連結不合規定')).toBeTruthy();
    expect(screen.getByLabelText('直播網址')).toBeTruthy();
  });

  it('已取消的場次沒有「直播連結」', () => {
    drawHost(hostEnv([match({ id: 'mt_1', status: 'cancelled', cancelReason: '雨天', cancelledAt: 1 })], vi.fn()));
    const row = document.querySelector('.cph-mg') as HTMLElement;
    const more = within(row).queryByRole('button', { name: /^更多 / });
    if (more) {
      fireEvent.click(more);
      expect(within(row).queryByRole('menuitem', { name: '直播連結' })).toBeNull();
    }
  });
});
