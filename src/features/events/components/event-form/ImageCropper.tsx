import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { pushOverlay } from '@/core/overlay-back';
import { useLegacyT } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';
import '@/styles/legacy/image-cropper.css';
import { leavesGap, makeBlurFill } from './blur-fill';
import { CropPreviews, cropPreviewsHeight, type CropPreview, type CropStage } from './crop-previews';

export interface ImageCropperOptions {
  aspectRatio?: number | null;
  outputWidth?: number;
  outputHeight?: number | null;
  outputType?: string;
  quality?: number;
  minZoom?: number;
  maxZoom?: number;
  title?: string;
  subtitle?: string;
  targetLabel?: string;
  recommendedSize?: string;
  aspectLabel?: string;
  frameHint?: string;
  confirmText?: string;
  cancelText?: string;
  resetText?: string;
  rotateLabel?: string;
  /** 這張圖會出現的地方；有給就在編輯器顯示「實際呈現」縮影。 */
  previews?: CropPreview[];
}

export interface ImageCropperProps {
  src: string;
  options: ImageCropperOptions;
  onConfirm(dataUrl: string): void;
  onCancel(): void;
}

interface EditorView {
  src: string;
  vpW: number;
  vpH: number;
  imgW: number;
  imgH: number;
  scale: number;
  tx: number;
  ty: number;
}

interface Point {
  x: number;
  y: number;
}

interface Actions {
  cancel(): void;
  confirm(): void;
  reset(): void;
  rotate(): void;
  scale(value: number): void;
  zoom(delta: number): void;
  down(event: PointerEvent): void;
  move(event: PointerEvent): void;
  end(event: PointerEvent): void;
  wheel(event: WheelEvent): void;
}

