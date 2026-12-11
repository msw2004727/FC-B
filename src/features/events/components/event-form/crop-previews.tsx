// 圖片編輯器的「實際呈現」預覽（站長 12-09）：把目前框內的結果，照各顯示處的比例、形狀與疊在圖上的東西
// 畫成小縮影，拖曳縮放時即時跟著變。只用 DOM＋CSS 縮放同一張圖，不另外產生圖片。

export interface CropPreview {
  /** 顯示處名稱，例：「賽事詳細頁」。 */
  label: string;
  /** 該處圖片窗的寬高比（顯示處用 object-fit: cover 置中裁切）。 */
  aspect: number;
  /** full＝圖鋪滿縮影寬；thumb＝左邊小圖＋右邊文字列；avatar＝頭像＋名字。 */
  layout: 'full' | 'thumb' | 'avatar';
  /** thumb／avatar 的圖高（px，照實際大小）。 */
  size?: number;
  /** 圓角 px；round＝圓形。 */
  radius?: number | 'round';
  /** 疊在圖上的東西：bottom＝下緣暗漸層＋標題；left＝左深右淺＋標題與按鈕；fade＝圖只在右側 60% 並往左淡出、標題在左。 */
  overlay?: 'bottom' | 'left' | 'fade';
  /** full 版：圖下方的文字列數（模擬標題、日期），0＝只有圖。 */
  below?: number;
}

export interface CropStage {
  src: string;
  fillUrl: string | null;
  vpW: number;
  vpH: number;
  imgW: number;
  imgH: number;
  scale: number;
  tx: number;
  ty: number;
}

/** 把整個裁切框（vpW×vpH）以 cover 置中縮放進 w×h 的窗。 */
function Shot({ stage, w, h, radius, className }: {
  stage: CropStage;
  w: number;
  h: number;
  radius?: number | 'round';
  className?: string;
}) {
  const s = Math.max(w / stage.vpW, h / stage.vpH);
  return (
    <div
      class={`icp-shot${className ? ` ${className}` : ''}`}
      style={{
        width: `${w}px`,
        height: `${h}px`,
        borderRadius: radius === 'round' ? '50%' : `${radius ?? 0}px`,
      }}
    >
      <div
        class="icp-shot-stage"
        style={{
          width: `${stage.vpW}px`,
          height: `${stage.vpH}px`,
          transform: `translate(${(w - stage.vpW * s) / 2}px,${(h - stage.vpH * s) / 2}px) scale(${s})`,
        }}
      >
        {stage.fillUrl && <img class="icp-shot-fill" alt="" src={stage.fillUrl} />}
        <img
          class="icp-shot-img"
          alt=""
          src={stage.src}
          style={{
            width: `${stage.imgW}px`,
            height: `${stage.imgH}px`,
            transform: `translate(${stage.tx}px,${stage.ty}px) scale(${stage.scale})`,
          }}
        />
      </div>
    </div>
  );
}

function Lines({ count = 2 }: { count?: number }) {
  return (
    <div class="icp-lines" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => <i key={i} />)}
    </div>
  );
}

function Scene({ preview, stage, width }: { preview: CropPreview; stage: CropStage; width: number }) {
  if (preview.layout === 'thumb' || preview.layout === 'avatar') {
    const h = preview.size ?? 48;
    const w = Math.round(h * preview.aspect);
    return (
      <div class={`icp-scene icp-scene--${preview.layout}`}>
        <Shot stage={stage} w={w} h={h} radius={preview.radius} />
        <Lines count={preview.layout === 'avatar' ? 1 : 2} />
      </div>
    );
  }
  const h = Math.round(width / preview.aspect);
  if (preview.overlay === 'fade') {
    return (
      <div class="icp-scene icp-scene--fade" style={{ height: `${h}px` }}>
        <Shot stage={stage} w={Math.round(width * 0.6)} h={h} className="icp-shot--fade" />
        <div class="icp-over icp-over--left"><Lines count={3} /></div>
      </div>
    );
  }
  if (preview.below) {
    return (
      <div class="icp-scene icp-scene--card">
        <Shot stage={stage} w={width - 2} h={Math.round((width - 2) / preview.aspect)} />
        <div class="icp-card-body"><Lines count={preview.below} /></div>
      </div>
    );
  }
  return (
    <div class="icp-scene icp-scene--full">
      <Shot stage={stage} w={width} h={h} radius={preview.radius} />
      {preview.overlay && (
        <div
          class={`icp-over icp-over--${preview.overlay}`}
          style={{ borderRadius: `${typeof preview.radius === 'number' ? preview.radius : 0}px` }}
        >
          <Lines count={2} />
          {preview.overlay === 'left' && <div class="icp-chips" aria-hidden="true"><i /><i /></div>}
        </div>
      )}
    </div>
  );
}

/** 窄螢幕縮影列的高度估計（縮影最高者＋標題、說明字、內距約 75px），給圖框讓出空間用。 */
export function cropPreviewsHeight(previews: CropPreview[], width: number): number {
  const scene = (preview: CropPreview) => {
    if (preview.layout !== 'full') return Math.max((preview.size ?? 48) + 18, 66);
    return preview.below ? Math.round((width - 2) / preview.aspect) + 40 : Math.round(width / preview.aspect);
  };
  return 75 + Math.max(...previews.map(scene));
}

export function CropPreviews({ title, previews, stage, width }: {
  title: string;
  previews: CropPreview[];
  stage: CropStage;
  width: number;
}) {
  return (
    <div class="icp-rail" aria-label={title}>
      <div class="icp-rail-title">{title}</div>
      <div class="icp-rail-list">
        {previews.map((preview) => (
          <figure class="icp-item" key={preview.label} style={{ width: `${width}px` }}>
            <Scene preview={preview} stage={stage} width={width} />
            <figcaption>{preview.label}</figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}
