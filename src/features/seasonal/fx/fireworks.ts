// 跨年煙火（站長 2026-12-28）：每 15 秒一枚，樣式與高度隨機，且都跟上一枚不同。
// 省電：兩枚之間沒有任何動畫迴圈，只剩一個計時器；畫布只有那枚煙火的大小，放完就縮成 0。
// 頁面在背景不發射、減少動態效果不發射、記分全螢幕不發射。不讀資料、不呼叫後端。
export const STYLES = ['peony', 'willow', 'ring', 'palm', 'glitter', 'multi'] as const;
export type FireworkStyle = (typeof STYLES)[number];
export const TIERS = ['low', 'mid', 'high'] as const;
export type FireworkTier = (typeof TIERS)[number];

export const INTERVAL_MS = 15_000;
/** 主題出現後第一枚先等這麼久，不必等滿 15 秒。 */
export const FIRST_MS = 3_000;
/** 開花中心離畫面可用範圍底部的比例（可用範圍＝標題列下緣到分頁列上緣）；半徑倍率。 */
const TIER_SPEC: Record<FireworkTier, { h: number; r: number }> = {
  low: { h: 0.36, r: 0.72 },
  mid: { h: 0.57, r: 0.88 },
  high: { h: 0.78, r: 1 },
};
const RISE_S = 1.05;

type Rgb = [number, number, number];
/** 每組：主色、第二色。淺色底用濃色（multiply），深色底用亮色（screen）。 */
const PALETTES: { light: [Rgb, Rgb]; dark: [Rgb, Rgb] }[] = [
  { light: [[214, 32, 92], [240, 140, 0]], dark: [[255, 92, 140], [255, 208, 110]] },
  { light: [[20, 110, 220], [130, 60, 210]], dark: [[96, 180, 255], [196, 140, 255]] },
  { light: [[0, 150, 120], [220, 150, 0]], dark: [[84, 236, 190], [255, 226, 130]] },
  { light: [[130, 50, 200], [225, 40, 110]], dark: [[190, 136, 255], [255, 120, 170]] },
];
const GOLD: { light: [Rgb, Rgb]; dark: [Rgb, Rgb] } = { light: [[214, 134, 0], [190, 84, 0]], dark: [[255, 206, 104], [255, 150, 60]] };

/** 一顆火花：位置是時間的公式（含空氣阻力與重力），尾巴直接用公式往回畫，不必靠殘影，每格清乾淨不留痕。 */
interface Spark { x: number; y: number; vx: number; vy: number; k: number; g: number; t0: number; life: number; tail: number; w: number; c: Rgb; c2: Rgb; blink: number }

export interface Shot { style: FireworkStyle; tier: FireworkTier }

function pick<T>(list: readonly T[], not?: T): T {
  const pool = list.filter((v) => v !== not);
  return pool[Math.floor(Math.random() * pool.length)]!;
}
export function nextShot(prev: Shot | null): Shot {
  return { style: pick(STYLES, prev?.style), tier: pick(TIERS, prev?.tier) };
}

/** 依樣式產生火花，原點是開花中心，R 是外觀半徑。 */
export function buildSparks(style: FireworkStyle, R: number, colors: [Rgb, Rgb]): Spark[] {
  const [a, b] = colors;
  const out: Spark[] = [];
  const add = (deg: number, dist: number, o: Partial<Spark>): void => {
    const k = o.k ?? 2.4;
    const v = dist * k;
    out.push({ x: 0, y: 0, vx: Math.cos(deg) * v, vy: Math.sin(deg) * v, k, g: 26, t0: 0, life: 1.7, tail: 0.16, w: 2, c: a, c2: a, blink: 0, ...o });
  };
  const TAU = Math.PI * 2;
  if (style === 'peony') {
    // 牡丹：三層圓球，外圈主色、內圈第二色
    for (const [n, d, c] of [[34, 1, a], [24, 0.68, a], [14, 0.36, b]] as [number, number, Rgb][]) {
      for (let i = 0; i < n; i++) add((i / n) * TAU + d * 3, R * d * (0.94 + Math.random() * 0.1), { c, c2: b, w: 2.5, tail: 0.13, life: 1.6 + Math.random() * 0.3 });
    }
  } else if (style === 'willow') {
    // 柳樹：金色長絲往下垂，留很久
    for (let i = 0; i < 40; i++) {
      const up = Math.random();
      add((i / 40) * TAU, R * (0.5 + 0.45 * up), { k: 2, g: 62, life: 2.7 + Math.random() * 0.7, tail: 0.85, w: 1.5, c: a, c2: b });
    }
  } else if (style === 'ring') {
    // 環形：一個正圓環加一個斜的橢圓環，中間空的
    for (let i = 0; i < 38; i++) add((i / 38) * TAU, R * 0.92, { k: 3, g: 12, w: 2.8, tail: 0.07, life: 1.75 });
    for (let i = 0; i < 30; i++) {
      const t = (i / 30) * TAU;
      const ex = Math.cos(t) * 0.62;
      const ey = Math.sin(t) * 0.2;
      const x = ex * Math.cos(-0.5) - ey * Math.sin(-0.5);
      const y = ex * Math.sin(-0.5) + ey * Math.cos(-0.5);
      add(Math.atan2(y, x), R * Math.hypot(x, y), { k: 3, g: 12, w: 2.3, tail: 0.05, life: 1.75, c: b, c2: b });
    }
  } else if (style === 'palm') {
    // 棕櫚：少少幾根粗枝，往上開再彎下來
    for (let i = 0; i < 11; i++) add(-Math.PI / 2 + (i - 5) * 0.47, R * (0.98 - Math.abs(i - 5) * 0.035), { k: 2.1, g: 52, life: 2.2, tail: 0.62, w: 4.2, c: a, c2: b });
  } else if (style === 'glitter') {
    // 閃爍：散開後每一點各自明滅
    for (let i = 0; i < 84; i++) add(Math.random() * TAU, R * Math.sqrt(0.06 + Math.random() * 0.94), { k: 3.2, g: 16, life: 2 + Math.random() * 0.9, tail: 0, w: 3, c: i % 3 ? a : b, c2: b, blink: 5 + Math.random() * 5 });
  } else {
    // 千輪：先散成七顆，再各開一朵小花
    for (let j = 0; j < 7; j++) {
      const dir = (j / 6) * TAU + 0.4;
      const d = j === 6 ? 0 : R * 0.64;
      const cx = Math.cos(dir) * d;
      const cy = Math.sin(dir) * d;
      const t0 = 0.42 + j * 0.09;
      if (d) add(dir, d * 1.15, { k: 4, g: 8, life: 0.5, tail: 0.1, w: 1.8, c: b });
      for (let i = 0; i < 14; i++) add((i / 14) * TAU, R * 0.32, { x: cx, y: cy, k: 3.4, g: 20, t0, life: 1.15, tail: 0.1, w: 2, c: j % 2 ? a : b, c2: a });
    }
  }
  return out;
}

