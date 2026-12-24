// 第二期：俱樂部「賽事」頁籤（甲版六張卡，站長 12-09）與面板接線。
// 重點：空狀態一行、incomplete 小字、勝率環只在競技類、個人榜只給登入者且查表鍵＝users 文件 id（R-ID-002）、本頁籤不讀資料。
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { useEffect } from 'preact/hooks';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@/i18n/i18n';
import { parseClubCompStats, type ClubCompStats } from '../../comp-stats/club-comp-view';
import type { ClubCompMembers } from '../../data/club-comp-members';
import type { TeamRosterRow } from '../../data/types';
import { _resetSubgroupDictForTest, loadSubgroupDict } from '../../subgroups-i18n';
import { TeamCompTab } from './TeamCompTab';

const memberCard = vi.hoisted(() => ({ members: null as ClubCompMembers | null }));
vi.mock('./LegacyTeamMembersCard', () => ({
  LegacyTeamMembersCard: ({ onCompMembers }: { onCompMembers?: (m: ClubCompMembers | null) => void }) => {
    useEffect(() => onCompMembers?.(memberCard.members), [onCompMembers]);
    return <div data-testid="members-card" />;
  },
}));

const { TeamDetailV2Panels } = await import('./TeamDetailV2Panels');

beforeAll(async () => {
  await setLocale('zh-TW');
  // 頁籤文字在俱樂部按需字典：先載好，元件第一幀就能畫（正式站通常已由成員卡先載過）。
  await loadSubgroupDict('zh-TW');
});
afterEach(() => {
  cleanup();
  memberCard.members = null;
});

const STATS = parseClubCompStats({
  club: { comps: 3, mp: 12, w: 7, d: 2, l: 3, gf: 21, ga: 9, cs: 4, champ: 1, best: 1, y: 6, r: 1 },
  comps: [
    { cid: 'c1', name: '冬季盃', st: 'active', rank: 2, champ: 0, mp: 3, w: 2, d: 1, l: 0, gf: 7, ga: 2, endedMs: null },
    { cid: 'c2', name: '秋季聯賽', st: 'ended', rank: 1, champ: 1, mp: 6, w: 4, d: 1, l: 1, gf: 11, ga: 4, endedMs: 1 },
  ],
  active: [{ cid: 'c1', name: '冬季盃' }],
}) as ClubCompStats;

const text = (root: Element, sel: string): string[] => Array.from(root.querySelectorAll(sel)).map((e) => e.textContent ?? '');

describe('TeamCompTab', () => {
  it('沒有紀錄只出一行空狀態、不加副標', () => {
    const { container } = render(<TeamCompTab stats={null} competitive football leaders={null} onOpenComp={vi.fn()} />);
    expect(container.querySelectorAll('.td-v2-card')).toHaveLength(1);
    expect(container.querySelector('.tc-empty')?.textContent).toBe('尚無站內賽事紀錄');
  });

  it('競技類：六張卡（含個人榜）、勝率環 58%、數字正確', () => {
    const leaders = { g: [{ name: '甲', value: 6 }], reg: [{ name: '乙', value: 12 }] };
    const { container } = render(<TeamCompTab stats={STATS} competitive football leaders={leaders} onOpenComp={vi.fn()} />);
    expect(text(container, '.td-v2-section-head h3')).toEqual(['戰績', '攻守', '榮譽', '紀律', '個人榜', '參賽賽事']);
    expect(container.querySelector('.td-v2-donut strong')?.textContent).toBe('58%');
    expect(text(container, '.tc-tile strong')).toEqual(['21', '9', '+12', '4', '1', '第 1', '3', '6', '1']);
    expect(text(container, '.tc-leader-col li em')).toEqual(['6 球', '12 場']);
    expect(container.querySelector('.tc-note')).toBeNull();
    const rows = container.querySelectorAll('.tc-comp-row');
    expect(rows[0]?.textContent).toContain('進行中');
    expect(rows[0]?.textContent).toContain('第 2 名');
    expect(rows[1]?.textContent).toContain('冠軍');
    expect(rows[1]?.textContent).toContain('4勝 1和 1負');
  });

  it('非競技類沒有勝率環；沒有成員數據時不出個人榜', () => {
    const { container } = render(<TeamCompTab stats={STATS} competitive={false} football leaders={null} onOpenComp={vi.fn()} />);
    expect(container.querySelector('.td-v2-donut')).toBeNull();
    expect(container.textContent).not.toContain('勝率');
    expect(text(container, '.td-v2-section-head h3')).toEqual(['戰績', '攻守', '榮譽', '紀律', '參賽賽事']);
  });

  it('按需字典還沒到時先不畫卡片（不閃 key），到了才畫', async () => {
    _resetSubgroupDictForTest();
    const { container } = render(<TeamCompTab stats={STATS} competitive football leaders={null} onOpenComp={vi.fn()} />);
    expect(container.querySelector('.tc-wrap')?.getAttribute('aria-busy')).toBe('true');
    expect(container.textContent).not.toContain('compTab.');
    await waitFor(() => expect(container.querySelector('.td-v2-section-head h3')?.textContent).toBe('戰績'));
  });

  it('incomplete 時頂端一行小字；點賽事列帶 cid', () => {
    const onOpen = vi.fn();
    const { container } = render(<TeamCompTab stats={{ ...STATS, incomplete: true }} competitive football leaders={null} onOpenComp={onOpen} />);
    expect(container.querySelector('.tc-note')?.textContent).toBe('部分場次統計更新中');
    fireEvent.click(container.querySelector('.tc-comp-row[data-cid="c2"]') as HTMLElement);
    expect(onOpen).toHaveBeenCalledWith('c2');
  });
});

