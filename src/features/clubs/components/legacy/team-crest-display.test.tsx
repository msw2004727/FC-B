// @vitest-environment jsdom
/** 隊徽顯示（站長 12-22）：列表縮圖、浮水印與俱樂部頁方框都讀隊徽；載入失敗換下一張，全部失敗才顯示首字。 */
import { cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LegacyTeamCard } from './LegacyTeamCard';
import { TeamDetailV2Header } from './TeamDetailV2Header';

const CREST = 'https://example.test/crest.webp';
const COVER = 'https://example.test/cover.webp';
const team = { id: 't1', name: '示範俱樂部', avatarUrl: CREST, image: COVER, imageVariants: { cover: COVER } };

afterEach(cleanup);

describe('俱樂部列表', () => {
  const show = (doc: Record<string, unknown>) => render(<LegacyTeamCard team={doc} onSelect={vi.fn()} />).container;
  const thumb = (root: Element) => root.querySelector<HTMLImageElement>('.tc-row-thumb img');
  const watermark = (root: Element) => root.querySelector<HTMLElement>('.tc-wm-cover')?.getAttribute('style') ?? '';

  it('縮圖用隊徽，載好後浮水印用同一張', () => {
    const root = show(team);
    expect(thumb(root)?.src).toBe(CREST);
    expect(watermark(root)).toBe('');
    fireEvent.load(thumb(root)!);
    expect(watermark(root)).toContain(CREST);
  });

  it('隊徽載入失敗換封面，浮水印用實際載入的那張；全部失敗顯示首字', () => {
    const root = show(team);
    fireEvent.error(thumb(root)!);
    expect(thumb(root)?.src).toBe(COVER);
    fireEvent.load(thumb(root)!);
    expect(watermark(root)).toContain(COVER);
    fireEvent.error(thumb(root)!);
    expect(thumb(root)).toBeNull();
    expect(watermark(root)).toBe('');
    expect(root.querySelector('.tc-row-initial')?.textContent).toBe('示');
  });

  it('同一張卡換成另一個俱樂部時，重新從新俱樂部的隊徽開始', () => {
    const view = render(<LegacyTeamCard team={team} onSelect={vi.fn()} />);
    fireEvent.error(thumb(view.container)!);
    fireEvent.load(thumb(view.container)!);
    const other = 'https://example.test/other.webp';
    view.rerender(<LegacyTeamCard team={{ id: 't2', name: '另一隊', avatarUrl: other, image: COVER }} onSelect={vi.fn()} />);
    expect(thumb(view.container)?.src).toBe(other);
    expect(watermark(view.container)).toBe('');
  });
});

describe('俱樂部頁上方', () => {
  it('方框用隊徽、背景用封面；隊徽載入失敗換下一張，全部失敗顯示首字', () => {
    const root = render(
      <TeamDetailV2Header
        {...({
          team, viewer: { uid: null, teamIds: new Set(), hasPermission: () => false }, tabs: [], activeTab: 'overview',
          memberCount: 1, eventCount: 0, compWin: { show: false, rate: null, mp: 0, ready: true },
          primaryAction: null, imageBusyKind: null, canEdit: false, locked: false,
        } as unknown as Parameters<typeof TeamDetailV2Header>[0])}
      />,
    ).container;
    const logo = () => root.querySelector<HTMLImageElement>('.td-v2-hero-logo img');
    expect(logo()?.src).toBe(CREST);
    expect(root.querySelector<HTMLImageElement>('.td-v2-hero-cover')?.src).toBe(COVER);
    fireEvent.error(logo()!);
    expect(logo()?.src).toBe(COVER);
    fireEvent.error(logo()!);
    expect(logo()).toBeNull();
    expect(root.querySelector('.td-v2-hero-logo span')?.textContent).toBe('示');
  });
});
