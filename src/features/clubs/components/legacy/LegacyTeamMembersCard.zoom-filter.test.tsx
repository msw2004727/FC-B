// 站長 12-06：成員卡放大（點卡片看完整內容）與成員頁小組下拉篩選。
// 載入 preact/debug 才會對重複 key 發出警告（同名小組測試要靠它）。
import 'preact/debug';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@/i18n/i18n';
import type { ClubViewer, TeamDoc, TeamRosterRow } from '../../data/types';
import { LegacyTeamMembersCard } from './LegacyTeamMembersCard';

vi.mock('@/ui/Toast', () => ({ toast: { show: vi.fn(), clear: vi.fn() } }));
vi.mock('@/data/user-roles', () => ({ getCachedUserLevel: () => 5 }));
vi.mock('../../data/subgroups', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/subgroups')>();
  return { ...actual, loadTeamSubgroups: vi.fn() };
});

const { loadTeamSubgroups } = await import('../../data/subgroups');

const LONG_NOTE = '週三晨練固定先發中場，週末友誼賽負責帶暖身；左腳傳中穩定，十二月中旬起因工作可能缺席兩週，請教練排替補。';

const team: TeamDoc = {
  id: 'team-1',
  _docId: 'team-1',
  name: '雷霆 FC',
  captainUid: 'mgr',
  leaderUids: ['lead'],
  coachUids: ['coach'],
  memberMatchData: { lead: { jerseyNumber: '7', position: '中場' } },
  memberActivityData: { lead: { notes: LONG_NOTE } },
};

function row(uid: string, name: string, roles: string[] = []): TeamRosterRow {
  return {
    uid,
    name,
    isMember: true,
    roles,
    user: { uid, name, teamIds: ['team-1'] } as never,
    labelKey: 'clubs.roster.member',
    isMissingName: false,
  };
}

const roster = [
  row('mgr', '林主席', ['clubs.role.captain']),
  row('lead', '張經理', ['clubs.role.leader']),
  row('coach', '陳教練', ['clubs.role.coach']),
  row('u1', '王小明'), row('u2', '李大華')];
const groups = [
  { id: 'sg01', gen: 1, name: 'A 隊', memberUids: ['coach', 'u1', 'gone'] },
  { id: 'sg02', gen: 2, name: 'B 隊', memberUids: ['lead', 'u2'] },
];

function viewer(uid: string): ClubViewer {
  return { uid, teamIds: new Set(['team-1']), hasPermission: () => false };
}

function renderCard(uid = 'lead') {
  const onOpenProfile = vi.fn();
  const result = render(
    <LegacyTeamMembersCard team={team} roster={roster} viewer={viewer(uid)} onTeamChanged={vi.fn()} onOpenProfile={onOpenProfile} />,
  );
  return { ...result, onOpenProfile };
}

function card(container: Element, uid: string): HTMLElement {
  const el = container.querySelector<HTMLElement>(`[data-member-key="uid:${uid}"]`);
  if (!el) throw new Error(`missing card ${uid}`);
  return el;
}

// 小組篩選是自訂選單：點觸發鈕展開，再點選項。
async function openFilter(): Promise<HTMLElement> {
  const trigger = await screen.findByRole('button', { name: /^依小組篩選/ });
  fireEvent.click(trigger);
  return screen.getByRole('menu', { name: '依小組篩選' });
}

async function pick(name: RegExp): Promise<void> {
  const menu = await openFilter();
  fireEvent.click(within(menu).getByRole('menuitemradio', { name }));
}

const zoomOpen = () => document.body.querySelector('.mz-card') !== null;

beforeAll(async () => {
  await setLocale('zh-TW');
});

