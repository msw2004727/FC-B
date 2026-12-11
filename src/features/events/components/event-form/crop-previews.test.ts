import { describe, expect, it } from 'vitest';
import { cropPreviewsHeight } from './crop-previews';

describe('cropPreviewsHeight', () => {
  it('取最高的縮影加上標題與說明字的高度', () => {
    expect(cropPreviewsHeight([
      { label: '詳細頁', layout: 'full', aspect: 8 / 3 },
      { label: '分享卡', layout: 'full', aspect: 8 / 3, below: 2 },
    ], 150)).toBe(75 + Math.round(148 / (8 / 3)) + 40);
    expect(cropPreviewsHeight([
      { label: '頂欄', layout: 'avatar', aspect: 1, size: 32 },
      { label: '身份卡', layout: 'avatar', aspect: 1, size: 58 },
    ], 112)).toBe(75 + 76);
    expect(cropPreviewsHeight([{ label: '列表', layout: 'thumb', aspect: 1, size: 30 }], 112)).toBe(75 + 66);
  });
});
