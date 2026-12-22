// @vitest-environment jsdom
// 活動頁籤一張清單（站長 12-22）：讀取時機、筆數、角標、點擊去向、讀不到時的退回。
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatTaipei, taipeiStartOfDay } from '@/core/taipei-time';
import type { EventDoc } from '@/features/events/data/types';
import { loadClubCompDocs } from '../../data/club-activities';
import { TeamDetailV2Header, type TeamDetailV2HeaderProps, type V2TabKey } from './TeamDetailV2Header';
import { TeamDetailV2Panels, type TeamDetailV2PanelsProps } from './TeamDetailV2Panels';
import { useClubCompRows } from './use-club-comp-rows';

vi.mock('./LegacyTeamMembersCard', () => ({ LegacyTeamMembersCard: () => null }));
vi.mock('../../data/club-activities', async (orig) => ({
  ...await orig<typeof import('../../data/club-activities')>(), loadClubCompDocs: vi.fn(),
}));

const ev = (id: string, date: string): EventDoc => ({ id, title: id, date, status: 'open', max: 10, current: 1 }) as unknown as EventDoc;
const own = [ev('own1', '2999/06/15 14:00~16:00')];
const group = [ev('grp1', '2999/06/10 14:00~16:00')];
const stats = { club: {}, comps: [], active: [{ cid: 'c1', name: '投影名稱' }], incomplete: false };
const doc = {
  id: 'c1', name: '盃賽', status: 'published', visibility: 'public', hidden: false, endedAt: null,
  firstMatchAt: Date.parse('2999-06-12T02:00:00Z'), lastMatchAt: Date.parse('2999-06-12T02:00:00Z'), venues: [], cover: null,
};
const base = {
  team: { id: 'club', name: '隊' }, tabKeys: new Set<V2TabKey>(['overview', 'events']), roster: [], membersStatus: 'guest',
  events: own, groupEvents: group, eventsStatus: 'ready', compStats: stats, competitive: true,
  viewer: { uid: null, teamIds: new Set(), hasPermission: () => false },
  canCreateEvent: false, busy: false, onOpenComp: vi.fn(), onSelectEvent: vi.fn(), onTeamChanged: vi.fn(), onCreateEvent: vi.fn(),
  onSelectTab: vi.fn(), onOpenProfile: vi.fn(), onRetryMembers: vi.fn(), onRetryEvents: vi.fn(), onLogin: vi.fn(),
} as unknown as TeamDetailV2PanelsProps;
/** 照頁面的接法：賽事列由 useClubCompRows 提供。 */
function Host(props: TeamDetailV2PanelsProps) {
  const { rows, loadDocs } = useClubCompRows(props.compStats);
  return <><output>{rows.length}</output><TeamDetailV2Panels {...props} compRows={rows} onNeedCompDocs={loadDocs} /></>;
}
const view = (activeTab: V2TabKey, over: Partial<TeamDetailV2PanelsProps> = {}) => <Host {...base} {...over} activeTab={activeTab} />;
const cards = (c: Element) => [...c.querySelectorAll('.td-v2-panel-events .td-v2-event-card')];
const titles = (c: Element) => cards(c).map((e) => e.querySelector('.td-v2-event-main strong')?.firstChild?.textContent);

