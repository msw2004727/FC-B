import type { JSX } from 'preact';
import { useLocation } from 'preact-iso';
import type { OpenInApp } from '@/features/banner-page/data/hosts';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { isIosApp } from '@/core/android-app';
import { openExternal } from '@/core/open-external';
import { lt } from '@/i18n/i18n';
import {
  safeBannerColor,
  safeBannerGradient,
  safeBannerLinkUrl,
  sanitizeHttpUrl,
  type BannerDoc,
} from '../../data/banners';

const AUTOPLAY_INTERVAL_MS = 8000;
/** 第一張／其他張等多久還沒載好就不再把整張壓暗、直接設背景圖（慢網路時讓圖片邊載邊顯示），不代表失敗；與原本相同。 */
const FIRST_IMAGE_TIMEOUT_MS = 1800;
const OTHER_IMAGE_TIMEOUT_MS = 3500;
/**
 * 這張圖的載入結果。loaded＝載入成功；failed＝載入失敗；timeout＝等太久，先取消壓暗並設背景圖、仍等它載完。
 * 三種畫面和原本一致：都取消壓暗；loaded、timeout 設背景圖，failed 不設（壞網址的背景圖本來就什麼都不畫，只剩深色底）。
 */
type ImageStatus = 'loaded' | 'failed' | 'timeout';
/**
 * 本次開啟期間已確認載入成功的圖片（切頁回來略過淡入、不重載）；失敗與逾時不記，下次進來重新嘗試一次。
 * 只由「還活著」的載入工作寫入（見 loadImage）；語意是「曾載入成功」，不偵測之後網址是否失效（原本也沒有）。
 */
const imageReadyCache: Record<string, ImageStatus> = {};
/** 成功紀錄的上限：超過時丟掉最舊的（只是那張圖下次進來會重做一次淡入，不影響正確性）。 */
const IMAGE_READY_CACHE_MAX = 100;

function rememberLoaded(url: string): void {
  // 先刪再寫：讓這個網址排到最新（字串鍵依寫入順序列舉）。
  delete imageReadyCache[url];
  imageReadyCache[url] = 'loaded';
  const urls = Object.keys(imageReadyCache);
  for (let i = 0; i < urls.length - IMAGE_READY_CACHE_MAX; i += 1) delete imageReadyCache[urls[i] as string];
}

function timeoutFor(index: number): number {
  return index === 0 ? FIRST_IMAGE_TIMEOUT_MS : OTHER_IMAGE_TIMEOUT_MS;
}

/** 一個網址的載入工作：alive＝還有效（卸載或網址離開清單就作廢）；settled＝已有載入成功／失敗的結果（逾時不算）。 */
interface LoadJob {
  alive: boolean;
  settled: boolean;
  timer: number | null;
}

function cancelJob(job: LoadJob): void {
  job.alive = false;
  if (job.timer !== null) {
    window.clearTimeout(job.timer);
    job.timer = null;
  }
}

/**
 * 循環滑動的狀態。位置 pos 是不設界的整數，畫的是第 pos mod n 張；頭尾相接靠把每一張平移到「窗口」裡，不複製圖。
 * 窗口＝連續 n 個位置 lo … lo+n-1，每個位置剛好一張；只要看得到的範圍都在窗口內，就不會露出空白。
 */
interface Motion {
  list: readonly BannerDoc[];
  n: number;
  pos: number;
  lo: number;
  /** 拖曳偏移，單位是「一張」（-1～1）。 */
  off: number;
  /** 不要滑動動畫：靜止或拖曳中。 */
  still: boolean;
  /** 上次拖曳結束的時刻：緊接著的 click 是拖曳造成的，不開連結。 */
  end: number;
  /** 自動輪播，或拖曳後等待恢復（同時只會有一個）。 */
  timer: number;
  /** 0＝沒有按著、1＝按著還沒拖動、3＝拖曳中、2＝拖到一半作廢、還沒放開。`&= 2` 就是作廢：3→2、1→0。 */
  hold: number;
  /** 按下的位置與時刻、左右拖了多遠（px）。 */
  x: number;
  y: number;
  t: number;
  dx: number;
}

const mod = (a: number, n: number): number => ((a % n) + n) % n;

export interface HomeBannerCarouselProps {
  banners: readonly BannerDoc[];
  onOpenNearbyMap: (e: MouseEvent) => void;
  onOpenSearchModal: (e: MouseEvent) => void;
  onOpenCreateEvent: (e: MouseEvent) => void;
  /** A `_refreshActivityCreateButton`：沒有開團權限時隱藏所有 .home-create-event-btn。 */
  canCreate: boolean;
  /** 「我要開團」按下後讀個人資料中：加號換成轉圈、aria-busy（站長 12-01 方案甲）。 */
  createBusy?: boolean;
}

