import { cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { TimelineEventCard, type LegacyEventDoc } from './TimelineEventCard';

function event(overrides: Record<string, unknown> = {}): LegacyEventDoc {
  return {
    id: 'ev-1',
    title: '練球',
    status: 'open',
    date: '2030/10/19 18:00~20:00',
    location: '台北市大安運動中心',
    type: 'play',
    sportTag: 'football',
    max: 10,
    current: 0,
    ...overrides,
  } as LegacyEventDoc;
}

function rowNames(ev: LegacyEventDoc): string[] {
  const { container, unmount } = render(
    <TimelineEventCard
      event={ev}
      viewerUid={null}
      viewerRoleLevel={0}
      viewerRegistrations={[]}
      isPending={false}
      isFavorited={false}
      onSelect={() => undefined}
      onToggleFavorite={() => undefined}
    />,
  );
  const names = (container.querySelector('.tl-event-row')?.className ?? '').split(/\s+/).filter(Boolean);
  unmount();
  return names;
}

afterEach(() => {
  cleanup();
});

describe('TimelineEventCard 活動分類', () => {
  it('beginner → tl-type-beginner、high-intensity → tl-type-high-intensity', () => {
    const beginner = rowNames(event({ intensityLevel: 'beginner' }));
    expect(beginner).toContain('tl-type-play');
    expect(beginner).toContain('tl-type-beginner');
    expect(beginner).not.toContain('tl-type-high-intensity');

    const high = rowNames(event({ intensityLevel: 'high-intensity' }));
    expect(high).toContain('tl-type-high-intensity');
    expect(high).not.toContain('tl-type-beginner');
  });

  it('女生專屬加上分類只留 tl-type-female-only', () => {
    const names = rowNames(event({
      intensityLevel: 'high-intensity',
      genderRestrictionEnabled: true,
      allowedGender: '女',
    }));
    expect(names).toContain('tl-type-female-only');
    expect(names).not.toContain('tl-type-beginner');
    expect(names).not.toContain('tl-type-high-intensity');
  });

  it('外部活動不加分類 class', () => {
    const names = rowNames(event({
      type: 'external',
      intensityLevel: 'beginner',
      genderRestrictionEnabled: true,
      allowedGender: '女',
    }));
    expect(names).toContain('tl-type-external');
    expect(names).not.toContain('tl-type-beginner');
    expect(names).not.toContain('tl-type-high-intensity');
    expect(names).not.toContain('tl-type-female-only');
  });
});

describe('TimelineEventCard 列表縮圖', () => {
  function thumbSrc(ev: LegacyEventDoc): string | null {
    const { container, unmount } = render(
      <TimelineEventCard
        event={ev}
        viewerUid={null}
        viewerRoleLevel={0}
        viewerRegistrations={[]}
        isPending={false}
        isFavorited={false}
        onSelect={() => undefined}
        onToggleFavorite={() => undefined}
      />,
    );
    const src = container.querySelector('.tl-event-thumb img')?.getAttribute('src') ?? null;
    unmount();
    return src;
  }

  it('預設封面改用打包小圖（資料不變）', () => {
    const ev = event({ image: 'https://toosterx.com/LOGO/Nocoverimage%20set.png?v=0.20261020' });
    const src = thumbSrc(ev);
    expect(src).toContain('default-cover-thumb');
    expect(src).not.toContain('Nocoverimage');
    expect(ev.image).toBe('https://toosterx.com/LOGO/Nocoverimage%20set.png?v=0.20261020');
  });

  function renderCard(ev: LegacyEventDoc) {
    return render(
      <TimelineEventCard
        event={ev}
        viewerUid={null}
        viewerRoleLevel={0}
        viewerRegistrations={[]}
        isPending={false}
        isFavorited={false}
        onSelect={() => undefined}
        onToggleFavorite={() => undefined}
      />,
    );
  }

  const cover = 'https://firebasestorage.googleapis.com/v0/b/x/o/c.webp?token=c';
  const list = 'https://firebasestorage.googleapis.com/v0/b/x/o/l.webp?token=l';

  it('縮圖 B 案：listOf 等於目前主圖時用小圖', () => {
    expect(thumbSrc(event({ image: cover, imageVariants: { cover, list, listOf: cover } }))).toBe(list);
  });

  it('縮圖 B 案：listOf 不符或 list 不是 https 時用主圖', () => {
    expect(thumbSrc(event({ image: cover, imageVariants: { cover, list, listOf: 'https://x/old' } }))).toBe(cover);
    expect(thumbSrc(event({ image: cover, imageVariants: { cover, list: 'http://x/l.webp', listOf: cover } }))).toBe(cover);
  });

  it('縮圖 B 案：小圖載入失敗退回主圖，主圖再失敗才隱藏縮圖', async () => {
    const { container } = renderCard(event({ image: cover, imageVariants: { cover, list, listOf: cover } }));
    const img = () => container.querySelector('.tl-event-thumb img');
    expect(img()?.getAttribute('src')).toBe(list);
    fireEvent.error(img()!);
    await Promise.resolve();
    expect(img()?.getAttribute('src')).toBe(cover);
    expect(container.querySelector('.tl-gbar-wrap')?.classList.contains('is-no-thumb')).toBe(false);
    fireEvent.error(img()!);
    await Promise.resolve();
    expect(img()).toBeNull();
    expect(container.querySelector('.tl-gbar-wrap')?.classList.contains('is-no-thumb')).toBe(true);
  });

  it('沒有小圖時主圖失敗照舊隱藏', async () => {
    const { container } = renderCard(event({ image: cover }));
    fireEvent.error(container.querySelector('.tl-event-thumb img')!);
    await Promise.resolve();
    expect(container.querySelector('.tl-event-thumb img')).toBeNull();
  });

  it('imageVariants.cover 優先順序不變；一般封面照原網址', () => {
    const cover = 'https://firebasestorage.googleapis.com/v0/b/x/o/c.jpg';
    expect(thumbSrc(event({ image: 'LOGO/Nocoverimage%20set.png', imageVariants: { cover } }))).toBe(cover);
  });
});
