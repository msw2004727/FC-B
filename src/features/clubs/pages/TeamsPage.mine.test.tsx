import { act, cleanup, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TeamsPage from './TeamsPage';
import { resetClubListFilters } from './clubs-list-session';
import { loadTeams } from '../data/teams-repo';
import type { TeamDoc } from '../data/types';
import { useViewer } from '@/features/profile/data/viewer';

// 站長 12-07「我的俱樂部置頂」：圖釘＋身分、管理員置頂抑制、「我的俱樂部／其他俱樂部」小標題。
// mock 寫法沿用 TeamsPage.test.tsx。

vi.mock('preact-iso', () => ({
  useLocation: () => ({ url: '/teams', path: '/teams', query: {}, route: vi.fn() }),
}));

vi.mock('../data/teams-repo', () => ({ loadTeams: vi.fn() }));

vi.mock('@/features/profile/data/viewer', () => ({
  useViewer: vi.fn(),
  requestViewerRefresh: vi.fn(),
}));

vi.mock('@/data/auth', () => ({ getLastKnownAuthUid: () => undefined }));

vi.mock('./clubs-session', () => ({ loginForClubs: vi.fn() }));

vi.mock('@/ui/Toast', () => ({ toast: { show: vi.fn() } }));

vi.mock('@/i18n/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n/i18n')>()),
  useT: () => (key: string) => key,
}));

function listViewer(uid: string | null, teamIds: string[] = []): ReturnType<typeof useViewer> {
  return {
    uid,
    teamIds: new Set<string>(teamIds),
    hasPermission: () => false,
    role: uid ? 'user' : 'guest',
    roleLevel: uid ? 1 : 0,
    displayName: null,
    pictureUrl: null,
    capabilities: [],
  };
}

const teams: TeamDoc[] = [
  { id: 'plain', name: 'Plain', active: true, type: 'competitive', members: 3 },
  { id: 'admin', name: 'Admin pick', active: true, type: 'competitive', pinned: true, pinOrder: 1 },
  { id: 'mine-admin', name: 'Mine admin', active: true, type: 'leisure', pinned: true, pinOrder: 2, members: 4 },
  { id: 'cap', name: 'Cap', active: true, type: 'competitive', captainUid: 'me', members: 2 },
  { id: 'coach', name: 'Coach', active: true, type: 'competitive', coachUids: ['me'], members: 9 },
  { id: 'off', name: 'Off', active: false, captainUid: 'me' },
];

function cardOrder(container: Element): string[] {
  return Array.from(container.querySelectorAll('#team-list > *')).map((el) =>
    el.tagName === 'H3' ? `#${el.textContent}` : String(el.getAttribute('data-team-id')),
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  resetClubListFilters();
  vi.mocked(useViewer).mockReturnValue(listViewer('me', ['mine-admin']));
  vi.mocked(loadTeams).mockResolvedValue(teams);
});

afterEach(() => {
  cleanup();
});