beforeEach(() => {
  vi.mocked(loadTeamSubgroups).mockResolvedValue({
    groups: groups.map((g) => ({ ...g, memberUids: [...g.memberUids] })),
    takenIds: groups.map((g) => g.id),
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('成員卡放大', () => {
  it('點卡片開放大卡：完整備註、全部小組、背號與位置', async () => {
    const { container } = renderCard();
    await waitFor(() => expect(card(container, 'lead').querySelector('.td-mc-grp-item')).not.toBeNull());
    const open = within(card(container, 'lead')).getByRole('button', { name: '查看 張經理 的成員卡' });
    fireEvent.click(open);
    const panel = await waitFor(() => {
      const el = document.body.querySelector<HTMLElement>('.mz-card');
      if (!el) throw new Error('no zoom');
      return el;
    });
    expect(panel.querySelector('.mz-note')?.textContent).toContain(LONG_NOTE);
    expect(Array.from(panel.querySelectorAll('.mz-group')).map((el) => el.textContent)).toEqual(['B 隊']);
    expect(panel.querySelector('.mz-no')?.textContent).toBe('#7');
    expect(panel.querySelector('.mz-line')?.textContent).toContain('中場');
    // 放大卡底色與成員卡同一身分色。
    const tone = Array.from(card(container, 'lead').classList).find((c) => c.startsWith('tone-'));
    expect(tone && panel.classList.contains(tone)).toBe(true);
    expect(document.body.querySelector('.ui-modal__title')?.textContent).toBe('張經理');
    // 第六輪：置中彈窗（樣式掛在 mz-modal，不是底部面板）。
    expect(document.body.querySelector('dialog.ui-modal.mz-modal.ui-modal--modal')).not.toBeNull();
  });

  it('兩個同名小組：卡片、放大卡、篩選選單都顯示兩個且沒有重複 key 警告', async () => {
    vi.mocked(loadTeamSubgroups).mockResolvedValue({
      groups: [
        { id: 'sg01', gen: 1, name: '同名組', memberUids: ['lead', 'u1'] },
        { id: 'sg02', gen: 2, name: '同名組', memberUids: ['lead'] },
      ],
      takenIds: ['sg01', 'sg02'],
    });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { container } = renderCard();
      await waitFor(() => expect(card(container, 'lead').querySelectorAll('.td-mc-grp-item').length).toBe(2));
      fireEvent.click(within(card(container, 'lead')).getByRole('button', { name: '查看 張經理 的成員卡' }));
      const panel = await waitFor(() => {
        const el = document.body.querySelector<HTMLElement>('.mz-card');
        if (!el) throw new Error('no zoom');
        return el;
      });
      expect(Array.from(panel.querySelectorAll('.mz-group')).map((el) => el.textContent)).toEqual(['同名組', '同名組']);
      fireEvent.keyDown(document.body, { key: 'Escape' });
      const menu = await openFilter();
      expect(within(menu).getAllByRole('menuitemradio').map((el) => el.querySelector('.td-gf-opt-name')?.textContent)).toEqual([
        '全部小組',
        '未分組',
        '同名組',
        '同名組',
      ]);
      const keyWarn = [...err.mock.calls, ...warn.mock.calls].map((c) => String(c[0])).filter((m) => /key/i.test(m));
      expect(keyWarn).toEqual([]);
    } finally {
      err.mockRestore();
      warn.mockRestore();
    }
  });

  it('點名字膠囊開名片、不開放大卡', async () => {
    const { container, onOpenProfile } = renderCard();
    const capsule = await waitFor(() => {
      const el = card(container, 'u1').querySelector<HTMLElement>('.user-capsule');
      if (!el) throw new Error('no capsule');
      return el;
    });
    fireEvent.click(capsule);
    expect(onOpenProfile).toHaveBeenCalledWith('u1');
    expect(zoomOpen()).toBe(false);
  });

  it('點「設定背號」開背號對話框、不開放大卡', async () => {
    const { container } = renderCard();
    const btn = await waitFor(() => within(card(container, 'lead')).getByRole('button', { name: '設定背號' }));
    fireEvent.click(btn);
    expect(document.body.querySelector('#td-member-match-jersey')).not.toBeNull();
    expect(zoomOpen()).toBe(false);
  });

  it('成員管理模式沒有放大卡入口', async () => {
    const { container } = renderCard();
    expect(container.querySelectorAll('.td-mc-open').length).toBe(roster.length);
    fireEvent.click(await screen.findByRole('button', { name: '成員管理' }));
    expect(container.querySelector('.td-mc-open')).toBeNull();
  });
});

describe('成員頁小組下拉篩選', () => {
  it('俱樂部沒有小組時不顯示下拉', async () => {
    vi.mocked(loadTeamSubgroups).mockResolvedValue({ groups: [], takenIds: [] });
    const { container } = renderCard();
    await waitFor(() => expect(loadTeamSubgroups).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    // 站長 12-08：工具列（搜尋、排序）仍在，只是沒有小組下拉。
    expect(container.querySelector('.td-mc-filter .td-gf-icon path')?.getAttribute('d')).not.toContain('M3 5h18');
    expect(container.querySelectorAll('.td-mc-filter .td-gf').length).toBe(1);
  });

  it('觸發鈕顯示目前小組與人數；選單列出全部小組與各組（人數只算還在俱樂部的人），目前選中有勾', async () => {
    const { container } = renderCard();
    const trigger = await screen.findByRole('button', { name: /^依小組篩選/ });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('.td-gf-name')?.textContent).toBe('全部小組');
    expect(container.querySelector('.td-gf-count')?.textContent).toBe('5');
    const menu = await openFilter();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const items = within(menu).getAllByRole('menuitemradio');
    expect(items.map((el) => [el.querySelector('.td-gf-opt-name')?.textContent, el.querySelector('.td-gf-opt-count')?.textContent])).toEqual([
      ['全部小組', '5'],
      ['未分組', '1'],
      ['A 隊', '2'],
      ['B 隊', '2'],
    ]);
    expect(items.map((el) => el.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false', 'false']);
  });

  it('選了小組只剩該組成員、空的身分段隱藏、人數顯示 篩選數／總數，選單收起', async () => {
    const { container } = renderCard();
    await pick(/^A 隊/);
    await waitFor(() => expect(container.querySelectorAll('.td-mc-card').length).toBe(2));
    expect(document.body.querySelector('.td-gf-menu')).toBeNull();
    expect(Array.from(container.querySelectorAll('.td-mc-card')).map((el) => el.getAttribute('data-member-key'))).toEqual([
      'uid:coach',
      'uid:u1',
    ]);
    expect(Array.from(container.querySelectorAll('.td-mc-sec')).map((el) => el.className)).toEqual(['td-mc-sec is-coach', 'td-mc-sec is-member']);
    expect(container.querySelector('.td-member-total')?.textContent).toBe('2／5');
    expect(container.querySelector('.td-gf-name')?.textContent).toBe('A 隊');
    await pick(/^全部小組/);
    await waitFor(() => expect(container.querySelectorAll('.td-mc-card').length).toBe(5));
    expect(container.querySelector('.td-member-total')?.textContent).toBe('5 位成員');
  });

  it('Esc 收起選單；點選單外面收起且這一下不開成員卡', async () => {
    const { container } = renderCard();
    await openFilter();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(document.body.querySelector('.td-gf-menu')).toBeNull());
    await openFilter();
    const outside = card(container, 'u2').querySelector<HTMLElement>('.td-mc-open')!;
    fireEvent.pointerDown(outside);
    fireEvent.click(outside);
    await waitFor(() => expect(document.body.querySelector('.td-gf-menu')).toBeNull());
    expect(zoomOpen()).toBe(false);
  });

  it('成員管理模式也能篩選', async () => {
    const { container } = renderCard();
    await screen.findByRole('button', { name: /^依小組篩選/ });
    fireEvent.click(screen.getByRole('button', { name: '成員管理' }));
    await pick(/^B 隊/);
    await waitFor(() => expect(container.querySelectorAll('.td-mc-card').length).toBe(2));
    expect(container.querySelector('.td-member-cards.is-editing')).not.toBeNull();
  });
});

describe('自己的卡置頂所屬分段', () => {
  const order = (container: Element) =>
    Array.from(container.querySelectorAll('.td-mc-sec')).map((sec) => [
      sec.className.replace('td-mc-sec ', ''),
      Array.from(sec.querySelectorAll('.td-mc-card')).map((el) => el.getAttribute('data-member-key')),
    ]);

  it('一般成員：自己排在成員段第一張、有特殊外框，其他段不動', async () => {
    const { container } = renderCard('u2');
    await screen.findByRole('button', { name: /^依小組篩選/ });
    expect(order(container)).toEqual([
      ['is-manager', ['uid:mgr']],
      ['is-leader', ['uid:lead']],
      ['is-coach', ['uid:coach']],
      ['is-member', ['uid:u2', 'uid:u1']],
    ]);
    expect(Array.from(container.querySelectorAll('.td-mc-card.is-self')).map((el) => el.getAttribute('data-member-key'))).toEqual(['uid:u2']);
  });

  it('教練：自己排在教練段第一張；篩選小組後仍置頂', async () => {
    const extra = [...roster.slice(0, 2), row('coach2', '吳教練', ['clubs.role.coach']), ...roster.slice(2)];
    const { container } = render(
      <LegacyTeamMembersCard team={team} roster={extra} viewer={viewer('coach')} onTeamChanged={vi.fn()} onOpenProfile={vi.fn()} />,
    );
    await screen.findByRole('button', { name: /^依小組篩選/ });
    expect(order(container).find(([k]) => k === 'is-coach')?.[1]).toEqual(['uid:coach', 'uid:coach2']);
    await pick(/^A 隊/);
    await waitFor(() => expect(container.querySelectorAll('.td-mc-card').length).toBe(2));
    expect(order(container)).toEqual([
      ['is-coach', ['uid:coach']],
      ['is-member', ['uid:u1']],
    ]);
  });

  it('不在名單裡的訪客：順序照原名單', async () => {
    const { container } = renderCard('outsider');
    await screen.findByRole('button', { name: /^依小組篩選/ });
    expect(order(container).find(([k]) => k === 'is-member')?.[1]).toEqual(['uid:u1', 'uid:u2']);
    expect(container.querySelector('.td-mc-card.is-self')).toBeNull();
  });
});
