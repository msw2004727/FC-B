// 圖片沒填滿裁切框時的「毛玻璃」底（站長 12-09）：同一張圖等比鋪滿整框，畫到極小畫布（長邊 48px）、
// 做三次 3×3 盒狀模糊，再由呼叫端放大鋪滿。不用 ctx.filter（iOS Safari／LINE WebView 支援不一），
// 所有瀏覽器同一條路徑、預覽與輸出結果一致。

export interface FillRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const TINY_LONG_SIDE = 48;
const BLUR_PASSES = 3;

/** 圖片是否沒有蓋滿整個框（容許 0.5px 誤差）。 */
export function leavesGap(frameW: number, frameH: number, rect: FillRect): boolean {
  return rect.x > 0.5 || rect.y > 0.5
    || rect.x + rect.w < frameW - 0.5 || rect.y + rect.h < frameH - 0.5;
}

function boxBlur(data: Uint8ClampedArray, w: number, h: number) {
  const tmp = new Uint8ClampedArray(data.length);
  const pass = (src: Uint8ClampedArray, dst: Uint8ClampedArray, dx: number, dy: number) => {
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const a = (Math.max(0, y - dy) * w + Math.max(0, x - dx)) * 4;
        const b = (y * w + x) * 4;
        const c = (Math.min(h - 1, y + dy) * w + Math.min(w - 1, x + dx)) * 4;
        for (let i = 0; i < 4; i += 1) dst[b + i] = (src[a + i]! + src[b + i]! * 2 + src[c + i]!) / 4;
      }
    }
  };
  for (let n = 0; n < BLUR_PASSES; n += 1) {
    pass(data, tmp, 1, 0);
    pass(tmp, data, 0, 1);
  }
}

/**
 * 產生模糊底的小畫布；圖片本身有透明區（去背 logo）時回 null，維持原本的透明行為。
 * 呼叫端用 drawImage 把它放大到整個框（imageSmoothing 開著）。
 */
export function makeBlurFill(
  image: CanvasImageSource,
  naturalW: number,
  naturalH: number,
  frameW: number,
  frameH: number,
): HTMLCanvasElement | null {
  const k = TINY_LONG_SIDE / Math.max(frameW, frameH, 1);
  const tw = Math.max(2, Math.round(frameW * k));
  const th = Math.max(2, Math.round(frameH * k));
  const canvas = document.createElement('canvas');
  canvas.width = tw;
  canvas.height = th;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const s = Math.max(tw / naturalW, th / naturalH);
  ctx.drawImage(image, (tw - naturalW * s) / 2, (th - naturalH * s) / 2, naturalW * s, naturalH * s);

  // 讀不到像素（例如瀏覽器擋 getImageData）時放棄補底，照舊輸出，不讓上傳失敗。
  let pixels: ImageData;
  try {
    pixels = ctx.getImageData(0, 0, tw, th);
  } catch {
    return null;
  }
  const data = pixels.data;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i]! < 250) return null;
  }
  boxBlur(data, tw, th);
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}