beforeEach(() => { vi.mocked(loadClubCompDocs).mockReset().mockResolvedValue(new Map([['c1', doc as never]])); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('活動頁籤', () => {
  it('打開才讀賽事文件，來回切換只讀一次', async () => {
    const r = render(view('overview'));
    expect(loadClubCompDocs).not.toHaveBeenCalled();
    r.rerender(view('events'));
    await waitFor(() => expect(titles(r.container)).toEqual(['grp1', '盃賽', 'own1']));
    r.rerender(view('overview'));
    r.rerender(view('events'));
    expect(loadClubCompDocs).toHaveBeenCalledTimes(1);
  });
  it('角標、筆數與點擊去向正確；總覽只列專屬活動', async () => {
    const r = render(view('events'));
    await waitFor(() => expect(titles(r.container)).toContain('盃賽'));
    expect(cards(r.container).map((e) => e.querySelector('.td-v2-kind')?.textContent)).toEqual(['團報', '賽事', '專屬']);
    expect(r.container.querySelector('.td-v2-panel-events')?.textContent).toContain('3 場');
    expect(r.container.querySelectorAll('.td-v2-panel-overview .td-v2-event-card')).toHaveLength(1);
    fireEvent.click(cards(r.container)[0]!);
    expect(base.onSelectEvent).toHaveBeenCalledWith('grp1');
    fireEvent.click(cards(r.container)[1]!);
    expect(base.onOpenComp).toHaveBeenCalledWith('c1');
  });
  it('賽事文件讀不到：活動照常，賽事只列名稱且排最後', async () => {
    vi.mocked(loadClubCompDocs).mockResolvedValue(new Map());
    const r = render(view('events'));
    await waitFor(() => expect(loadClubCompDocs).toHaveBeenCalled());
    expect(titles(r.container)).toEqual(['grp1', 'own1', '投影名稱']);
    expect(cards(r.container)[2]!.querySelector('.td-v2-comp-ph')).toBeTruthy();
  });
  it('換俱樂部後，上一隊晚到的賽事資料不會蓋上來', async () => {
    let resolveFirst: (m: never) => void = () => undefined;
    vi.mocked(loadClubCompDocs).mockReturnValueOnce(new Promise((ok) => { resolveFirst = ok as never; }));
    const r = render(view('events'));
    const other = { ...stats, active: [{ cid: 'c1', name: '另一隊' }] };
    vi.mocked(loadClubCompDocs).mockResolvedValue(new Map());
    r.rerender(view('events', { compStats: other }));
    resolveFirst(new Map([['c1', doc]]) as never);
    await waitFor(() => expect(loadClubCompDocs).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(titles(r.container)).toContain('另一隊');
    expect(titles(r.container)).not.toContain('盃賽');
  });
  it('超過 8 筆也全部列出，筆數與標題一致', () => {
    const many = Array.from({ length: 11 }, (_, i) => ev(`m${i}`, '2999/06/15 14:00~16:00'));
    const r = render(view('events', { events: many, groupEvents: [], compStats: null }));
    expect(cards(r.container)).toHaveLength(11);
    expect(r.container.querySelector('.td-v2-panel-events')?.textContent).toContain('11 場');
  });
});

describe('活動頁籤的邊界狀態', () => {
  const panel = (c: Element) => c.querySelector('.td-v2-panel-events') as HTMLElement;
  it('賽事不能看時整列拿掉，頁首用的筆數一起變', async () => {
    vi.mocked(loadClubCompDocs).mockResolvedValue(new Map([['c1', null]]));
    const r = render(view('overview'));
    expect(r.container.querySelector('output')?.textContent).toBe('1');
    r.rerender(view('events'));
    await waitFor(() => expect(titles(r.container)).toEqual(['grp1', 'own1']));
    expect(r.container.querySelector('output')?.textContent).toBe('0');
    expect(panel(r.container).textContent).toContain('2 場');
  });
  it('活動讀取中：不出筆數；讀取失敗：賽事照列，並有重試', async () => {
    const none = { events: [], groupEvents: [] };
    const r = render(view('events', { ...none, eventsStatus: 'loading' }));
    expect(panel(r.container).textContent).toContain('載入中');
    expect(panel(r.container).textContent).not.toMatch(/\d 場/);
    r.rerender(view('events', { ...none, eventsStatus: 'error' }));
    await waitFor(() => expect(titles(r.container)).toEqual(['盃賽']));
    expect(panel(r.container).textContent).not.toMatch(/\d 場/);
    expect(panel(r.container).querySelector('[role="alert"] button')).toBeTruthy();
  });
  it('週曆標點包含專屬、團報與賽事', async () => {
    const day = (n: number) => taipeiStartOfDay(Date.now())! + n * 86_400_000 + 10 * 3_600_000;
    const at = (n: number) => `${formatTaipei(day(n), 'YYYY/MM/DD')} 10:00~12:00`;
    vi.mocked(loadClubCompDocs).mockResolvedValue(new Map([['c1', { ...doc, firstMatchAt: day(3), lastMatchAt: day(3) } as never]]));
    const r = render(view('events', { events: [ev('o', at(1))], groupEvents: [ev('g', at(2))] }));
    await waitFor(() => expect(r.container.querySelectorAll('.td-v2-week .td-v2-day i')).toHaveLength(3));
  });
});

describe('頁首數字', () => {
  const head = (over: Partial<TeamDetailV2HeaderProps>) => {
    const props = {
      team: { id: 'club', name: '隊' }, viewer: base.viewer, canEdit: false, primaryAction: 'join', busy: false, memberCount: 1, eventCount: 1,
      compWin: { show: false, rate: null, mp: 0 }, tabs: [{ key: 'comp', label: '賽事' }], activeTab: 'comp', imageBusyKind: null,
      onBack: vi.fn(), onContact: vi.fn(), onInvite: vi.fn(), onCopyLink: vi.fn(), onEditAvatar: vi.fn(), onEditCover: vi.fn(),
      onJoin: vi.fn(), onJoined: vi.fn(), onJoinPending: vi.fn(), onLeave: vi.fn(), onSelectTab: vi.fn(), ...over,
    } as unknown as TeamDetailV2HeaderProps;
    const { container } = render(<TeamDetailV2Header {...props} />);
    return (tab: string) => container.querySelector(`.td-v2-stat[data-tab="${tab}"]`)?.textContent ?? null;
  };
  it('勝率：讀完沒有完賽才寫尚未完賽；讀取中或失敗只有「—」；全敗是 0%', () => {
    expect(head({ compWin: { show: true, rate: null, mp: 0, ready: true } })('comp')).toContain('—勝率尚未完賽');
    cleanup();
    expect(head({ compWin: { show: true, rate: null, mp: 0 } })('comp')).toBe('—勝率');
    cleanup();
    expect(head({ compWin: { show: true, rate: 0, mp: 3, ready: true } })('comp')).toContain('0%勝率3 場');
  });
  it('課程：沒傳不出，讀不到是「—」，真的沒有才是 0', () => {
    expect(head({})('courses')).toBeNull();
    cleanup();
    expect(head({ courseCount: null })('courses')).toContain('—');
    cleanup();
    expect(head({ courseCount: 0 })('courses')).toContain('0');
  });
});