/** 照 A showImageCropper；由使用端動態載入。 */
export function ImageCropper({
  src,
  options,
  onConfirm,
  onCancel,
}: ImageCropperProps) {
  const lt = useLegacyT();
  const viewport = useRef<HTMLDivElement>(null);
  const actions = useRef<Actions | null>(null);
  const callbacks = useRef({ onConfirm, onCancel });
  callbacks.current = { onConfirm, onCancel };
  const [editor, setEditor] = useState<EditorView | null>(null);
  const [closed, setClosed] = useState(false);
  const [busy, setBusy] = useState(false);
  const fillCanvas = useRef<HTMLCanvasElement>(null);
  const source = useRef<HTMLImageElement | null>(null);
  const fillCache = useRef<{
    image: HTMLImageElement;
    w: number;
    h: number;
    fill: HTMLCanvasElement | null;
    drawn: HTMLCanvasElement | null;
    url?: string | null;
  } | null>(null);
  const previews = options.previews?.length ? options.previews : null;
  const wideRail = previews !== null && window.innerWidth >= 860;
  // 窄螢幕的縮影列：矮螢幕（<700px）縮小縮影，讓圖框與按鈕都放得下（顧問 §3.1476）。
  const shortScreen = window.innerHeight < 700;
  const railTile = wideRail ? 236 : shortScreen ? 112 : 150;
  // 極矮螢幕（例：320×568）連縮小縮影都放不下時，收起縮影標題與尺寸標籤，空間留給圖框。
  const compact = previews !== null && !wideRail
    && window.innerHeight * 0.94 - 305 - cropPreviewsHeight(previews, railTile) < 120;

  /** 毛玻璃底：只跟「哪張圖＋框寬高」有關，同一組只算一次（顧問 §3.1468）。 */
  function blurFillFor(image: HTMLImageElement, w: number, h: number) {
    let cache = fillCache.current;
    if (!cache || cache.image !== image || cache.w !== w || cache.h !== h) {
      cache = {
        image,
        w,
        h,
        fill: makeBlurFill(image, image.naturalWidth || 1, image.naturalHeight || 1, w, h),
        drawn: null,
      };
      fillCache.current = cache;
    }
    return cache;
  }

  // 照 A _normalizeImageCropperOptions。
  const aspectRatio = Number(options.aspectRatio) > 0 ? Number(options.aspectRatio) : null;
  const outputWidth = Math.max(320, Math.min(2400, Math.trunc(options.outputWidth ?? 0) || 1200));
  const rawHeight = Math.trunc(options.outputHeight ?? 0);
  const outputHeight = rawHeight > 0 ? Math.max(240, Math.min(2400, rawHeight)) : null;
  const outputType = options.outputType || 'image/webp';
  const quality = Number.isFinite(Number(options.quality))
    ? Math.max(0.5, Math.min(1, Number(options.quality)))
    : 0.9;
  const minZoom = Math.max(0.1, Math.min(1, Number(options.minZoom) || 0.25));
  const maxZoom = Math.max(2, Math.min(8, Number(options.maxZoom) || 5));
  const title = options.title || '圖片編輯';
  const subtitle = options.subtitle || '拖曳調整位置，使用滑桿或滾輪放大縮小';
  const confirmText = options.confirmText || '確認';
  const cancelText = options.cancelText || '取消';
  const resetText = options.resetText || '重設';
  const rotateLabel = options.rotateLabel || '旋轉';
  const frameHint = options.frameHint?.trim() || [
    options.targetLabel ? lt(options.targetLabel, options.targetLabel).trim() : '',
    options.recommendedSize
      ? `${lt('建議 ', '建議 ')}${options.recommendedSize}`.trim()
      : '',
    options.aspectLabel?.trim() || '',
  ].filter(Boolean).join(' / ');

  useLayoutEffect(() => {
    let alive = true;
    let finished = false;
    let loadId = 0;
    let sourceImage: HTMLImageElement | null = null;
    let loadingImage: HTMLImageElement | null = null;
    let state: EditorView | null = null;
    const pointers = new Map<number, Point>();
    let drag: { x: number; y: number; tx: number; ty: number } | null = null;
    let pinch: {
      dist: number;
      scale: number;
      tx: number;
      ty: number;
      cx: number;
      cy: number;
    } | null = null;

    setClosed(false);
    setBusy(false);
    setEditor(null);

    const usable = () => alive && !finished;
    const release = pushOverlay(() => {
      cancel();
      return true;
    });

    function detachLoadingImage() {
      if (!loadingImage) return;
      loadingImage.onload = null;
      loadingImage.onerror = null;
      loadingImage = null;
    }

    function clearPointers() {
      const element = viewport.current;
      for (const id of pointers.keys()) {
        try {
          element?.releasePointerCapture?.(id);
        } catch {
          // 照 A pointer 結束流程：失去 capture 仍清理手勢。
        }
      }
      pointers.clear();
      drag = null;
      pinch = null;
    }

    function finish() {
      finished = true;
      loadId += 1;
      detachLoadingImage();
      clearPointers();
      release();
      if (alive) setClosed(true);
    }

    function cancel() {
      if (!usable()) return;
      finish();
      callbacks.current.onCancel();
    }

    function publish() {
      if (usable() && state) setEditor({ ...state });
    }

    function clampPosition() {
      if (!state) return;
      const clampAxis = (position: number, frame: number, size: number) =>
        size <= frame
          ? Math.min(frame - size, Math.max(0, position))
          : Math.min(0, Math.max(frame - size, position));
      state.tx = clampAxis(state.tx, state.vpW, state.imgW * state.scale);
      state.ty = clampAxis(state.ty, state.vpH, state.imgH * state.scale);
    }

    function reset() {
      if (!usable() || !sourceImage || !state) return;
      clearPointers();
      const naturalW = sourceImage.naturalWidth || sourceImage.width || 1;
      const naturalH = sourceImage.naturalHeight || sourceImage.height || 1;
      const fitScale = Math.max(state.vpW / naturalW, state.vpH / naturalH);
      state.imgW = Math.max(1, naturalW * fitScale);
      state.imgH = Math.max(1, naturalH * fitScale);
      state.scale = 1;
      state.tx = Math.round((state.vpW - state.imgW) / 2);
      state.ty = Math.round((state.vpH - state.imgH) / 2);
      clampPosition();
      publish();
    }

    function setScale(nextScale: number, originX?: number, originY?: number) {
      if (!usable() || !state) return;
      const oldScale = state.scale || 1;
      const scale = Math.max(minZoom, Math.min(maxZoom, Number(nextScale) || 1));
      if (Math.abs(scale - oldScale) < 0.001) return;
      const x = originX ?? state.vpW / 2;
      const y = originY ?? state.vpH / 2;
      const ratio = scale / oldScale;
      state.tx = x - (x - state.tx) * ratio;
      state.ty = y - (y - state.ty) * ratio;
      state.scale = scale;
      clampPosition();
      publish();
    }

    function loadSource(url: string) {
      if (!usable()) return;
      detachLoadingImage();
      clearPointers();
      sourceImage = null;
      state = null;
      setEditor(null);
      const request = ++loadId;
      const image = new Image();
      loadingImage = image;

      image.onload = () => {
        if (!usable() || request !== loadId) return;
        image.onload = null;
        image.onerror = null;
        loadingImage = null;
        sourceImage = image;
        source.current = image;

        // 照 A _cropperComputeViewport。
        const naturalW = image.naturalWidth || image.width || 1;
        const naturalH = image.naturalHeight || image.height || 1;
        const ratio = aspectRatio || naturalW / naturalH || 1;
        // 有「實際呈現」時：寬螢幕讓出右側一欄；窄螢幕讓出下方一列（照縮影估列高），
        // 並以面板上限 94vh 扣掉標題、尺寸標籤、滑桿、按鈕約 305px 計算，讓整個面板不必捲動。
        const railW = wideRail ? 268 : 0;
        const railH = previews && !wideRail ? cropPreviewsHeight(previews, railTile) : 0;
        const maxW = Math.max(220, Math.min(window.innerWidth - 76 - railW, 760));
        const maxH = railH
          ? Math.max(120, Math.min(window.innerHeight * 0.94 - 305 - railH, 560))
          : Math.max(
            180,
            Math.min(window.innerHeight - 330, window.innerHeight * 0.58, 560),
          );
        let width: number;
        let height: number;
        if (maxW / ratio <= maxH) {
          width = maxW;
          height = maxW / ratio;
        } else {
          height = maxH;
          width = maxH * ratio;
        }
        const minW = Math.min(maxW, 220);
        const minH = Math.min(maxH, 140);
        if (width < minW && minW / ratio <= maxH) {
          width = minW;
          height = width / ratio;
        }
        if (height < minH && minH * ratio <= maxW) {
          height = minH;
          width = height * ratio;
        }
        state = {
          src: image.src,
          vpW: Math.max(1, Number(width.toFixed(2))),
          vpH: Math.max(1, Number(height.toFixed(2))),
          imgW: 1,
          imgH: 1,
          scale: 1,
          tx: 0,
          ty: 0,
        };
        reset();
      };
      image.onerror = () => {
        if (!usable() || request !== loadId) return;
        toast.show({
          message: lt('圖片讀取失敗，請換一張圖片', '圖片讀取失敗，請換一張圖片'),
          tone: 'error',
        });
        cancel();
      };
      image.src = url;
    }

    function rotate() {
      if (!usable() || !sourceImage) return;
      try {
        // 照 A _cropperRotateSource。
        const naturalW = sourceImage.naturalWidth || sourceImage.width;
        const naturalH = sourceImage.naturalHeight || sourceImage.height;
        const canvas = document.createElement('canvas');
        canvas.width = naturalH;
        canvas.height = naturalW;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D unavailable');
        ctx.save();
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(sourceImage, -naturalW / 2, -naturalH / 2, naturalW, naturalH);
        ctx.restore();
        let result = canvas.toDataURL(outputType, quality);
        if (outputType === 'image/webp' && !result.startsWith('data:image/webp')) {
          result = canvas.toDataURL('image/jpeg', quality);
        }
        loadSource(result);
      } catch {
        if (!usable()) return;
        toast.show({ message: lt('圖片旋轉失敗', '圖片旋轉失敗'), tone: 'error' });
      }
    }

    function confirm() {
      if (!usable() || !sourceImage || !state) return;
      let result: string;
      try {
        setBusy(true);
        // 照 A _cropperRenderResult。
        const canvas = document.createElement('canvas');
        const outputH = Math.max(
          240,
          Math.min(2400, outputHeight || Math.round(outputWidth * state.vpH / state.vpW)),
        );
        canvas.width = outputWidth;
        canvas.height = outputH;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D unavailable');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        if (outputType === 'image/jpeg') {
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, outputWidth, outputH);
        }
        const naturalW = sourceImage.naturalWidth || sourceImage.width || 1;
        const naturalH = sourceImage.naturalHeight || sourceImage.height || 1;
        const canvasScale = Math.min(outputWidth / state.vpW, outputH / state.vpH);
        const offsetX = (outputWidth - state.vpW * canvasScale) / 2;
        const offsetY = (outputH - state.vpH * canvasScale) / 2;
        // 站長 12-09：圖片沒填滿時，空白處用同一張圖的毛玻璃底補滿，不再輸出透明／黑邊。
        if (leavesGap(outputWidth, outputH, {
          x: offsetX + state.tx * canvasScale,
          y: offsetY + state.ty * canvasScale,
          w: state.imgW * state.scale * canvasScale,
          h: state.imgH * state.scale * canvasScale,
        })) {
          const fill = makeBlurFill(sourceImage, naturalW, naturalH, outputWidth, outputH);
          if (fill) ctx.drawImage(fill, 0, 0, outputWidth, outputH);
        }
        ctx.drawImage(
          sourceImage,
          0,
          0,
          naturalW,
          naturalH,
          offsetX + state.tx * canvasScale,
          offsetY + state.ty * canvasScale,
          state.imgW * state.scale * canvasScale,
          state.imgH * state.scale * canvasScale,
        );
        result = canvas.toDataURL(outputType, quality);
        if (outputType === 'image/webp' && !result.startsWith('data:image/webp')) {
          result = canvas.toDataURL('image/jpeg', quality);
        }
      } catch {
        if (!usable()) return;
        setBusy(false);
        toast.show({
          message: lt('圖片處理失敗，請重試', '圖片處理失敗，請重試'),
          tone: 'error',
        });
        return;
      }
      finish();
      callbacks.current.onConfirm(result);
    }

    function startPinch() {
      if (!state || !viewport.current) return;
      const [p1, p2] = [...pointers.values()];
      if (!p1 || !p2) return;
      const rect = viewport.current.getBoundingClientRect();
      pinch = {
        dist: Math.hypot(p1.x - p2.x, p1.y - p2.y) || 1,
        scale: state.scale,
        tx: state.tx,
        ty: state.ty,
        cx: (p1.x + p2.x) / 2 - rect.left,
        cy: (p1.y + p2.y) / 2 - rect.top,
      };
    }

    actions.current = {
      cancel,
      confirm,
      reset,
      rotate,
      scale: setScale,
      zoom: (delta) => {
        if (state) setScale(state.scale + delta);
      },
      down: (event) => {
        if (!usable() || !state || !viewport.current) return;
        event.preventDefault();
        try {
          viewport.current.setPointerCapture?.(event.pointerId);
        } catch {
          // 照 A pointer 流程：不支援 capture 時仍可操作。
        }
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (pointers.size === 1) {
          drag = { x: event.clientX, y: event.clientY, tx: state.tx, ty: state.ty };
          pinch = null;
        } else if (pointers.size === 2) {
          drag = null;
          startPinch();
        }
      },
      move: (event) => {
        if (!usable() || !state || !pointers.has(event.pointerId)) return;
        event.preventDefault();
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (pointers.size === 1 && drag) {
          state.tx = drag.tx + event.clientX - drag.x;
          state.ty = drag.ty + event.clientY - drag.y;
          clampPosition();
          publish();
          return;
        }
        if (pointers.size >= 2 && pinch && viewport.current) {
          const [p1, p2] = [...pointers.values()];
          if (!p1 || !p2) return;
          const rect = viewport.current.getBoundingClientRect();
          const distance = Math.hypot(p1.x - p2.x, p1.y - p2.y) || 1;
          const scale = Math.max(
            minZoom,
            Math.min(maxZoom, pinch.scale * distance / pinch.dist),
          );
          const ratio = scale / pinch.scale;
          state.scale = scale;
          state.tx = (p1.x + p2.x) / 2 - rect.left - (pinch.cx - pinch.tx) * ratio;
          state.ty = (p1.y + p2.y) / 2 - rect.top - (pinch.cy - pinch.ty) * ratio;
          clampPosition();
          publish();
        }
      },
      end: (event) => {
        if (!usable() || !state) return;
        pointers.delete(event.pointerId);
        try {
          viewport.current?.releasePointerCapture?.(event.pointerId);
        } catch {
          // 照 A pointer 結束流程：capture 已釋放時不阻擋清理。
        }
        const [remaining] = [...pointers.values()];
        if (pointers.size >= 2) {
          drag = null;
          startPinch();
        } else if (remaining) {
          drag = { ...remaining, tx: state.tx, ty: state.ty };
          pinch = null;
        } else {
          drag = null;
          pinch = null;
        }
      },
      wheel: (event) => {
        if (!usable() || !state || !viewport.current) return;
        event.preventDefault();
        const rect = viewport.current.getBoundingClientRect();
        setScale(
          state.scale * (event.deltaY < 0 ? 1.08 : 0.92),
          event.clientX - rect.left,
          event.clientY - rect.top,
        );
      },
    };

    if (src) loadSource(src);
    else cancel();

    return () => {
      alive = false;
      finished = true;
      loadId += 1;
      detachLoadingImage();
      clearPointers();
      release();
      actions.current = null;
    };
  }, [src, aspectRatio, outputWidth, outputHeight, outputType, quality, minZoom, maxZoom, lt]);

  const imageSrc = editor?.src;
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element || closed) return;
    const onWheel = (event: WheelEvent) => actions.current?.wheel(event);
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [imageSrc, closed]);

  // 預覽同一個毛玻璃底；隱藏與否只由這裡管，拖曳縮放每一格只切換顯示。
  useLayoutEffect(() => {
    const target = fillCanvas.current;
    const image = source.current;
    if (!target || !editor || !image) return;
    const rect = { x: editor.tx, y: editor.ty, w: editor.imgW * editor.scale, h: editor.imgH * editor.scale };
    if (!leavesGap(editor.vpW, editor.vpH, rect)) {
      target.hidden = true;
      return;
    }
    const cache = blurFillFor(image, editor.vpW, editor.vpH);
    target.hidden = !cache.fill;
    if (!cache.fill || cache.drawn === target) return;
    target.width = cache.fill.width;
    target.height = cache.fill.height;
    target.getContext('2d')?.drawImage(cache.fill, 0, 0);
    cache.drawn = target;
  }, [editor]);

  if (closed) return null;

  let stage: CropStage | null = null;
  if (previews && editor && source.current) {
    const cache = blurFillFor(source.current, editor.vpW, editor.vpH);
    if (cache.url === undefined) cache.url = cache.fill?.toDataURL('image/png') ?? null;
    stage = { ...editor, fillUrl: cache.url };
  }

  return createPortal(
    <div class="legacy-ui image-cropper-open">
      <div class="image-cropper-overlay">
        <div class={`image-cropper-panel${previews ? ' image-cropper-panel--previews' : ''}${compact ? ' image-cropper-panel--compact' : ''}`} role="dialog" aria-modal="true">
          <div class="image-cropper-header">
            <div class="image-cropper-heading">
              <div class="image-cropper-title">{lt(title, title)}</div>
              <div class="image-cropper-subtitle">{lt(subtitle, subtitle)}</div>
            </div>
            <button
              type="button"
              class="image-cropper-icon-btn image-cropper-btn--close"
              aria-label={lt('Close', 'Close')}
              onClick={() => actions.current?.cancel()}
            >{lt('×', '×')}</button>
          </div>
          <div class="image-cropper-workspace">
            {editor ? (
              <>
                {frameHint && <div class="image-cropper-frame-meta">{frameHint}</div>}
                <div
                  ref={viewport}
                  class="image-cropper-viewport"
                  style={{ width: `${editor.vpW}px`, height: `${editor.vpH}px` }}
                  onPointerDown={(event) => actions.current?.down(event)}
                  onPointerMove={(event) => actions.current?.move(event)}
                  onPointerUp={(event) => actions.current?.end(event)}
                  onPointerCancel={(event) => actions.current?.end(event)}
                >
                  <canvas ref={fillCanvas} class="image-cropper-fill" aria-hidden="true" />
                  <img
                    class="image-cropper-image"
                    alt=""
                    src={editor.src}
                    style={{
                      width: `${editor.imgW}px`,
                      height: `${editor.imgH}px`,
                      transform: `translate3d(${editor.tx}px,${editor.ty}px,0) scale(${editor.scale})`,
                    }}
                  />
                  <div class="image-cropper-grid" aria-hidden="true" />
                </div>
              </>
            ) : (
              <div class="image-cropper-loading">
                {lt('載入圖片中...', '載入圖片中...')}
              </div>
            )}
          </div>
          {stage && previews && (
            <CropPreviews
              title={lt('實際呈現', '實際呈現')}
              previews={previews.map((preview) => ({ ...preview, label: lt(preview.label, preview.label) }))}
              stage={stage}
              width={railTile}
            />
          )}
          <div class="image-cropper-controls">
            <div class="image-cropper-tool-row">
              <button
                type="button"
                class="image-cropper-tool"
                data-action="zoom-out"
                aria-label={lt('Zoom out', 'Zoom out')}
                onClick={() => actions.current?.zoom(-0.12)}
              >{lt('-', '-')}</button>
              <input
                type="range"
                class="image-cropper-zoom-slider"
                min={Math.round(minZoom * 100)}
                max={Math.round(maxZoom * 100)}
                value={Math.round((editor?.scale ?? 1) * 100)}
                onInput={(event) =>
                  actions.current?.scale(Number(event.currentTarget.value) / 100)}
              />
              <button
                type="button"
                class="image-cropper-tool"
                data-action="zoom-in"
                aria-label={lt('Zoom in', 'Zoom in')}
                onClick={() => actions.current?.zoom(0.12)}
              >{lt('+', '+')}</button>
              <span class="image-cropper-zoom-value">
                {lt('{zoom}%', '{zoom}%', { zoom: Math.round((editor?.scale ?? 1) * 100) })}
              </span>
            </div>
            <div class="image-cropper-tool-row image-cropper-tool-row--secondary">
              <button
                type="button"
                class="image-cropper-tool image-cropper-tool--wide"
                data-action="rotate"
                onClick={() => actions.current?.rotate()}
              >{lt(rotateLabel, rotateLabel)}</button>
              <button
                type="button"
                class="image-cropper-tool image-cropper-tool--wide"
                data-action="reset"
                onClick={() => actions.current?.reset()}
              >{lt(resetText, resetText)}</button>
            </div>
          </div>
          <div class="image-cropper-actions">
            <button
              type="button"
              class="image-cropper-btn image-cropper-btn--cancel"
              onClick={() => actions.current?.cancel()}
            >{lt(cancelText, cancelText)}</button>
            <button
              type="button"
              class="image-cropper-btn image-cropper-btn--confirm"
              disabled={busy}
              onClick={() => actions.current?.confirm()}
            >{lt(confirmText, confirmText)}</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
