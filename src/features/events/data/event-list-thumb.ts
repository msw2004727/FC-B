/**
 * 活動列表小圖（縮圖 B 案）：從裁好的封面（1200×450）取中央正方形，縮成 144×144（48px @3x）。
 * - WebP 品質 0.8；環境不支援 WebP 編碼（iOS Safari、舊 LINE WebView 的 canvas 會回 PNG）時降級 JPEG 0.85。
 * - 只在上傳封面時由 event-cover-upload 動態載入，不進列表與首頁分塊。
 * - 失敗一律丟錯，由呼叫端吞掉（小圖是附加物，不擋主圖）。
 * - 依賴可注入（loadImage／createCanvas），單元測試不需要真的 canvas。
 */
import type { CompressImageLike } from '@/core/image-compress';

export const LIST_THUMB_SIZE = 144;
export const LIST_THUMB_WEBP_QUALITY = 0.8;
export const LIST_THUMB_JPEG_QUALITY = 0.85;

export interface ListThumbContextLike {
  imageSmoothingEnabled: boolean;
  imageSmoothingQuality: string;
  drawImage(image: never, sx: number, sy: number, sw: number, sh: number,
    dx: number, dy: number, dw: number, dh: number): void;
}

export interface ListThumbCanvasLike {
  width: number;
  height: number;
  getContext(kind: '2d'): ListThumbContextLike | null;
  toDataURL(type: string, quality?: number): string;
}

export interface ListThumbDeps {
  loadImage?: (src: string) => Promise<CompressImageLike>;
  createCanvas?: () => ListThumbCanvasLike;
}

const WEBP_DATA_URL = /^data:image\/webp[;,]/i;
const JPEG_DATA_URL = /^data:image\/jpeg[;,]/i;

function defaultLoadImage(src: string): Promise<CompressImageLike> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('list thumb decode failed'));
    img.src = src;
  });
}

function defaultCreateCanvas(): ListThumbCanvasLike {
  return document.createElement('canvas') as unknown as ListThumbCanvasLike;
}

/** 中央正方形裁切＋縮小（來源比目標小時不放大）。回傳 WebP 或 JPEG data URL。 */
export async function makeListThumb(
  dataUrl: string,
  deps: ListThumbDeps = {},
  size: number = LIST_THUMB_SIZE,
): Promise<string> {
  const image = await (deps.loadImage ?? defaultLoadImage)(dataUrl);
  try {
    return drawListThumb(image, deps, size);
  } finally {
    // 預設 loader 建的 Image：畫完移除 src，讓 1200×450 的解碼點陣圖可以早點釋放（用 removeAttribute，
    // 不設成空字串：部分舊瀏覽器 src="" 會改去請求目前頁面）。
    if (!deps.loadImage && image instanceof HTMLImageElement) image.removeAttribute('src');
  }
}

function drawListThumb(image: CompressImageLike, deps: ListThumbDeps, size: number): string {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  const side = Math.min(width, height);
  if (!Number.isFinite(side) || side <= 0) throw new Error('list thumb source size invalid');
  const target = Math.max(1, Math.round(Math.min(size, side)));

  const canvas = (deps.createCanvas ?? defaultCreateCanvas)();
  try {
    canvas.width = target;
    canvas.height = target;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas 2d context unavailable');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      image as never,
      (width - side) / 2, (height - side) / 2, side, side,
      0, 0, target, target,
    );
    const webp = canvas.toDataURL('image/webp', LIST_THUMB_WEBP_QUALITY);
    if (WEBP_DATA_URL.test(webp)) return webp;
    const jpeg = canvas.toDataURL('image/jpeg', LIST_THUMB_JPEG_QUALITY);
    if (JPEG_DATA_URL.test(jpeg)) return jpeg;
    throw new Error('list thumb encode failed');
  } finally {
    // 同 image-compress F14：用完把寬高歸零，讓瀏覽器盡早釋放記憶體。
    canvas.width = 0;
    canvas.height = 0;
  }
}
