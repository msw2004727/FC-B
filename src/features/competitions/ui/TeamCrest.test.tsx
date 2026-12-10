import { fireEvent, render } from '@testing-library/preact';
import { describe, expect, it } from 'vitest';
import { FIREBASE_CONFIG } from '@/data/firebase-config';
import { UPLOAD_STORAGE_BUCKET } from '@/data/storage';
import { crestIndex } from '../data/present';
import { CREST_SIZES, CREST_UPLOAD_BUCKET, crestFontSize, crestFromEntry, isInlinePngCrest, isProjectStorageDownloadUrl, TeamCrest } from './TeamCrest';

const BUCKET = FIREBASE_CONFIG.storageBucket;
const STORAGE_URL = `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/crests%2Fa.png?alt=media&token=t`;

describe('TeamCrest', () => {
  it('沒有網址時用首字與隊 id 的底色', () => {
    const view = render(<TeamCrest teamId="club_bird" name="  青鳥隊" teamLogo={null} size={32} />);
    expect(view.container.querySelector('img')).toBeNull();
    const mark = view.container.querySelector('.cp3-crest');
    expect(mark?.textContent).toBe('青');
    expect(mark?.className).toContain(`cp3-crest--c${crestIndex('club_bird')}`);
    expect(mark?.getAttribute('style')?.replace(/\s/g, '')).toContain('width:32px');
    expect(mark?.getAttribute('aria-hidden')).toBe('true');
  });

  it('同 id 同色，跟顯示名字無關', () => {
    const first = render(<TeamCrest teamId="club_same" name="海風隊" teamLogo={null} size={64} />);
    const second = render(<TeamCrest teamId="club_same" name="完全不同的隊名" teamLogo={null} size={20} />);
    const classOf = (node: Element): string => node.querySelector('.cp3-crest')?.className ?? '';
    expect(classOf(first.container)).toBe(classOf(second.container));
    expect(classOf(first.container)).toContain(`cp3-crest--c${crestIndex('club_same')}`);
  });

  it('本專案 Storage 網址用 lazy 圖片；載入失敗退回首字', () => {
    const view = render(<TeamCrest teamId="club_wind" name="海風隊" teamLogo={STORAGE_URL} size={48} />);
    const img = view.container.querySelector('img');
    expect(img?.getAttribute('loading')).toBe('lazy');
    expect(img?.getAttribute('alt')).toBe('');
    expect(img?.getAttribute('src')).toBe(STORAGE_URL);
    if (!img) throw new Error('缺圖片');
    fireEvent.error(img);
    expect(view.container.querySelector('img')).toBeNull();
    const mark = view.container.querySelector('.cp3-crest');
    expect(mark?.textContent).toBe('海');
    expect(mark?.className).toContain(`cp3-crest--c${crestIndex('club_wind')}`);
    expect(mark?.getAttribute('style')?.replace(/\s/g, '')).toContain('width:48px');
  });

  it('其他網址直接用首字底色，不畫圖片', () => {
    const foreign = [
      '#crest',
      'https://example.com/a.png',
      'http://firebasestorage.googleapis.com/v0/b/' + BUCKET + '/o/a.png',
      'https://firebasestorage.googleapis.com/v0/b/other-bucket/o/a.png',
      'https://firebasestorage.googleapis.com.evil/v0/b/' + BUCKET + '/o/a.png',
      'https://user:pw@firebasestorage.googleapis.com/v0/b/' + BUCKET + '/o/a.png',
      'https://firebasestorage.googleapis.com:8443/v0/b/' + BUCKET + '/o/a.png',
    ];
    for (const url of foreign) {
      expect(isProjectStorageDownloadUrl(url)).toBe(false);
      const view = render(<TeamCrest teamId="club_wind" name="海風隊" teamLogo={url} size={32} />);
      expect(view.container.querySelector('img')).toBeNull();
      expect(view.container.querySelector('.cp3-crest')?.textContent).toBe('海');
      view.unmount();
    }
    expect(isProjectStorageDownloadUrl(STORAGE_URL)).toBe(true);
  });

  it('內嵌 PNG 畫成圖片；SVG 與過長 data URI 退回首字', () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    expect(isInlinePngCrest(png)).toBe(true);
    expect(isProjectStorageDownloadUrl(png)).toBe(false);
    const view = render(<TeamCrest teamId="club_png" name="雷霆隊" teamLogo={png} size={22} />);
    expect(view.container.querySelector('img')?.getAttribute('src')).toBe(png);
    view.unmount();
    for (const url of [
      'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',
      `data:image/png;base64,${'A'.repeat(5000)}`,
    ]) {
      expect(isInlinePngCrest(url)).toBe(false);
      const rejected = render(<TeamCrest teamId="club_png" name="雷霆隊" teamLogo={url} size={22} />);
      expect(rejected.container.querySelector('img')).toBeNull();
      expect(rejected.container.querySelector('.cp3-crest')?.textContent).toBe('雷');
      rejected.unmount();
    }
  });

  it('每一種尺寸都畫得出圓形框', () => {
    for (const size of CREST_SIZES) {
      const view = render(<TeamCrest teamId="club_size" name="晨星隊" teamLogo={null} size={size} />);
      expect(view.container.querySelector('.cp3-crest')?.getAttribute('style')?.replace(/\s/g, '')).toContain(`width:${size}px`);
      view.unmount();
    }
  });

  it('文字章字級照表：48→19、44→17、28→13、24→12，表外照 0.48 四捨五入', () => {
    expect([48, 44, 28, 24, 64, 32, 22, 20].map((size) => crestFontSize(size as (typeof CREST_SIZES)[number])))
      .toEqual([19, 17, 13, 12, 31, 15, 11, 10]);
    const view = render(<TeamCrest teamId="club_size" name="晨星隊" teamLogo={null} size={24} />);
    expect(view.container.querySelector('.cp3-crest')?.getAttribute('style')?.replace(/\s/g, '')).toContain('font-size:12px');
  });

  it('首字跟畫面顯示的隊名一致；報隊資料只補隊徽與隊 id', () => {
    const entries = [{ id: 'en_b', teamId: 'club_g', name: '舊隊名', teamLogo: null }] as unknown as Parameters<typeof crestFromEntry>[2];
    expect(crestFromEntry('en_b', '銀河隊', entries)).toEqual({ teamId: 'club_g', name: '銀河隊', teamLogo: null, dot: null });
    expect(crestFromEntry('en_b', '', entries).name).toBe('舊隊名');
    expect(crestFromEntry('en_x', '雷霆隊', entries)).toEqual({ teamId: 'en_x', name: '雷霆隊', teamLogo: null, dot: null });
  });
});

