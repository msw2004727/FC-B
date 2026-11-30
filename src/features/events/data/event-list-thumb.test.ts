import { describe, expect, it, vi } from 'vitest';
import {
  LIST_THUMB_JPEG_QUALITY,
  LIST_THUMB_SIZE,
  LIST_THUMB_WEBP_QUALITY,
  makeListThumb,
  type ListThumbCanvasLike,
} from './event-list-thumb';

function fakeCanvas(encode: (type: string, quality?: number) => string, withContext = true) {
  const draw = vi.fn();
  const toDataURL = vi.fn(encode);
  const sizes: Array<[number, number]> = [];
  const canvas: ListThumbCanvasLike & { _w: number; _h: number } = {
    _w: 0,
    _h: 0,
    get width() { return this._w; },
    set width(v: number) { this._w = v; },
    get height() { return this._h; },
    set height(v: number) { this._h = v; sizes.push([this._w, v]); },
    getContext: () => (withContext
      ? { imageSmoothingEnabled: false, imageSmoothingQuality: 'low', drawImage: draw }
      : null),
    toDataURL,
  };
  return { canvas, draw, toDataURL, sizes };
}

const COVER = 'data:image/webp;base64,COVER';
const loadCover = async () => ({ width: 1200, height: 450, naturalWidth: 1200, naturalHeight: 450 });

describe('makeListThumb', () => {
  it('從 1200×450 封面取中央 450 正方形，縮成 144×144 WebP q0.8', async () => {
    const { canvas, draw, toDataURL, sizes } = fakeCanvas((type) => `data:${type};base64,T`);
    const out = await makeListThumb(COVER, { loadImage: loadCover, createCanvas: () => canvas });
    expect(out).toBe('data:image/webp;base64,T');
    expect(LIST_THUMB_SIZE).toBe(144);
    expect(sizes[0]).toEqual([144, 144]);
    expect(draw).toHaveBeenCalledWith(expect.anything(), 375, 0, 450, 450, 0, 0, 144, 144);
    expect(toDataURL).toHaveBeenCalledTimes(1);
    expect(toDataURL).toHaveBeenCalledWith('image/webp', LIST_THUMB_WEBP_QUALITY);
    expect(LIST_THUMB_WEBP_QUALITY).toBe(0.8);
    // 用完歸零
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
  });

  it('不支援 WebP 編碼（canvas 回 PNG，iOS）時降級 JPEG q0.85', async () => {
    const { canvas, toDataURL } = fakeCanvas((type) => (
      type === 'image/webp' ? 'data:image/png;base64,P' : `data:${type};base64,J`
    ));
    const out = await makeListThumb(COVER, { loadImage: loadCover, createCanvas: () => canvas });
    expect(out).toBe('data:image/jpeg;base64,J');
    expect(toDataURL.mock.calls).toEqual([
      ['image/webp', LIST_THUMB_WEBP_QUALITY],
      ['image/jpeg', LIST_THUMB_JPEG_QUALITY],
    ]);
    expect(LIST_THUMB_JPEG_QUALITY).toBe(0.85);
  });

  it('連 JPEG 都編不出來時丟錯（由上傳端靜默略過），canvas 仍歸零', async () => {
    const { canvas } = fakeCanvas(() => 'data:image/png;base64,P');
    await expect(makeListThumb(COVER, { loadImage: loadCover, createCanvas: () => canvas }))
      .rejects.toThrow();
    expect(canvas.width).toBe(0);
  });

  it('直式來源取中央正方形；來源比 144 小時不放大', async () => {
    const tall = fakeCanvas((type) => `data:${type};base64,T`);
    await makeListThumb(COVER, {
      loadImage: async () => ({ width: 300, height: 500 }),
      createCanvas: () => tall.canvas,
    });
    expect(tall.draw).toHaveBeenCalledWith(expect.anything(), 0, 100, 300, 300, 0, 0, 144, 144);

    const small = fakeCanvas((type) => `data:${type};base64,T`);
    await makeListThumb(COVER, {
      loadImage: async () => ({ width: 200, height: 100 }),
      createCanvas: () => small.canvas,
    });
    expect(small.sizes[0]).toEqual([100, 100]);
  });

  it('解碼失敗、尺寸 0、沒有 2d context 都丟錯', async () => {
    const { canvas } = fakeCanvas((type) => `data:${type};base64,T`);
    await expect(makeListThumb(COVER, {
      loadImage: async () => { throw new Error('decode'); },
      createCanvas: () => canvas,
    })).rejects.toThrow();
    await expect(makeListThumb(COVER, {
      loadImage: async () => ({ width: 0, height: 0 }),
      createCanvas: () => canvas,
    })).rejects.toThrow();
    const noCtx = fakeCanvas((type) => `data:${type};base64,T`, false);
    await expect(makeListThumb(COVER, { loadImage: loadCover, createCanvas: () => noCtx.canvas }))
      .rejects.toThrow();
  });
});