describe('運動不同（站長 12-23 選甲 精簡）', () => {
  const MIXED = parseClubCompStats({
    club: { comps: 2, mp: 3, w: 2, d: 1, l: 0, gf: 64, ga: 52, champ: 0, best: 2 },
    comps: [
      { cid: 'c1', name: '冬季籃球賽', st: 'active', rank: 2, champ: 0, mp: 3, w: 2, d: 1, l: 0, gf: 64, ga: 52, endedMs: null },
      { cid: 'c2', name: '秋季足球聯賽', st: 'ended', rank: null, champ: 0, mp: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, endedMs: 1, sportTag: 'football' },
      { cid: 'c3', name: '新運動賽', st: 'ended', rank: null, champ: 0, mp: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, endedMs: 1, sportTag: 'quidditch' },
    ],
    active: [],
  }) as ClubCompStats;

  it('籃球俱樂部：收起攻守、紀律、進球榜、比分；運動不同的賽事只寫運動名稱', () => {
    const leaders = { g: [{ name: '甲', value: 6 }], reg: [{ name: '乙', value: 12 }] };
    const { container } = render(<TeamCompTab stats={MIXED} competitive football={false} leaders={leaders} onOpenComp={vi.fn()} />);
    expect(text(container, '.td-v2-section-head h3')).toEqual(['戰績', '榮譽', '個人榜', '參賽賽事']);
    expect(text(container, '.tc-leader-col h4')).toEqual(['登錄']);
    expect(container.querySelector('.tc-pair')).toBeNull();
    expect(text(container, '.tc-comp-sub')).toEqual(['第 2 名2勝 1和 0負', '足球', '其他']);
  });

  it('只有進球沒有登錄：精簡版不出空的個人榜', () => {
    const { container } = render(<TeamCompTab stats={MIXED} competitive football={false} leaders={{ g: [{ name: '甲', value: 6 }], reg: [] }} onOpenComp={vi.fn()} />);
    expect(container.querySelector('.tc-leaders')).toBeNull();
  });

  it('足球俱樂部：六張卡照舊，運動不同的賽事不寫戰績與比分', () => {
    const { container } = render(<TeamCompTab stats={MIXED} competitive football leaders={null} onOpenComp={vi.fn()} />);
    expect(text(container, '.td-v2-section-head h3')).toEqual(['戰績', '攻守', '榮譽', '紀律', '參賽賽事']);
    expect(text(container, '.tc-comp-sub')).toEqual(['第 2 名2勝 1和 0負64:52', '足球', '其他']);
  });
});

describe('TeamDetailV2Panels 賽事頁籤接線', () => {
  // u2 的 users 文件 id（doc-u2）和 uid 欄位不同；members 裡另放一筆用 uid 當鍵的陷阱。
  function row(uid: string, name: string, docId: string): TeamRosterRow {
    return { uid, name, isMember: true, roles: [], user: { uid, _docId: docId } as never, labelKey: 'clubs.roster.member', isMissingName: false };
  }
  const roster = [row('u1', '林一', 'u1'), row('u2', '張二', 'doc-u2')];

  function renderPanels(membersStatus: 'ready' | 'guest', sportTag: string | undefined = 'football') {
    return render(
      <TeamDetailV2Panels
        team={{ id: 'club', sportTag }}
        activeTab="comp"
        tabKeys={new Set(['overview', 'members', 'comp'])}
        roster={roster}
        membersStatus={membersStatus}
        events={[]}
        eventsStatus="ready"
        compStats={STATS}
        competitive
        onOpenComp={vi.fn()}
        viewer={{ uid: 'u1', teamIds: new Set(['club']), hasPermission: () => false }}
        onTeamChanged={vi.fn()}
        canCreateEvent={false}
        onCreateEvent={vi.fn()}
        busy={false}
        onSelectTab={vi.fn()}
        onSelectEvent={vi.fn()}
        onOpenProfile={vi.fn()}
        onRetryMembers={vi.fn()}
        onRetryEvents={vi.fn()}
        onLogin={vi.fn()}
      />,
    );
  }

  it('個人榜用成員卡已讀的資料，查表鍵＝users 文件 id', async () => {
    memberCard.members = { u1: { g: 1, reg: 3 }, 'doc-u2': { g: 4, reg: 2 }, u2: { g: 99, reg: 99 } };
    const { container, findAllByText } = renderPanels('ready');
    await findAllByText('張二');
    expect(container.querySelector('.td-v2-panel-comp.active')).toBeTruthy();
    expect(text(container, '.tc-leader-col li')).toEqual(['1張二4 球', '2林一1 球', '1林一3 場', '2張二2 場']);
  });

  it.each([['籃球', 'basketball'], ['沒填', ''], ['不認得', 'quidditch']])('俱樂部運動%s：用精簡版，個人榜只剩登錄', async (_label, sportTag) => {
    memberCard.members = { u1: { g: 1, reg: 3 }, 'doc-u2': { g: 4, reg: 2 } };
    const { container, findAllByText } = renderPanels('ready', sportTag);
    await findAllByText('張二');
    expect(text(container, '.tc-leader-col li')).toEqual(['1林一3 場', '2張二2 場']);
    expect(text(container, '.td-v2-panel-comp .td-v2-section-head h3')).toEqual(['戰績', '榮譽', '個人榜', '參賽賽事']);
  });

  it('未登入（成員區 guest）不出個人榜', () => {
    memberCard.members = { u1: { g: 1 } };
    const { container } = renderPanels('guest');
    expect(container.querySelector('[data-testid="members-card"]')).toBeNull();
    expect(container.querySelector('.tc-leaders')).toBeNull();
    expect(container.querySelector('.tc-comp-row')).toBeTruthy();
  });
});
