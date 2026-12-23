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

function hostEnv(rows: MatchDoc[], setMatchLive: CpInjectedEnv['actions']['setMatchLive'], actions: Partial<CpInjectedEnv['actions']> = {}): CpInjectedEnv {
  return {
    actor: hostActor,
    repo: createFakeCpRepo(),
    actions: { ...idleActions(), setMatchLive, ...actions },
    now: taipeiMs(2027, 1, 9, 12, 0),
    route: { cid: 'cup' },
    bundle: { competition: competition(), divisions: [adultDivision], entries: [], roster: [], privates: [], staff: { uid: 'uid_host', roles: ['host'] } },
    matches: rows,
  };
}

function openMenu(): HTMLElement {
  const row = document.querySelector('.cph-mg') as HTMLElement;
  const more = within(row).queryByRole('button', { name: /^更多 / });
  if (more) fireEvent.click(more);
  return row;
}

function openLiveSheet(): void {
  const row = document.querySelector('.cph-mg') as HTMLElement;
  fireEvent.click(within(row).getByRole('button', { name: /^更多 / }));
  fireEvent.click(within(row).getByRole('menuitem', { name: '直播連結' }));
}

function drawHost(env: CpInjectedEnv) {
  return render(<LocationProvider><CpEnvProvider value={env}><HostMatchesPage /></CpEnvProvider></LocationProvider>);
}

const addInput = (label = '新增直播網址') => screen.getByLabelText(label) as HTMLInputElement;
const paste = (value: string, label?: string) => fireEvent.input(addInput(label), { target: { value } });
const saveButton = () => screen.getByRole('button', { name: '儲存' }) as HTMLButtonElement;
const rowsInSheet = () => document.querySelectorAll('.lvl-ed li');