describe('TeamsPage 我的俱樂部置頂', () => {
  it('我的俱樂部依身分置頂、加主色外框與「圖釘＋身分」，其後才是管理員置頂；停用俱樂部照舊隱藏', async () => {
    const { container } = render(<TeamsPage />);
    await screen.findByRole('link', { name: /^Cap(（|$)/ });

    expect(cardOrder(container)).toEqual([
      '#clubs.listGroup.mine',
      'cap',
      'coach',
      'mine-admin',
      '#clubs.listGroup.others',
      'admin',
      'plain',
    ]);

    const cap = screen.getByRole('link', { name: /^Cap(（|$)/ });
    expect(cap.classList.contains('tc-mine')).toBe(true);
    const chip = cap.querySelector('.tc-mine-chip');
    expect(chip?.textContent).toBe('clubs.role.captain');
    expect(chip?.querySelector('svg[aria-hidden="true"] path')).toBeTruthy();
    expect(screen.getByRole('link', { name: /^Coach(（|$)/ }).querySelector('.tc-mine-chip')?.textContent)
      .toBe('clubs.role.coach');

    // 既是我的又是管理員置頂：只顯示我的圖釘，不加 tc-pinned、不出現「置頂」標籤
    const mineAdmin = screen.getByRole('link', { name: /^Mine admin(（|$)/ });
    expect(mineAdmin.classList.contains('tc-mine')).toBe(true);
    expect(mineAdmin.classList.contains('tc-pinned')).toBe(false);
    expect(mineAdmin.querySelector('.tc-pin-rail')).toBeNull();
    expect(mineAdmin.querySelector('.tc-mine-chip')?.textContent).toBe('clubs.roster.member');

    // 一般管理員置頂維持原樣
    const admin = screen.getByRole('link', { name: /^Admin pick(（|$)/ });
    expect(admin.classList.contains('tc-pinned')).toBe(true);
    expect(admin.classList.contains('tc-mine')).toBe(false);
    expect(admin.querySelector('.tc-mine-chip')).toBeNull();
    expect(admin.querySelector('.tc-pin-rail')).toBeTruthy();

    expect(screen.queryByRole('link', { name: /^Off(（|$)/ })).toBeNull();
    const headings = screen.getAllByRole('heading', { level: 3 });
    expect(headings.map((h) => `${h.className}:${h.textContent}`)).toEqual([
      'team-list-group-title:clubs.listGroup.mine',
      'team-list-group-title:clubs.listGroup.others',
    ]);
    // 讀屏念卡片時會帶出我的身分
    expect(cap.getAttribute('aria-label')).toBe('Cap（clubs.role.captain）');
    expect(admin.getAttribute('aria-label')).toBe('Admin pick');
  });

  it('管理員置頂沿用 truthy 判斷（非布林值也顯示置頂）', async () => {
    vi.mocked(useViewer).mockReturnValue(listViewer(null));
    vi.mocked(loadTeams).mockResolvedValue([
      { id: 'legacy-pin', name: 'Legacy pin', active: true, pinned: 1 as unknown as boolean },
    ]);
    const { container } = render(<TeamsPage />);
    await screen.findByRole('link', { name: /^Legacy pin/ });
    expect(container.querySelector('[data-team-id="legacy-pin"]')?.classList.contains('tc-pinned')).toBe(true);
    expect(container.querySelector('.tc-pin-rail')).toBeTruthy();
  });

  it('已登入且有我的俱樂部，但篩選結果沒有我的俱樂部時兩個標題都不顯示', async () => {
    vi.mocked(loadTeams).mockResolvedValue(teams.filter((t) => t.id !== 'cap' && t.id !== 'coach'));
    const { container } = render(<TeamsPage />);
    await screen.findByRole('link', { name: /^Mine admin/ });
    expect(container.querySelector('.team-list-group-title')).toBeTruthy();

    const competitive = container.querySelector(
      '#team-type-tabs .team-type-tab[data-type="competitive"]',
    ) as HTMLButtonElement;
    act(() => competitive.click());
    await waitFor(() => expect(screen.queryByRole('link', { name: /^Mine admin/ })).toBeNull());
    expect(cardOrder(container)).toEqual(['admin', 'plain']);
    expect(container.querySelector('.team-list-group-title')).toBeNull();
  });

  it('未登入時沒有置頂區與小標題，列表與原本相同', async () => {
    vi.mocked(useViewer).mockReturnValue(listViewer(null));
    const { container } = render(<TeamsPage />);
    await screen.findByRole('link', { name: /^Cap(（|$)/ });

    expect(cardOrder(container)).toEqual(['admin', 'mine-admin', 'cap', 'coach', 'plain']);
    expect(container.querySelector('.tc-mine')).toBeNull();
    expect(container.querySelector('.tc-mine-chip')).toBeNull();
    expect(container.querySelector('.team-list-group-title')).toBeNull();
  });

  it('已登入但沒有我的俱樂部時不顯示小標題', async () => {
    vi.mocked(useViewer).mockReturnValue(listViewer('someone-else'));
    const { container } = render(<TeamsPage />);
    await screen.findByRole('link', { name: /^Cap(（|$)/ });
    expect(container.querySelector('.team-list-group-title')).toBeNull();
    expect(container.querySelector('.tc-mine')).toBeNull();
  });

  it('全部都是我的俱樂部時只顯示「我的俱樂部」', async () => {
    vi.mocked(loadTeams).mockResolvedValue(teams.filter((t) => t.id === 'cap' || t.id === 'coach'));
    const { container } = render(<TeamsPage />);
    await screen.findByRole('link', { name: /^Cap(（|$)/ });
    expect(cardOrder(container)).toEqual(['#clubs.listGroup.mine', 'cap', 'coach']);
  });

  it('篩選後只在結果內置頂；結果沒有我的俱樂部時標題消失', async () => {
    const { container } = render(<TeamsPage />);
    await screen.findByRole('link', { name: /^Cap(（|$)/ });

    const competitive = container.querySelector(
      '#team-type-tabs .team-type-tab[data-type="competitive"]',
    ) as HTMLButtonElement;
    act(() => competitive.click());
    await waitFor(() => expect(screen.queryByRole('link', { name: /^Mine admin(（|$)/ })).toBeNull());
    expect(cardOrder(container)).toEqual([
      '#clubs.listGroup.mine',
      'cap',
      'coach',
      '#clubs.listGroup.others',
      'admin',
      'plain',
    ]);

    const leisure = container.querySelector(
      '#team-type-tabs .team-type-tab[data-type="leisure"]',
    ) as HTMLButtonElement;
    act(() => leisure.click());
    await waitFor(() => expect(screen.queryByRole('link', { name: /^Cap(（|$)/ })).toBeNull());
    expect(cardOrder(container)).toEqual(['#clubs.listGroup.mine', 'mine-admin']);

    vi.mocked(useViewer).mockReturnValue(listViewer('me'));
    const none = container.querySelector(
      '#team-type-tabs .team-type-tab[data-type=""]',
    ) as HTMLButtonElement;
    act(() => none.click());
    await waitFor(() => expect(screen.queryByRole('link', { name: /^Plain(（|$)/ })).toBeTruthy());
    // viewer 換成沒有 mine-admin 成員身分後，mine-admin 回到管理員置頂
    expect(cardOrder(container)).toEqual([
      '#clubs.listGroup.mine',
      'cap',
      'coach',
      '#clubs.listGroup.others',
      'admin',
      'mine-admin',
      'plain',
    ]);
  });
  it('右側破框浮水印：有封面鋪封面不放字，沒封面用名稱巨字；依分類標 data-cat；讀屏不念', async () => {
    vi.mocked(useViewer).mockReturnValue(listViewer(null));
    vi.mocked(loadTeams).mockResolvedValue([
      { id: 'pic', name: 'Pic club', active: true, type: 'leisure', image: 'https://img.example.com/a b"c.jpg' },
      { id: 'txt', name: 'Text club', active: true, type: 'education' },
      { id: 'bad', name: 'Bad url', active: true, type: 'none', image: 'javascript:alert(1)' },
    ]);
    const { container } = render(<TeamsPage />);
    await screen.findByRole('link', { name: /^Pic club/ });

    const pic = container.querySelector('[data-team-id="pic"]') as HTMLElement;
    expect(pic.dataset.cat).toBe('leisure');
    // 縮圖還沒載好：不開封面浮水印（CSS 背景圖沒有 lazy），也不顯示名稱巨字
    expect(pic.querySelector('.tc-wm-cover')).toBeNull();
    expect(pic.querySelector('.tc-wm')).toBeNull();
    expect(pic.style.getPropertyValue('--tc-wm-img')).toBe('');

    act(() => {
      pic.querySelector('.tc-row-thumb img')?.dispatchEvent(new Event('load'));
    });
    const cover = pic.querySelector(':scope > .tc-wm-cover') as HTMLElement | null;
    expect(cover?.getAttribute('aria-hidden')).toBe('true');
    expect(pic.querySelector('.tc-wm')).toBeNull();
    const imgVar = cover?.style.getPropertyValue('--tc-wm-img') ?? '';
    expect(imgVar.startsWith('url("https://img.example.com/')).toBe(true);
    // 引號不外洩主要靠 sanitizeHttpImageUrl 的 URL 正規化（" 變 %22）；replace 只是多一層保險，這裡驗結果
    expect(imgVar.slice(5, -2)).not.toMatch(/["\\]/);

    const txt = container.querySelector('[data-team-id="txt"]') as HTMLElement;
    expect(txt.dataset.cat).toBe('education');
    const wm = txt.querySelector(':scope > .tc-wm');
    expect(wm?.textContent).toBe('Text club');
    expect(wm?.getAttribute('aria-hidden')).toBe('true');
    expect(txt.querySelector('.tc-wm-cover')).toBeNull();
    expect(txt.style.getPropertyValue('--tc-wm-img')).toBe('');

    // 非 http(s) 封面視為沒有封面，退回名稱巨字
    const bad = container.querySelector('[data-team-id="bad"]') as HTMLElement;
    expect(bad.dataset.cat).toBe('none');
    expect(bad.querySelector('.tc-wm-cover')).toBeNull();
    expect(bad.querySelector('.tc-wm')?.textContent).toBe('Bad url');
  });
});