export function HomeBannerCarousel({
  banners,
  onOpenNearbyMap,
  onOpenSearchModal,
  onOpenCreateEvent,
  canCreate,
  createBusy = false,
}: HomeBannerCarouselProps): JSX.Element {
  const [imageStatus, setImageStatus] = useState<Record<string, ImageStatus>>(() => ({
    ...imageReadyCache,
  }));
  /** 這個畫面的載入工作（每個網址一個）。 */
  const jobsRef = useRef(new Map<string, LoadJob>());
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [, draw] = useState({});
  const s = useRef({} as Motion).current;
  const bannerCount = banners.length || 1;

  /** 停在目前這張、不帶動畫，並把位置收回 0～n-1（畫面不變）；清單變短、這張不在了就回第一張。 */
  const rest = (): void => {
    const i = mod(s.pos, s.n);
    s.pos = i < bannerCount ? i : 0;
    s.n = bannerCount;
    s.lo = s.off = 0;
    s.still = true;
  };
  // 清單換了：被拖的那張可能已經不在，拖曳作廢。
  if (s.list !== banners) {
    s.list = banners;
    s.hold &= 2;
    rest();
  }
  const activeIndex = mod(s.pos, s.n);
  /** 拖曳中露出來的那一張；沒在拖就是目前這張。 */
  const shownIndex = mod(s.pos - Math.sign(s.off), s.n);

  // 結算（只會被「還活著」的載入工作呼叫，見 loadImage）：成功寫進共用紀錄並更新本畫面；失敗只更新本畫面（不記）。
  const markImage = useCallback((url: string, status: 'loaded' | 'failed') => {
    if (status === 'loaded') rememberLoaded(url);
    setImageStatus((prev) => (prev[url] === status ? prev : { ...prev, [url]: status }));
  }, []);

  // 載入：圖片用 `new Image()` 載（和原本一樣），先載到才設背景圖；畫面本身仍是 slide 的 inline background-image，沒有 <img> 當畫面。
  // 第一張一開始就載；其餘只在「目前這張有結果（載好或確定失敗）」之後才載下一張——逾時（timeout）只是取消壓暗並設背景圖，
  // 圖片可能還在下載，這時再載下一張會跟它搶頻寬（慢網路最明顯）；使用者點圓點直接跳到某張時，只載那一張。
  //
  // 載入工作的生命週期（每個網址一個工作，存在 jobsRef）：
  // - 同一個網址在這個畫面只有一個工作（去重）；失敗只結算一次、不重試、沒有重試迴圈。
  // - 工作在畫面卸載、或這個網址不在新的清單裡時作廢（cancelJob）：之後才回來的 onload／onerror／decode／逾時都不得寫共用紀錄或本地狀態
  //   （否則舊工作會污染共用紀錄，讓新畫面以為載好了卻沒有結果）。網址換回來（A→B→A）時是新的工作，不沿用舊的。
  // - 共用紀錄命中（這次開啟期間已載入成功過）就不重載，但必須把本地狀態同步成 loaded，新畫面才拿得到結果。
  // 共用紀錄的語意是「這次開啟期間曾載入成功，可略過淡入」，不偵測之後網址是否失效（原本也沒有）；失敗不記，下次進來重新嘗試一次。
  const loadImage = useCallback(
    (url: string, timeoutMs: number) => {
      if (!url) return;
      if (imageReadyCache[url]) {
        setImageStatus((prev) => (prev[url] === 'loaded' ? prev : { ...prev, [url]: 'loaded' }));
        return;
      }
      const jobs = jobsRef.current;
      if (jobs.has(url)) return;
      const job: LoadJob = { alive: true, settled: false, timer: null };
      jobs.set(url, job);
      if (typeof Image === 'undefined') {
        setImageStatus((prev) => (prev[url] ? prev : { ...prev, [url]: 'timeout' }));
        return;
      }
      job.timer = window.setTimeout(() => {
        job.timer = null;
        if (!job.alive) return;
        setImageStatus((prev) => (prev[url] ? prev : { ...prev, [url]: 'timeout' }));
      }, timeoutMs);
      const settle = (status: 'loaded' | 'failed'): void => {
        if (!job.alive || job.settled) return;
        job.settled = true;
        if (job.timer !== null) {
          window.clearTimeout(job.timer);
          job.timer = null;
        }
        markImage(url, status);
      };
      const img = new Image();
      if ('decoding' in img) img.decoding = 'async';
      img.onload = () => settle('loaded');
      img.onerror = () => settle('failed');
      img.src = url;
      if (typeof img.decode === 'function') {
        img.decode().then(
          () => settle('loaded'),
          () => settle('failed'),
        );
      }
    },
    [markImage],
  );
  const loadSlide = (i: number): void => loadImage(sanitizeHttpUrl(banners[i]?.image), timeoutFor(i));
  // 清單改變：不在新清單裡的網址，工作作廢並丟掉它的本地狀態（沒有成功紀錄的話），之後換回來才會重新開始；仍在清單裡的網址保留（去重）。
  // 必須定義在下面兩個載入 effect 之前（同一輪 commit 依定義順序執行）。
  useEffect(() => {
    const present = new Set<string>();
    for (const b of banners) {
      const url = sanitizeHttpUrl(b.image);
      if (url) present.add(url);
    }
    const jobs = jobsRef.current;
    const dropped: string[] = [];
    jobs.forEach((job, url) => {
      if (present.has(url)) return;
      cancelJob(job);
      jobs.delete(url);
      dropped.push(url);
    });
    if (dropped.length === 0) return;
    setImageStatus((prev) => {
      let next = prev;
      for (const url of dropped) {
        if (!(url in next) || imageReadyCache[url]) continue;
        if (next === prev) next = { ...prev };
        delete next[url];
      }
      return next;
    });
  }, [banners]);
  // 卸載：全部作廢（清掉逾時計時，並讓還在途的回呼失效）。
  useEffect(() => {
    const jobs = jobsRef.current;
    return () => {
      jobs.forEach(cancelJob);
      jobs.clear();
    };
  }, []);
  useEffect(() => {
    loadSlide(shownIndex);
  }, [banners, shownIndex, loadImage]);
  useEffect(() => {
    if (banners.length < 2) return;
    const currentUrl = sanitizeHttpUrl(banners[activeIndex]?.image);
    const currentStatus = currentUrl ? imageStatus[currentUrl] : undefined;
    if (currentUrl && currentStatus !== 'loaded' && currentStatus !== 'failed') return;
    loadSlide((activeIndex + 1) % banners.length);
  }, [banners, activeIndex, imageStatus, loadImage]);

  // 提早高優先權下載第一張：動態加一個 <link rel="preload" as="image" fetchpriority="high">（取代原本想用的隱藏 <img>：
  // 少一層 DOM、沒有 LCP 歸屬與破圖圖示的問題）。href 與背景圖用的是同一個字串（safeImg，背景圖只多了 CSS 跳脫、解析後相同），
  // 才打得到同一份快取。清單替換或畫面卸載時移除，不累積；這張已經載入成功過（記憶體紀錄）就不需要。
  const firstImageUrl = sanitizeHttpUrl(banners[0]?.image);
  useEffect(() => {
    if (!firstImageUrl || imageReadyCache[firstImageUrl]) return;
    const link = document.createElement('link');
    link.setAttribute('rel', 'preload');
    link.setAttribute('as', 'image');
    link.setAttribute('fetchpriority', 'high');
    link.setAttribute('href', firstImageUrl);
    document.head.appendChild(link);
    return () => {
      link.remove();
    };
  }, [firstImageUrl]);

  /** 第 i 張的位置。軌道不動、只移動各張：整條移走時，iPhone 會漏畫疊在上面的固定按鈕（站長 12-30 實機）。 */
  const place = (i: number): string => `translateX(${(s.lo + mod(i - s.lo, s.n) - i + s.off - s.pos) * 100}%)`;
  /**
   * 讓往旁邊 by 張的位置進窗口。窗口要搬時先結束進行中的動畫，否則正在離場的那張會被搬走而露出空白。
   * 讀寬度同時讓瀏覽器算完目前的位置，接著的動畫才會從這裡開始。
   */
  const cover = (by: number): void => {
    const track = trackRef.current as HTMLElement;
    const lo = Math.max(Math.min(s.lo, s.pos + by), s.pos + by - s.n + 1);
    if (lo !== s.lo) {
      s.lo = lo;
      track.style.transition = 'none'; // 各張沿用軌道的動畫設定
      Array.from(track.children, (el, i) => ((el as HTMLElement).style.transform = place(i)));
    }
    void track.offsetWidth;
  };
  const go = (by: number): void => {
    cover(by);
    // 連續換張時 Preact 看不出樣式有變，不會自己把關掉的動畫開回來。
    (trackRef.current as HTMLElement).style.transition = '';
    s.pos += by;
    s.off = 0;
    s.still = false;
    draw({});
  };
  /** 自動輪播。呼叫前計時都已經停掉。看不到畫面時不換張，回來才不會連跳。 */
  const start = (): void => {
    if (s.n > 1) s.timer = window.setInterval(() => document.hidden || go(1), AUTOPLAY_INTERVAL_MS);
  };

  const settle = (): void => {
    rest();
    draw({});
  };
  const grab = (p: Touch | MouseEvent): void => {
    if (s.n < 2) return;
    window.clearTimeout(s.timer);
    s.hold = 1;
    s.x = p.clientX;
    s.y = p.clientY;
    s.t = Date.now();
    settle();
  };
  const release = (): void => {
    if (s.hold === 1) start();
    // 作廢的拖曳放開後也會補發 click。
    if (s.hold > 1) s.end = Date.now();
    if (s.hold > 2) {
      go(Math.abs(s.off) > 0.25 || (s.dx > 30 && s.dx / (s.end - s.t) > 0.4) ? -Math.sign(s.off) : 0);
      s.timer = window.setTimeout(start, 4000);
    }
    s.hold = 0;
  };
  const move = (p: Touch | MouseEvent, touch?: TouchEvent): void => {
    if (!(s.hold & 1)) return;
    const dx = p.clientX - s.x;
    s.dx = Math.abs(dx);
    if (s.hold < 2) {
      // 手指直著滑是在捲頁。
      if (touch && Math.abs(p.clientY - s.y) > Math.max(8, s.dx)) return release();
      if (s.dx <= 8) return;
      s.hold = 3;
    }
    touch?.preventDefault();
    // 先定好位置再搬窗口：搬完寫上的要和接著重畫的一致，不然 Preact 以為沒變就不會改回來。
    s.off = Math.max(-1, Math.min(1, dx / ((trackRef.current as HTMLElement).offsetWidth || 300)));
    cover(-Math.sign(dx));
    draw({});
  };

  useEffect(() => {
    // 滑鼠拖出外框、在框外放開或切到別的視窗也要收到，所以聽 window；左鍵沒按著就是放開了。
    const onMouse = (e: Event): void => ((e as MouseEvent).buttons & 1 ? move(e as MouseEvent) : release());
    const types = ['mousemove', 'mouseup', 'blur'];
    for (const type of types) window.addEventListener(type, onMouse);
    start();
    return () => {
      window.clearTimeout(s.timer);
      // 卸載後手指才放開也會收到 touchend，不可再起計時。
      s.hold &= 2;
      for (const type of types) window.removeEventListener(type, onMouse);
    };
  }, [banners]);

  const location = useLocation();
  const inAppRef = useRef<OpenInApp>();
  // 有要在 App 內開的橫幅才讀核准清單。點擊當下還沒讀到就開外部：等讀完再開會被瀏覽器當成彈窗擋掉。
  useEffect(() => {
    if (banners.some((b) => b.inAppUrl)) import('@/features/banner-page/data/hosts').then((m) => m.fill(inAppRef, location), () => {});
  }, [banners]);

  const firstBanner = banners[0] ?? null;
  // 留空就不顯示（站長 12-30）：方便整張圖自己排版，不再帶入預設文字。
  const fixedTitle = firstBanner?.title?.trim();
  const fixedSubtitle = firstBanner?.subtitle?.trim();
  const fixedTitleColor = safeBannerColor(firstBanner?.titleColor, '#ffffff');
  const fixedSubtitleColor = safeBannerColor(firstBanner?.subtitleColor, '#e5edf8');

  return (
    <div class="banner-carousel">
      <div
        class="banner-track"
        id="banner-track"
        ref={trackRef}
        style={s.still ? 'transition:none' : undefined}
        onTransitionEnd={() => s.hold || settle()}
        onTouchStart={(e) => e.touches[1] || grab(e.touches[0] as Touch)}
        onTouchMove={(e) => move(e.touches[0] as Touch, e)}
        onTouchEnd={release}
        onTouchCancel={() => {
          s.off = 0; // 被系統中斷：回到原來那張
          release();
        }}
        onMouseDown={(e) => {
          if (e.button) return;
          e.preventDefault(); // 不選字、不觸發原生拖曳
          grab(e);
        }}
      >
        {banners.length === 0 ? (
          <div class="banner-slide skeleton-slide">
            <div class="banner-skeleton skeleton" />
          </div>
        ) : (
          banners.map((b, idx) => {
            const safeLink = safeBannerLinkUrl(b.linkUrl);
            const slideCss = `${safeLink ? 'cursor:pointer;' : ''}transform:${place(idx)}`;
            const safeImg = sanitizeHttpUrl(b.image);
            const status = safeImg ? imageStatus[safeImg] : undefined;
            const handleSlideClick = safeLink
              ? () => {
                  if (Date.now() - s.end < 400) return;
                  if (!inAppRef.current?.(b)) openExternal(safeLink);
                }
              : undefined;

            if (safeImg) {
              // 畫面和原本（a924c7b）完全一樣：slide 自己的 inline background-image。載入中是深色底；
              // loaded、timeout 設背景圖（timeout＝逾時後直接設，邊載邊顯示）；failed 不設——壞網址的背景圖本來就什麼都不畫，只剩深色底，
              // 所以失敗時的可見畫面沒有任何新樣式。
              const bgCss = status === 'loaded' || status === 'timeout'
                ? `background-image:url("${safeImg.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}");background-size:cover;background-position:center;`
                : '';
              return (
                <div
                  key={b.id || b._docId || `slide-${idx}`}
                  class={`banner-slide${status ? '' : ' banner-slide--loading'}`}
                  data-bg-src={safeImg}
                  data-banner-priority={idx === 0 ? 'high' : 'normal'}
                  data-banner-load-state={status === 'loaded' ? 'done' : (status ?? 'loading')}
                  style={bgCss + slideCss}
                  onClick={handleSlideClick}
                />
              );
            }

            const bgGradient = safeBannerGradient(b.gradient) || 'var(--bg-elevated)';
            return (
              <div
                key={b.id || b._docId || `slide-${idx}`}
                class="banner-slide banner-placeholder"
                style={`background:${bgGradient};${slideCss}`}
                onClick={handleSlideClick}
              >
                <div class="banner-img-placeholder">1200 × 545</div>
              </div>
            );
          })
        )}
      </div>

      <button
        class="banner-arrow banner-arrow-left"
        id="banner-prev"
        type="button"
        aria-hidden="true"
        tabIndex={-1}
        hidden
        onClick={() => go(-1)}
      />
      <button
        class="banner-arrow banner-arrow-right"
        id="banner-next"
        type="button"
        aria-hidden="true"
        tabIndex={-1}
        hidden
        onClick={() => go(1)}
      />

      {/* 按鈕不等橫幅資料：還沒讀到、讀取失敗或快照到期時也要能按；標題與說明才是橫幅的內容。 */}
      <div
        class="banner-content banner-fixed-content"
        style={`--banner-title-color:${fixedTitleColor};--banner-subtitle-color:${fixedSubtitleColor}`}
      >
        {!isIosApp() && (
          <button
            class="banner-nearby-activity-btn"
            type="button"
            aria-disabled="false"
            title={lt('尋找附近活動')}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onOpenNearbyMap(e);
            }}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.1"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M9 18l-6 3V6l6-3 6 3 6-3v15l-6 3-6-3Z" />
              <path d="M9 3v15" />
              <path d="M15 6v15" />
            </svg>
            <span>{lt('尋找附近活動')}</span>
          </button>
        )}
        <div class="banner-copy">
          {fixedTitle && <h2>{fixedTitle}</h2>}
          {fixedSubtitle && <p>{fixedSubtitle}</p>}
          <div class="banner-actions">
            <button
              class="banner-find-btn"
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenSearchModal(e);
              }}
            >
              <span>{lt('找活動')}</span>
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-3.5-3.5" />
              </svg>
            </button>
            <button
              class="primary-btn small home-create-event-btn banner-create-event-btn"
              type="button"
              style={canCreate ? undefined : 'display:none'}
              aria-busy={createBusy ? 'true' : undefined}
              onClick={(e) => {
                e.stopPropagation();
                onOpenCreateEvent(e);
              }}
            >
              {createBusy ? (
                <span class="busy-spinner" aria-hidden="true" />
              ) : (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.2"
                  stroke-linecap="round"
                  aria-hidden="true"
                >
                  <path d="M12 5v14" />
                  <path d="M5 12h14" />
                </svg>
              )}
              <span>{lt('我要開團')}</span>
            </button>
          </div>
        </div>
      </div>

      <div class="banner-dots" id="banner-dots">
        {Array.from({ length: bannerCount }, (_, i) => (
          <div
            key={`dot-${i}`}
            class={`banner-dot${i === activeIndex ? ' active' : ''}`}
            onClick={() => go(i - activeIndex)}
          />
        ))}
      </div>
    </div>
  );
}
