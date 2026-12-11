// 聖誕裝飾的共用座標（XmasDeco 畫 SVG、XmasSnow 算積雪地面都讀這裡，兩邊不會各寫一份而對不齊）。
// 下層畫布 800×96：y=92 是分頁列上緣；紅緞帶（橫條）中心 y=89.5、寬 4，上緣 y=87.5；QR 凸起圓心 (400,95)。
// 兩角 SVG viewBox 0 -4 98 50，底邊離分頁列上緣 2px：角落 y=v 在下層畫布是 v+44（禮物底 46 → 90，正好站在緞帶上）。

export interface GiftSpec { x: number; y: number; w: number; h: number; box: string; rib: string }
export interface CornerSpec { tree: { x: number; s: number }; gifts: GiftSpec[] }

export const CORNER_W = 98;
export const LEFT_CORNER: CornerSpec = {
  tree: { x: 20, s: 1 },
  gifts: [
    { x: 40, y: 25, w: 30, h: 21, box: 'var(--xd-red)', rib: 'var(--xd-gold)' },
    { x: 47, y: 13, w: 17, h: 12, box: 'var(--xd-gold)', rib: 'var(--xd-red)' },
    { x: 71, y: 33, w: 22, h: 13, box: 'var(--xd-green)', rib: 'var(--xd-red)' },
  ],
};
export const RIGHT_CORNER: CornerSpec = {
  tree: { x: 78, s: 0.92 },
  gifts: [
    { x: 4, y: 31, w: 22, h: 15, box: 'var(--xd-gold)', rib: 'var(--xd-green)' },
    { x: 26, y: 23, w: 30, h: 23, box: 'var(--xd-blue)', rib: 'var(--xd-gold)' },
    { x: 33, y: 11, w: 16, h: 12, box: 'var(--xd-red)', rib: '#fff' },
  ],
};
/** 聖誕樹三層：[頂點 y, 底半寬, 底 y]（樹本身座標，原點在樹幹中心上方）；星星當成一層小三角。 */
export const TIERS: [number, number, number][] = [[20, 18, 40], [11, 15, 29], [3, 11, 19]];
const STAR: [number, number, number] = [-3, 6, 6];

export const RIBBON_TOP = 87.5;
export const BAR_TOP = 92;
export const BUMP_CY = 95;
/** 凸起紅緞帶外緣半徑（原邊線 63.5＋位移 3＋半寬 2）。 */
export const ARC_OUT = 68.5;
/** 雪人站的位置（下層畫布座標）：靠在 QR 凸起左側弧腳，360 寬也只輕碰綠禮物右緣。 */
export const SNOWMAN_X = 324;
export const SNOWMAN_Y = 82.5;

/** 積雪上限（px）：緞帶上 20；兩角禮物腳邊 8（禮物半埋但認得出來）；禮物頂 5。 */
export const CAP = 20;
export const CORNER_BANK = 8;
export const GIFT_CAP = 5;

export interface Ground {
  /** 緞帶上緣的螢幕 y（相對畫布頂）。 */
  ry: number;
  /** 緞帶上的雪堆上限（每欄 CSS px）；0＝這欄沒有緞帶平面（QR 凸起、畫面外）。 */
  bank: Float32Array;
  /** 緞帶以外的落點：禮物頂、聖誕樹、凸起弧的螢幕 y；沒有東西時是 Infinity。 */
  base: Float32Array;
  /** 禮物頂上的雪帽上限；聖誕樹與凸起弧是 0（落雪到那裡就化掉，樹上的雪由 SVG 畫）。 */
  cap: Float32Array;
  /** 每一欄的起伏與快慢係數，讓雪堆不是一條平線。 */
  lump: Float32Array;
  pace: Float32Array;
  /** 沒有任何平面時落雪消失的高度（分頁列上緣）。 */
  floor: number;
}

export interface CornerBox { left: number; top: number; spec: CornerSpec }

const smooth = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v * v * (3 - 2 * v));

/** 相鄰欄高低差不超過 1.5px（雪的休止角），把突兀的尖柱削掉；只在同一平面內比。 */
function repose(cap: Float32Array, same: (a: number, b: number) => boolean): void {
  for (let x = 1; x < cap.length; x++) if (same(x, x - 1)) cap[x] = Math.min(cap[x]!, cap[x - 1]! + 1.5);
  for (let x = cap.length - 2; x >= 0; x--) if (same(x, x + 1)) cap[x] = Math.min(cap[x]!, cap[x + 1]! + 1.5);
}

