import { afterEach, describe, expect, it, vi } from 'vitest';
import { leavesGap, makeBlurFill } from './blur-fill';

function stubContext(alpha = 255) {
  const pixels = { data: new Uint8ClampedArray(48 * 18 * 4).fill(alpha) };
  const ctx = {
    drawImage: vi.fn(),
    getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => {
      pixels.data = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < pixels.data.length; i += 4) {
        pixels.data[i] = i % 8 === 0 ? 200 : 40;
        pixels.data[i + 3] = alpha;
      }
      return pixels;
    }),
    putImageData: vi.fn(),
    imageSmoothingEnabled: false,
    imageSmoothingQuality: 'low',
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  return { ctx, pixels };
}

afterEach(() => vi.restoreAllMocks());

describe('leavesGap', () => {
  it('圖片蓋滿（含 0.5px 誤差）不算空白', () => {
    expect(leavesGap(1200, 450, { x: 0, y: -10, w: 1200, h: 470 })).toBe(false);
    expect(leavesGap(1200, 450, { x: 0.4, y: 0, w: 1199.4, h: 450 })).toBe(false);
  });

  it('任一邊露出空白就算', () => {
    expect(leavesGap(1200, 450, { x: 400, y: 0, w: 400, h: 450 })).toBe(true);
    expect(leavesGap(900, 900, { x: 0, y: 200, w: 900, h: 500 })).toBe(true);
    expect(leavesGap(1200, 450, { x: -10, y: 0, w: 1200, h: 450 })).toBe(true);
  });
});

describe('makeBlurFill', () => {
  const image = {} as CanvasImageSource;

  it('長邊縮到 48px、圖等比鋪滿置中，模糊後寫回', () => {
    const { ctx, pixels } = stubContext();
    const canvas = makeBlurFill(image, 472, 630, 1200, 450);
    expect(canvas).not.toBeNull();
    expect([canvas!.width, canvas!.height]).toEqual([48, 18]);
    // 直式 472×630 鋪滿 48×18：以寬為準，垂直置中（上下超出）。
    const [, dx, dy, dw, dh] = ctx.drawImage.mock.calls[0]!;
    expect(dx).toBeCloseTo(0);
    expect(dw).toBeCloseTo(48);
    expect(dh).toBeCloseTo(48 * 630 / 472);
    expect(dy).toBeCloseTo((18 - 48 * 630 / 472) / 2);
    expect(ctx.putImageData).toHaveBeenCalledWith(pixels, 0, 0);
    // 盒狀模糊會把交錯的 200／40 拉近。
    const reds = [...pixels.data].filter((_, i) => i % 4 === 0);
    expect(Math.max(...reds) - Math.min(...reds)).toBeLessThan(160);
  });

  it('圖片有透明區（去背 logo）不補底', () => {
    const { ctx } = stubContext(120);
    expect(makeBlurFill(image, 900, 900, 900, 900)).toBeNull();
    expect(ctx.putImageData).not.toHaveBeenCalled();
  });

  it('讀不到像素時放棄補底、不丟錯', () => {
    const { ctx } = stubContext();
    ctx.getImageData.mockImplementation(() => { throw new DOMException('tainted', 'SecurityError'); });
    expect(makeBlurFill(image, 1600, 900, 1200, 450)).toBeNull();
  });
});