describe('主辦：⋮ → 直播連結', () => {
  it('貼網址就加入清單；同平台可多筆、重複就地提示；送出帶名稱與 expected', async () => {
    const setMatchLive = vi.fn(async () => ({}));
    drawHost(hostEnv([match({ id: 'mt_1', status: 'scheduled' })], setMatchLive));
    openLiveSheet();
    await screen.findByLabelText('新增直播網址');
    paste('https://example.com/x');
    expect(await screen.findByText(/認不出這個網址/)).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
    paste('https://youtu.be/aqz-KE-bpKQ');
    await waitFor(() => expect(rowsInSheet()).toHaveLength(1));
    expect(addInput().value).toBe('');
    paste('https://www.youtube.com/watch?v=aqz-KE-bpKQ');
    expect(await screen.findByText('這個連結已經加過了')).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
    paste('https://www.youtube.com/watch?v=4t4AQ15yj1M');
    await waitFor(() => expect(rowsInSheet()).toHaveLength(2));
    expect(screen.getByText('2／10')).toBeTruthy();
    fireEvent.input(screen.getByLabelText('名稱 1'), { target: { value: '  主鏡頭  ' } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(setMatchLive).toHaveBeenCalledWith({
      cid: 'cup', mtId: 'mt_1', expected: [],
      links: [{ url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', name: '主鏡頭' }, { url: 'https://www.youtube.com/watch?v=4t4AQ15yj1M' }],
    }));
    await waitFor(() => expect(screen.queryByLabelText('新增直播網址')).toBeNull());
  });

  it('手打不自動加入；按 Enter 加入，沒按直接儲存也會帶上', async () => {
    const setMatchLive = vi.fn(async () => ({}));
    drawHost(hostEnv([match({ id: 'mt_1', status: 'scheduled' })], setMatchLive));
    openLiveSheet();
    await screen.findByLabelText('新增直播網址');
    const typeIn = async (text: string) => {
      for (let i = 1; i <= text.length; i += 1) {
        paste(text.slice(0, i));
        await waitFor(() => expect(addInput().value).toBe(text.slice(0, i)));
      }
    };
    await typeIn('https://discord.gg/abc');
    expect(rowsInSheet()).toHaveLength(0);
    fireEvent.keyDown(addInput(), { key: 'Enter' });
    await waitFor(() => expect(rowsInSheet()).toHaveLength(1));
    await typeIn('https://discord.gg/xyz');
    fireEvent.click(saveButton());
    await waitFor(() => expect(setMatchLive).toHaveBeenCalledWith(expect.objectContaining({
      links: [{ url: 'https://discord.gg/abc' }, { url: 'https://discord.gg/xyz' }],
    })));
  });

  it('回填現有清單當 expected（含名稱）；✕ 移除；後端拒絕顯示原因、面板與輸入留著', async () => {
    const setMatchLive = vi.fn(async () => { throw new CpCallError('BANNED_WORD', { field: 'links.0.name' }); });
    const live: LiveLink[] = [{ ...YT, n: '主鏡頭' }, DC];
    drawHost(hostEnv([match({ id: 'mt_1', status: 'live', live })], setMatchLive));
    openLiveSheet();
    await screen.findByLabelText('新增直播網址');
    expect((screen.getByLabelText('名稱 1') as HTMLInputElement).value).toBe('主鏡頭');
    expect(screen.getByText('youtube.com/watch?v=aqz-KE-bpKQ')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '移除 discord.gg/demo-cup' }));
    await waitFor(() => expect(rowsInSheet()).toHaveLength(1));
    fireEvent.click(saveButton());
    await waitFor(() => expect(setMatchLive).toHaveBeenCalledWith({
      cid: 'cup', mtId: 'mt_1', expected: live, links: [{ url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', name: '主鏡頭' }],
    }));
    expect(await screen.findByText('名稱包含不允許的字詞')).toBeTruthy();
    expect(rowsInSheet()).toHaveLength(1);
    expect((screen.getByLabelText('名稱 1') as HTMLInputElement).value).toBe('主鏡頭');
  });

  it('存成功後再打開，expected 用伺服器回傳的清單', async () => {
    const setMatchLive = vi.fn(async () => ({ mtId: 'mt_1', live: [{ ...YT, n: '清理過' }] }));
    drawHost(hostEnv([match({ id: 'mt_1', status: 'live' })], setMatchLive));
    openLiveSheet();
    await screen.findByLabelText('新增直播網址');
    paste('https://youtu.be/aqz-KE-bpKQ');
    await waitFor(() => expect(rowsInSheet()).toHaveLength(1));
    fireEvent.click(saveButton());
    await waitFor(() => expect(screen.queryByLabelText('新增直播網址')).toBeNull());
    openLiveSheet();
    await screen.findByLabelText('新增直播網址');
    fireEvent.click(saveButton());
    await waitFor(() => expect(setMatchLive).toHaveBeenLastCalledWith(expect.objectContaining({ expected: [{ ...YT, n: '清理過' }] })));
  });

  it('LIVE_CHANGED：顯示訊息、不能再存；關閉後重讀該場，再打開是新的清單', async () => {
    const setMatchLive = vi.fn(async () => { throw new CpCallError('LIVE_CHANGED', {}); });
    const env = hostEnv([match({ id: 'mt_1', status: 'live', live: [YT] })], setMatchLive);
    const getMatch = vi.fn(async () => match({ id: 'mt_1', status: 'live', live: [DC] }));
    env.repo.getMatch = getMatch;
    drawHost(env);
    openLiveSheet();
    await screen.findByLabelText('新增直播網址');
    fireEvent.click(saveButton());
    expect(await screen.findByText('連結剛被更新，請關閉後重新打開')).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
    expect(getMatch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    await waitFor(() => expect(getMatch).toHaveBeenCalledWith('cup', 'mt_1'));
    openLiveSheet();
    expect(await screen.findByText('discord.gg/demo-cup')).toBeTruthy();
    expect(screen.queryByText('youtube.com/watch?v=aqz-KE-bpKQ')).toBeNull();
  });

  it('滿 10 個：輸入欄停用並提示', async () => {
    const live = Array.from({ length: 10 }, (_, i): LiveLink => ({ p: 'youtube', id: `video_0000${i}` }));
    drawHost(hostEnv([match({ id: 'mt_1', status: 'live', live })], vi.fn()));
    openLiveSheet();
    await screen.findByLabelText('新增直播網址');
    expect(addInput().disabled).toBe(true);
    expect(screen.getByText('最多 10 個，移除一個才能再加')).toBeTruthy();
    expect(screen.getByText('10／10')).toBeTruthy();
  });

  it('已取消的場次沒有「直播連結」「精華連結」', () => {
    drawHost(hostEnv([match({ id: 'mt_1', status: 'cancelled', cancelReason: '雨天', cancelledAt: 1 })], vi.fn()));
    const row = openMenu();
    expect(within(row).queryByRole('menuitem', { name: '直播連結' })).toBeNull();
    expect(within(row).queryByRole('menuitem', { name: '精華連結' })).toBeNull();
  });
});

describe('主辦：⋮ → 精華連結', () => {
  const openHl = () => fireEvent.click(within(openMenu()).getByRole('menuitem', { name: '精華連結' }));

  it('整個賽事結束後，非管理員仍有「精華連結」、沒有「直播連結」', async () => {
    const env = hostEnv([match({ id: 'mt_1', status: 'confirmed' })], vi.fn());
    env.bundle = { ...env.bundle!, competition: competition({ endedAt: taipeiMs(2027, 1, 9, 11, 0), endedBy: 'host' }) };
    drawHost(env);
    const row = openMenu();
    expect(within(row).getByRole('menuitem', { name: '精華連結' })).toBeTruthy();
    expect(within(row).queryByRole('menuitem', { name: '直播連結' })).toBeNull();
  });

  it('草稿沒有「精華連結」', () => {
    const env = hostEnv([match({ id: 'mt_1', status: 'scheduled' })], vi.fn());
    env.bundle = { ...env.bundle!, competition: competition({ status: 'draft' }) };
    drawHost(env);
    expect(within(openMenu()).queryByRole('menuitem', { name: '精華連結' })).toBeNull();
  });

  it('只收 YouTube；預設名稱提示；送出帶 expected', async () => {
    const setMatchHighlights = vi.fn(async () => ({}));
    const hl = [{ id: 'aqz-KE-bpKQ', n: '進球' }];
    drawHost(hostEnv([match({ id: 'mt_1', status: 'confirmed', hl })], vi.fn(), { setMatchHighlights }));
    openHl();
    await screen.findByLabelText('新增精華網址');
    paste('https://discord.gg/demo-cup', '新增精華網址');
    expect(await screen.findByText('請貼 YouTube 影片網址')).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
    paste('https://youtu.be/4t4AQ15yj1M', '新增精華網址');
    await waitFor(() => expect(rowsInSheet()).toHaveLength(2));
    expect((screen.getByLabelText('名稱 2') as HTMLInputElement).placeholder).toBe('精華 2（名稱可不填）');
    expect(screen.getByText('2／12')).toBeTruthy();
    fireEvent.click(saveButton());
    await waitFor(() => expect(setMatchHighlights).toHaveBeenCalledWith({
      cid: 'cup', mtId: 'mt_1', expected: hl,
      items: [{ url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', name: '進球' }, { url: 'https://www.youtube.com/watch?v=4t4AQ15yj1M' }],
    }));
  });
});