/**
 * 算出每一欄的地面與積雪上限。座標都是 CSS px、相對畫布左上：
 * bx/by＝下層 800 寬 SVG 的左上；corners＝兩角 SVG 的左上（viewBox y=-4 對齊 top）。
 */
export function buildGround(width: number, bx: number, by: number, corners: CornerBox[]): Ground {
  const w = Math.max(0, Math.round(width));
  const bank = new Float32Array(w);
  const base = new Float32Array(w).fill(Infinity);
  const cap = new Float32Array(w);
  const lump = new Float32Array(w);
  const pace = new Float32Array(w);
  const ribbonDx = Math.sqrt(ARC_OUT * ARC_OUT - (BUMP_CY - RIBBON_TOP) * (BUMP_CY - RIBBON_TOP));
  for (let x = 0; x < w; x++) {
    const c = x + 0.5 - bx;
    const dx = Math.abs(c - 400);
    if (c >= 0 && c <= 800) {
      if (dx < ribbonDx) {
        base[x] = by + BUMP_CY - Math.sqrt(ARC_OUT * ARC_OUT - dx * dx);
      } else {
        // 靠凸起弧腳留 5px 淺雪（雪人站這裡），往外 30px 漸到滿；畫面兩端略收。
        bank[x] = (5 + (CAP - 5) * smooth((dx - ribbonDx) / 30)) * (0.55 + 0.45 * smooth(Math.min(x, w - 1 - x) / 14));
      }
    }
    lump[x] = 0.84 + 0.16 * (0.5 + 0.3 * Math.sin(c * 0.11 + 1.3) + 0.2 * Math.sin(c * 0.037 + 4.1));
    pace[x] = 0.5 + 0.5 * Math.sin(c * 0.053 + 0.7) * Math.cos(c * 0.021);
  }
  for (const { left, top, spec } of corners) {
    const l0 = Math.floor(left);
    const oy = top + 4;
    // 兩角禮物腳邊的雪只到 CORNER_BANK（禮物半埋、樹幹埋住），角落外 24px 內漸回滿。
    for (let x = Math.max(0, l0 - 24); x < Math.min(w, l0 + CORNER_W + 24); x++) {
      const out = x < l0 ? l0 - x : Math.max(0, x - (l0 + CORNER_W - 1));
      const b = bank[x]!;
      if (b > CORNER_BANK) bank[x] = CORNER_BANK + (b - CORNER_BANK) * smooth(out / 24);
    }
    const t = spec.tree;
    for (const [ay, hw, byy] of [...TIERS, STAR]) {
      const half = hw * t.s;
      for (let x = Math.max(0, Math.ceil(left + t.x - half)); x < Math.min(w, left + t.x + half); x++) {
        const u = Math.abs(x + 0.5 - left - t.x) / half;
        const y = oy + t.s * (ay + (byy - ay) * u);
        if (y < base[x]!) {
          base[x] = y;
          cap[x] = 0;
        }
      }
    }
    for (const g of spec.gifts) {
      // 雪帽比禮物左右各多 1px，看起來像蓋過邊緣。
      for (let x = Math.max(0, Math.floor(left + g.x - 1)); x < Math.min(w, left + g.x + g.w + 1); x++) {
        const y = oy + g.y;
        if (y <= base[x]!) {
          base[x] = y;
          const edge = Math.min(x + 1.5 - left - g.x, left + g.x + g.w + 0.5 - x);
          cap[x] = GIFT_CAP * (0.5 + 0.5 * smooth(edge / 4));
        }
      }
    }
  }
  repose(bank, (a, b) => bank[a]! > 0 && bank[b]! > 0);
  repose(cap, (a, b) => Math.abs(base[a]! - base[b]!) < 0.5);
  return { ry: by + RIBBON_TOP, bank, base, cap, lump, pace, floor: by + BAR_TOP };
}

/** 積雪進度 level（0～1）時某一欄的雪厚：中段各處快慢略不同，到 1 時全部到各自上限。 */
export function depthAt(capArr: Float32Array, g: Ground, x: number, level: number): number {
  const l = Math.min(1, Math.max(0, level + 0.8 * (g.pace[x]! - 0.5) * level * (1 - level)));
  return capArr[x]! * g.lump[x]! * l;
}

/** 某一欄目前的落點（雪花碰到就停）：緞帶雪面、禮物雪帽、樹或凸起弧，取最高者；都沒有就是分頁列上緣。 */
export function surfaceAt(g: Ground, x: number, level: number): number {
  let y = g.bank[x]! > 0 ? g.ry - depthAt(g.bank, g, x, level) : g.floor;
  const b = g.base[x]!;
  if (b < Infinity) y = Math.min(y, b - depthAt(g.cap, g, x, level));
  return y;
}

