import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';

const overlay = vi.hoisted(() => ({
  push: vi.fn(),
  release: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('@/core/overlay-back', () => ({ pushOverlay: overlay.push }));
vi.mock('@/ui/Toast', () => ({ toast: { show: overlay.toast } }));

import { ImageCropper, type ImageCropperOptions } from './ImageCropper';

class TestImage {
  static instances: TestImage[] = [];
  static automatic = true;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 1600;
  naturalHeight = 900;
  width = 1600;
  height = 900;
  private url = '';

  constructor() {
    TestImage.instances.push(this);
  }

  get src() { return this.url; }

  set src(value: string) {
    this.url = value;
    if (TestImage.automatic) {
      queueMicrotask(() => this.onload?.());
    }
  }
}

const context = {
  save: vi.fn(),
  restore: vi.fn(),
  translate: vi.fn(),
  rotate: vi.fn(),
  drawImage: vi.fn(),
  fillRect: vi.fn(),
  imageSmoothingEnabled: false,
  imageSmoothingQuality: 'low',
  fillStyle: '',
};

const options: ImageCropperOptions = {
  aspectRatio: 8 / 3,
  outputWidth: 1200,
  outputHeight: 450,
  outputType: 'image/webp',
  quality: 0.9,
  title: '活動封面 1/2',
  subtitle: '會用在活動詳細頁、活動卡片與分享預覽。',
  targetLabel: '活動封面',
  recommendedSize: '800 x 300',
  aspectLabel: '8:3',
  confirmText: '下一步',
  cancelText: '取消',
};

beforeEach(() => {
  vi.clearAllMocks();
  document.documentElement.lang = 'zh-TW';
  TestImage.instances = [];
  TestImage.automatic = true;
  vi.stubGlobal('Image', TestImage);
  overlay.push.mockReturnValue(overlay.release);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue(context as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL')
    .mockReturnValue('data:image/webp;base64,RESULT');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function ready() {
  await waitFor(() => {
    expect(document.querySelector('.image-cropper-image')).not.toBeNull();
  });
}

describe('ImageCropper', () => {
  it('portal 包覆 legacy-ui，照 A 渲染標題、按鈕與框線說明', async () => {
    const { container } = render(
      <ImageCropper src="data:image/png;base64,SOURCE" options={options}
        onCancel={vi.fn()} onConfirm={vi.fn()} />,
    );
    expect(container.querySelector('.image-cropper-overlay')).toBeNull();
    expect(document.body.querySelector('.legacy-ui.image-cropper-open .image-cropper-overlay'))
      .not.toBeNull();
    expect(screen.getByText('活動封面 1/2')).toBeTruthy();
    expect(screen.getByText('會用在活動詳細頁、活動卡片與分享預覽。')).toBeTruthy();
    expect(screen.getByRole('button', { name: '下一步' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '取消' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '旋轉' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '重設' })).toBeTruthy();
    await ready();
    expect(screen.getByText('活動封面 / 建議 800 x 300 / 8:3')).toBeTruthy();
  });

  it('取消與關閉鈕會呼叫 onCancel 並釋放 overlay', () => {
    const onCancel = vi.fn();
    const first = render(
      <ImageCropper src="data:image/png;base64,SOURCE" options={options}
        onCancel={onCancel} onConfirm={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(overlay.release).toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    first.unmount();

    render(
      <ImageCropper src="data:image/png;base64,SOURCE" options={options}
        onCancel={onCancel} onConfirm={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it('返回鍵透過 pushOverlay 取消', () => {
    const onCancel = vi.fn();
    render(
      <ImageCropper src="data:image/png;base64,SOURCE" options={options}
        onCancel={onCancel} onConfirm={vi.fn()} />,
    );
    const back = overlay.push.mock.calls[0]?.[0] as () => boolean;
    act(() => { expect(back()).toBe(true); });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('確認依指定尺寸、格式與品質輸出，呼叫 onConfirm', async () => {
    const sizes: number[][] = [];
    vi.mocked(HTMLCanvasElement.prototype.toDataURL).mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      sizes.push([this.width, this.height]);
      return 'data:image/webp;base64,RESULT';
    });
    const onConfirm = vi.fn();
    render(
      <ImageCropper src="data:image/png;base64,SOURCE" options={options}
        onCancel={vi.fn()} onConfirm={onConfirm} />,
    );
    await ready();
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    expect(context.drawImage).toHaveBeenCalled();
    expect(sizes).toEqual([[1200, 450]]);
    expect(HTMLCanvasElement.prototype.toDataURL).toHaveBeenCalledWith('image/webp', 0.9);
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith('data:image/webp;base64,RESULT');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('WebP 不受支援時退回 JPEG', async () => {
    vi.mocked(HTMLCanvasElement.prototype.toDataURL)
      .mockReturnValueOnce('data:image/png;base64,PNG')
      .mockReturnValueOnce('data:image/jpeg;base64,JPEG');
    const onConfirm = vi.fn();
    render(
      <ImageCropper src="data:image/png;base64,SOURCE" options={options}
        onCancel={vi.fn()} onConfirm={onConfirm} />,
    );
    await ready();
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    expect(HTMLCanvasElement.prototype.toDataURL).toHaveBeenLastCalledWith('image/jpeg', 0.9);
    expect(onConfirm).toHaveBeenCalledWith('data:image/jpeg;base64,JPEG');
  });

  it('JPEG 輸出先填白底；尺寸與品質遵守 A 邊界', async () => {
    const sizes: number[][] = [];
    vi.mocked(HTMLCanvasElement.prototype.toDataURL).mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      sizes.push([this.width, this.height]);
      return 'data:image/jpeg;base64,JPEG';
    });
    render(
      <ImageCropper src="data:image/png;base64,SOURCE"
        options={{ ...options, outputType: 'image/jpeg', outputWidth: 10, outputHeight: 9000, quality: 0.1 }}
        onCancel={vi.fn()} onConfirm={vi.fn()} />,
    );
    await ready();
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    expect(sizes).toEqual([[320, 2400]]);
    expect(context.fillStyle).toBe('#fff');
    expect(context.fillRect).toHaveBeenCalledWith(0, 0, 320, 2400);
    expect(HTMLCanvasElement.prototype.toDataURL).toHaveBeenCalledWith('image/jpeg', 0.5);
  });

  it('縮小沒填滿時，預覽與輸出都先鋪毛玻璃底再畫圖；填滿時不鋪', async () => {
    const pixelApi = {
      getImageData: vi.fn((_x: number, _y: number, w: number, h: number) =>
        ({ data: new Uint8ClampedArray(w * h * 4).fill(255) })),
      putImageData: vi.fn(),
    };
    Object.assign(context, pixelApi);
    try {
      render(
        <ImageCropper src="data:image/png;base64,SOURCE" options={options}
          onCancel={vi.fn()} onConfirm={vi.fn()} />,
      );
      await ready();
      const fill = document.querySelector('.image-cropper-fill') as HTMLCanvasElement;
      expect(fill.hidden).toBe(true);

      fireEvent.input(screen.getByRole('slider'), { target: { value: '50' } });
      expect(fill.hidden).toBe(false);

      context.drawImage.mockClear();
      fireEvent.click(screen.getByRole('button', { name: '下一步' }));
      const calls = context.drawImage.mock.calls;
      const bgIndex = calls.findIndex((call) =>
        call[0] instanceof HTMLCanvasElement && call.length === 5
        && call[3] === 1200 && call[4] === 450);
      const imageIndex = calls.findIndex((call) => call.length === 9);
      expect(bgIndex).toBeGreaterThanOrEqual(0);
      expect(imageIndex).toBeGreaterThan(bgIndex);
    } finally {
      for (const key of Object.keys(pixelApi)) delete (context as Record<string, unknown>)[key];
    }
  });

  it('預覽毛玻璃底同一張圖只算一次；旋轉後改用旋轉後的圖重算，輸出底也用同一張', async () => {
    const pixelApi = {
      getImageData: vi.fn((_x: number, _y: number, w: number, h: number) =>
        ({ data: new Uint8ClampedArray(w * h * 4).fill(255) })),
      putImageData: vi.fn(),
    };
    Object.assign(context, pixelApi);
    // 鋪底的小畫布第一筆 drawImage：(來源圖, dx, dy, dw, dh)。
    const fillSources = () => context.drawImage.mock.calls
      .filter((call) => call[0] instanceof TestImage && call.length === 5)
      .map((call) => call[0]);
    try {
      render(
        <ImageCropper src="data:image/png;base64,SOURCE" options={options}
          onCancel={vi.fn()} onConfirm={vi.fn()} />,
      );
      await ready();
      const slider = screen.getByRole('slider');
      fireEvent.input(slider, { target: { value: '50' } });
      fireEvent.input(slider, { target: { value: '45' } });
      fireEvent.input(slider, { target: { value: '40' } });
      const viewport = document.querySelector('.image-cropper-viewport')!;
      fireEvent.wheel(viewport, { deltaY: 1, clientX: 50, clientY: 50 });
      expect(pixelApi.getImageData).toHaveBeenCalledTimes(1);
      expect(fillSources()).toEqual([TestImage.instances[0]]);

      fireEvent.click(screen.getByRole('button', { name: '旋轉' }));
      await waitFor(() => expect(TestImage.instances).toHaveLength(2));
      await ready();
      fireEvent.input(screen.getByRole('slider'), { target: { value: '30' } });
      const rotated = TestImage.instances[1];
      expect(pixelApi.getImageData).toHaveBeenCalledTimes(2);
      expect(fillSources().at(-1)).toBe(rotated);

      context.drawImage.mockClear();
      fireEvent.click(screen.getByRole('button', { name: '下一步' }));
      expect(fillSources()).toEqual([rotated]);
    } finally {
      for (const key of Object.keys(pixelApi)) delete (context as Record<string, unknown>)[key];
    }
  });

  it('有給 previews 時顯示「實際呈現」縮影，縮放時縮影跟著變；沒給時不顯示', async () => {
    const first = render(
      <ImageCropper src="data:image/png;base64,SOURCE" options={options}
        onCancel={vi.fn()} onConfirm={vi.fn()} />,
    );
    await ready();
    expect(document.querySelector('.icp-rail')).toBeNull();
    expect(document.querySelector('.image-cropper-panel--previews')).toBeNull();
    first.unmount();

    render(
      <ImageCropper src="data:image/png;base64,SOURCE"
        options={{
          ...options,
          previews: [
            { label: '活動詳細頁', layout: 'full', aspect: 2.5, radius: 14 },
            { label: '活動列表', layout: 'thumb', aspect: 1, size: 48, radius: 8 },
            { label: '頂欄', layout: 'avatar', aspect: 1, size: 32, radius: 'round' },
          ],
        }}
        onCancel={vi.fn()} onConfirm={vi.fn()} />,
    );
    await ready();
    expect(document.querySelector('.image-cropper-panel--previews')).not.toBeNull();
    expect(screen.getByText('實際呈現')).toBeTruthy();
    for (const label of ['活動詳細頁', '活動列表', '頂欄']) expect(screen.getByText(label)).toBeTruthy();
    const shots = [...document.querySelectorAll<HTMLElement>('.icp-shot')];
    expect(shots).toHaveLength(3);
    expect(shots[1]!.style.width).toBe('48px');
    expect(shots[2]!.style.borderRadius).toBe('50%');
    const shotImg = () => document.querySelector<HTMLImageElement>('.icp-shot-img')!.style.transform;
    const before = shotImg();
    fireEvent.input(screen.getByRole('slider'), { target: { value: '200' } });
    expect(shotImg()).not.toBe(before);
    expect(shotImg()).toContain('scale(2)');
  });

  it('縮放按鈕、滑桿、滾輪與重設會更新比例', async () => {
    render(
      <ImageCropper src="data:image/png;base64,SOURCE" options={options}
        onCancel={vi.fn()} onConfirm={vi.fn()} />,
    );
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByText('112%')).toBeTruthy();
    fireEvent.input(screen.getByRole('slider'), { target: { value: '200' } });
    expect(screen.getByText('200%')).toBeTruthy();

    const viewport = document.querySelector('.image-cropper-viewport')!;
    fireEvent.wheel(viewport, { deltaY: -1, clientX: 100, clientY: 100 });
    expect(screen.getByText('216%')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重設' }));
    expect(screen.getByText('100%')).toBeTruthy();
  });

  it('拖曳與雙指縮放可連續操作', async () => {
    render(
      <ImageCropper src="data:image/png;base64,SOURCE" options={options}
        onCancel={vi.fn()} onConfirm={vi.fn()} />,
    );
    await ready();
    fireEvent.input(screen.getByRole('slider'), { target: { value: '200' } });
    const viewport = document.querySelector('.image-cropper-viewport')!;
    const image = document.querySelector('.image-cropper-image') as HTMLImageElement;
    const initial = image.style.transform;

    const pointer = (type: string, id: number, x: number, y: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperties(event, {
        pointerId: { value: id },
        clientX: { value: x },
        clientY: { value: y },
      });
      act(() => { viewport.dispatchEvent(event); });
    };

    pointer('pointerdown', 1, 100, 100);
    pointer('pointermove', 1, 120, 120);
    expect(image.style.transform).not.toBe(initial);
    pointer('pointerdown', 2, 220, 120);
    pointer('pointermove', 2, 320, 120);
    expect(screen.getByText('400%')).toBeTruthy();
    pointer('pointerup', 2, 320, 120);
    const afterPinch = image.style.transform;
    pointer('pointermove', 1, 140, 140);
    expect(image.style.transform).not.toBe(afterPinch);
    pointer('pointerup', 1, 140, 140);
  });

  it('旋轉透過 canvas 重新載入並回到 100%', async () => {
    render(
      <ImageCropper src="data:image/png;base64,SOURCE" options={options}
        onCancel={vi.fn()} onConfirm={vi.fn()} />,
    );
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    fireEvent.click(screen.getByRole('button', { name: '旋轉' }));
    await ready();
    expect(context.rotate).toHaveBeenCalledWith(Math.PI / 2);
    expect(context.translate).toHaveBeenCalledWith(450, 800);
    expect(screen.getByText('100%')).toBeTruthy();
  });

  it('canvas 失敗顯示 A 提示，仍可重試', async () => {
    const onConfirm = vi.fn();
    render(
      <ImageCropper src="data:image/png;base64,SOURCE" options={options}
        onCancel={vi.fn()} onConfirm={onConfirm} />,
    );
    await ready();
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValueOnce(null);
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(overlay.toast).toHaveBeenCalledWith({
      message: '圖片處理失敗，請重試',
      tone: 'error',
    });
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('圖片讀取失敗顯示提示並取消', () => {
    TestImage.automatic = false;
    const onCancel = vi.fn();
    render(
      <ImageCropper src="data:image/png;base64,SOURCE" options={options}
        onCancel={onCancel} onConfirm={vi.fn()} />,
    );
    act(() => { TestImage.instances[0]?.onerror?.(); });
    expect(overlay.toast).toHaveBeenCalledWith({
      message: '圖片讀取失敗，請換一張圖片',
      tone: 'error',
    });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('卸載後忽略圖片晚到回呼，並清除 wheel listener', async () => {
    TestImage.automatic = false;
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const first = render(
      <ImageCropper src="data:image/png;base64,SOURCE" options={options}
        onCancel={onCancel} onConfirm={onConfirm} />,
    );
    const image = TestImage.instances[0]!;
    const lateLoad = image.onload;
    first.unmount();
    act(() => { lateLoad?.(); });
    expect(image.onload).toBeNull();
    expect(image.onerror).toBeNull();
    expect(onCancel).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();

    TestImage.automatic = true;
    const second = render(
      <ImageCropper src="data:image/png;base64,SOURCE" options={options}
        onCancel={onCancel} onConfirm={onConfirm} />,
    );
    await ready();
    const viewport = document.querySelector('.image-cropper-viewport')!;
    const remove = vi.spyOn(viewport, 'removeEventListener');
    second.unmount();
    expect(remove).toHaveBeenCalledWith('wheel', expect.any(Function));
  });

  it('標題作為 JSX 文字，不解析使用者 HTML', () => {
    render(
      <ImageCropper src="data:image/png;base64,SOURCE"
        options={{ title: '<img src=x onerror=alert(1)>' }}
        onCancel={vi.fn()} onConfirm={vi.fn()} />,
    );
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeTruthy();
    expect(document.querySelector('.image-cropper-title img')).toBeNull();
  });
});