describe('TeamCrest 小組小點（站長 12-10 第二版）', () => {
  it('給 dot：隊徽外包 .cp3-cw，右上角畫該色小點；尺寸照隊徽算（24→9px，48→17px，20→8px）', () => {
    const view = render(<TeamCrest teamId="club_fe" name="台北飛鷹 A隊" teamLogo={null} size={24} dot="#ef4444" />);
    const wrap = view.container.firstElementChild as HTMLElement;
    expect(wrap.className).toBe('cp3-cw');
    expect(wrap.querySelector('.cp3-crest')?.textContent).toBe('台');
    const dot = wrap.querySelector('.cp3-sg') as HTMLElement;
    expect(dot.textContent).toBe('');
    expect(dot.getAttribute('aria-hidden')).toBe('true');
    const style = dot.getAttribute('style')?.replace(/\s/g, '') ?? '';
    expect(style).toContain('width:9px');
    expect(style).toContain('background:rgb(239,68,68)');
    view.unmount();
    const sizeOf = (size: 48 | 20): string => render(<TeamCrest teamId="c" name="n" teamLogo={null} size={size} dot="#3b82f6" />)
      .container.querySelector('.cp3-sg')?.getAttribute('style')?.replace(/\s/g, '') ?? '';
    expect(sizeOf(48)).toContain('width:17px');
    expect(sizeOf(20)).toContain('width:8px');
  });

  it('有圖片隊徽也畫小點', () => {
    const view = render(<TeamCrest teamId="club_fe" name="台北飛鷹" teamLogo={STORAGE_URL} size={28} dot="#22c55e" />);
    expect(view.container.querySelector('.cp3-cw img.cp3-crest')).not.toBeNull();
    expect(view.container.querySelector('.cp3-sg')).not.toBeNull();
  });

  it('沒有 dot（null、省略）：不畫小點、不包外層', () => {
    for (const dot of [undefined, null]) {
      const view = render(<TeamCrest teamId="club_hf" name="海風隊" teamLogo={null} size={24} dot={dot} />);
      expect(view.container.querySelector('.cp3-cw')).toBeNull();
      expect(view.container.querySelector('.cp3-sg')).toBeNull();
      expect((view.container.firstElementChild as HTMLElement).classList.contains('cp3-crest')).toBe(true);
      view.unmount();
    }
  });

  it('crestFromEntry 帶出小組名與小點：同俱樂部兩組才有點，舊報隊沒有', () => {
    const base = { dvId: 'dv', status: 'approved' as const, rosterCount: 0, rosterConfirmed: false, teamLogo: null };
    const rows = [
      { ...base, id: 'en_1', teamId: 'club_fe', name: '台北飛鷹 A隊', subgroupName: 'A隊' },
      { ...base, id: 'en_2', teamId: 'club_fe', name: '台北飛鷹 B隊', subgroupName: 'B隊' },
      { ...base, id: 'en_3', teamId: 'club_hf', name: '海風隊' },
    ];
    expect(crestFromEntry('en_1', '台北飛鷹 A隊', rows)).toMatchObject({ subgroupName: 'A隊', dot: '#ef4444' });
    expect(crestFromEntry('en_2', '台北飛鷹 B隊', rows).dot).toBe('#3b82f6');
    expect(crestFromEntry('en_3', '海風隊', rows)).toMatchObject({ subgroupName: undefined, dot: null });
  });
});