const posX = (s: Spark, t: number): number => s.x + (s.vx / s.k) * (1 - Math.exp(-s.k * t));
const posY = (s: Spark, t: number): number => s.y + (s.vy / s.k) * (1 - Math.exp(-s.k * t)) + 0.5 * s.g * t * t;

/** 畫某一刻的火花（t＝開花後秒數）。 */
export function drawSparks(ctx: CanvasRenderingContext2D, sparks: Spark[], t: number, lighten = 0): void {
  const ch = (from: number, to: number, m: number): number => {
    const v = from + (to - from) * m;
    return Math.round(v + (255 - v) * lighten);
  };
  ctx.lineCap = 'round';
  for (const s of sparks) {
    const u = t - s.t0;
    if (u < 0 || u > s.life) continue;
    const p = u / s.life;
    let a = p < 0.55 ? 1 : 1 - (p - 0.55) / 0.45;
    if (s.blink) a *= Math.sin(u * s.blink * 6.28 + s.vx) > -0.1 || u < 0.25 ? 1 : 0.08;
    if (a <= 0.02) continue;
    const m = Math.max(0, Math.min(1, (p - 0.35) / 0.4));
    const col = `rgb(${ch(s.c[0], s.c2[0], m)},${ch(s.c[1], s.c2[1], m)},${ch(s.c[2], s.c2[2], m)})`;
    ctx.strokeStyle = ctx.fillStyle = col;
    const x = posX(s, u);
    const y = posY(s, u);
    if (s.tail) {
      const back = Math.min(u, s.tail);
      const n = s.tail > 0.4 ? 6 : 3;
      let px = x;
      let py = y;
      for (let i = 1; i <= n; i++) {
        const v = u - (back * i) / n;
        const qx = posX(s, v);
        const qy = posY(s, v);
        ctx.globalAlpha = a * (1 - (i - 1) / n) * 0.8;
        ctx.lineWidth = s.w * (1 - (0.6 * (i - 1)) / n);
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(qx, qy);
        ctx.stroke();
        px = qx;
        py = qy;
      }
    }
    ctx.globalAlpha = a;
    ctx.beginPath();
    ctx.arc(x, y, s.w * (s.blink ? 0.62 : 0.68), 0, 6.29);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** 預覽台與截圖台用：正式站不會設定 onShot，也不會呼叫 fire。 */
export const fireworksDev: { fire: ((shot?: Partial<Shot>) => void) | null; auto: boolean; freeze: number | null } = { fire: null, auto: true, freeze: null };

/** 首頁橫幅（深底白字）。 */
const BANNER = '#page-home .banner-carousel';

export function startFireworks(canvas: HTMLCanvasElement, lit: HTMLCanvasElement): () => void {
  const ctx = canvas.getContext('2d');
  const lctx = lit.getContext('2d');
  if (!ctx || !lctx) return () => undefined;
  const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const root = document.documentElement;
  let timer = 0;
  let raf = 0;
  let prev: Shot | null = null;

  const clear = (): void => {
    cancelAnimationFrame(raf);
    raf = 0;
    for (const c of [canvas, lit]) {
      c.style.display = 'none';
      c.width = c.height = 0;
    }
  };
  const blocked = (): boolean => document.visibilityState === 'hidden' || !!mq?.matches || root.classList.contains('cp-score-full');

  const fire = (want?: Partial<Shot>): void => {
    if (blocked()) return;
    clear();
    const shot = { ...nextShot(prev), ...want };
    prev = shot;
    const nav = document.getElementById('bottom-tabs')?.getBoundingClientRect();
    const bar = document.getElementById('top-bar')?.getBoundingClientRect();
    if (!nav || !bar || !nav.width) return;
    const spec = TIER_SPEC[shot.tier];
    const area = nav.top - bar.bottom;
    const R = Math.min(nav.width * 0.3, area * 0.22, 150) * spec.r;
    const half = Math.ceil(R * 1.2);
    const cx = nav.left + half + Math.random() * Math.max(0, nav.width - half * 2);
    const cy = nav.top - area * spec.h;
    const top = Math.floor(cy - half);
    const w = half * 2;
    const h = Math.ceil(nav.top - top);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const left = Math.round(cx - half);
    canvas.style.cssText = `display:block;width:${w}px;height:${h}px;transform:translate(${left}px,${top}px)`;
    const mode = root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    const colors = (shot.style === 'willow' ? GOLD : pick(PALETTES))[mode];
    const banner = mode === 'light' ? document.querySelector(BANNER) : null;
    if (banner) {
      lit.width = canvas.width;
      lit.height = canvas.height;
      lit.style.cssText = canvas.style.cssText;
    }
    const sparks = buildSparks(shot.style, R, colors);
    const end = Math.max(...sparks.map((s) => s.t0 + s.life));
    const sway = (Math.random() - 0.5) * R * 0.5;
    const rocket = (p: number): [number, number] => [half + sway * (1 - p) * (1 - p), h - (h - half) * (1 - (1 - p) * (1 - p))];
    const paint = (c: CanvasRenderingContext2D, t: number, lighten: number): void => {
      if (t >= RISE_S) {
        c.setTransform(dpr, 0, 0, dpr, half * dpr, half * dpr);
        drawSparks(c, sparks, t - RISE_S, lighten);
        return;
      }
      c.lineCap = 'round';
      c.strokeStyle = `rgb(${(mode === 'dark' || lighten ? GOLD.dark : GOLD.light)[0].join(',')})`;
      for (let i = 0; i < 6; i++) {
        const p1 = Math.max(0, t / RISE_S - i * 0.03);
        c.globalAlpha = (1 - i / 6) * (t / RISE_S > 0.85 ? 0.6 : 1);
        c.lineWidth = 2.6 - i * 0.35;
        c.beginPath();
        c.moveTo(...rocket(p1));
        c.lineTo(...rocket(Math.max(0, p1 - 0.03)));
        c.stroke();
      }
      c.globalAlpha = 1;
    };
    const start = performance.now();
    let last = 0;
    const tick = (now: number): void => {
      raf = requestAnimationFrame(tick);
      if (now - last < 15) return; // 120Hz 螢幕也只畫到 60fps
      last = now;
      const t = fireworksDev.freeze ?? (now - start) / 1000;
      if (t > RISE_S + end) {
        clear();
        return;
      }
      for (const c of banner ? [ctx, lctx] : [ctx]) {
        c.setTransform(dpr, 0, 0, dpr, 0, 0);
        c.clearRect(0, 0, w, h);
      }
      if (!banner) {
        paint(ctx, t, 0);
        return;
      }
      // 橫幅外畫在 multiply 那張、橫幅內畫在 screen 那張；每格重讀位置，捲動時分界跟著走。
      const b = banner.getBoundingClientRect();
      const split = (c: CanvasRenderingContext2D, inside: boolean): void => {
        c.save();
        c.beginPath();
        if (!inside) c.rect(0, 0, w, h);
        c.rect(b.left - left, b.top - top, b.width, b.height);
        c.clip('evenodd');
        paint(c, t, inside ? 0.45 : 0);
        c.restore();
      };
      split(ctx, false);
      if (b.bottom > top) split(lctx, true);
    };
    raf = requestAnimationFrame(tick);
  };

  // 手機捲動時網址列伸縮也會觸發 resize，但只變高度：讓這枚放完，寬度變了（轉向、改視窗）才收掉。
  let width = window.innerWidth;
  const onResize = (): void => {
    if (window.innerWidth === width) return;
    width = window.innerWidth;
    clear();
  };

  const schedule = (ms: number): void => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (fireworksDev.auto) fire();
      schedule(INTERVAL_MS);
    }, ms);
  };
  const sync = (): void => {
    clearTimeout(timer);
    if (document.visibilityState === 'hidden' || mq?.matches) clear();
    else schedule(FIRST_MS);
  };
  fireworksDev.fire = fire;
  document.addEventListener('visibilitychange', sync);
  mq?.addEventListener?.('change', sync);
  window.addEventListener('resize', onResize);
  sync();
  return () => {
    clearTimeout(timer);
    clear();
    fireworksDev.fire = null;
    document.removeEventListener('visibilitychange', sync);
    mq?.removeEventListener?.('change', sync);
    window.removeEventListener('resize', onResize);
  };
}