describe('isProjectStorageDownloadUrl 上傳 bucket', () => {
  const uploadUrl = 'https://firebasestorage.googleapis.com/v0/b/fc-football-6c8dc-asia-east1/o/images%2Fteams%2Fx_avatar_1.webp?alt=media&token=t';

  it('上傳 bucket 的下載網址視為本專案 Storage，元件畫出圖片', () => {
    expect(isProjectStorageDownloadUrl(uploadUrl)).toBe(true);
    const view = render(<TeamCrest teamId="club_upload" name="上傳隊" teamLogo={uploadUrl} size={28} />);
    expect(view.container.querySelector('img')?.getAttribute('src')).toBe(uploadUrl);
  });

  it('其他 bucket 退回首字', () => {
    const otherUrl = 'https://firebasestorage.googleapis.com/v0/b/other-project.appspot.com/o/images%2Fteams%2Fx_avatar_1.webp?alt=media&token=t';
    expect(isProjectStorageDownloadUrl(otherUrl)).toBe(false);
    const view = render(<TeamCrest teamId="club_other" name="外部隊" teamLogo={otherUrl} size={28} />);
    expect(view.container.querySelector('img')).toBeNull();
    expect(view.container.querySelector('.cp3-crest')?.textContent).toBe('外');
  });

  it('只有 bucket 路徑而沒有物件名時不算下載網址', () => {
    expect(isProjectStorageDownloadUrl('https://firebasestorage.googleapis.com/v0/b/fc-football-6c8dc-asia-east1/o/')).toBe(false);
  });

  it('CREST_UPLOAD_BUCKET 與 UPLOAD_STORAGE_BUCKET 一致', () => {
    expect(CREST_UPLOAD_BUCKET).toBe(UPLOAD_STORAGE_BUCKET.replace(/^gs:\/\//, ''));
  });
});
