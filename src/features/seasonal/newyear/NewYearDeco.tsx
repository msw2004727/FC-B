// 跨年裝飾（站長 2026-12-28）：分頁列上緣的夜景天際線，左邊摩天輪、右邊台北 101，全部內嵌 SVG、無外部圖片。
// 只由 seasonal-gate 在開關打開時動態載入；本檔不得被入口或其他靜態路徑 import。
// 座標：畫布 800×130、置中裁切，y=126 是分頁列上緣，x=400 對準 QR 凸起（圓心 (400,129)、邊線半徑 63.5）。
// 摩天輪、101 各自置中在 QR 凸起左右兩側（站長 2026-12-28：放左右側中間、不要太貼 QR 碼）；首頁兩顆浮球維持原位、疊在裝飾前面（站長 12-28：不要因為主題被推高）。
import './newyear-deco.css';
import type { JSX } from 'preact';
import { useEffect } from 'preact/hooks';

const GROUND = 126;
/** 摩天輪小畫布 100×130，輪心在 (50,73)。 */
const WHEEL = { x: 50, y: 73, r: 36 };
const CABINS = 12;

/** 建築：[左, 寬, 高, 前後層, 屋頂]。屋頂 0 平、1 天線、2 退縮。左右兩端只在寬螢幕看得到。 */
type Building = [number, number, number, 0 | 1, 0 | 1 | 2];
const BUILDINGS: Building[] = [
  // 後層（淡）
  [6, 24, 34, 0, 0], [40, 20, 48, 0, 1], [70, 26, 40, 0, 0], [112, 20, 52, 0, 1], [150, 30, 34, 0, 0], [190, 18, 46, 0, 2], [226, 24, 36, 0, 0], [262, 16, 26, 0, 0],
  [516, 18, 34, 0, 0], [544, 24, 46, 0, 2], [584, 18, 36, 0, 0], [612, 24, 54, 0, 1], [654, 28, 38, 0, 0], [700, 22, 46, 0, 0], [738, 20, 34, 0, 0], [768, 26, 50, 0, 2],
  // 前層
  [0, 20, 22, 1, 0], [22, 18, 30, 1, 0], [42, 24, 20, 1, 0], [68, 10, 30, 1, 0], [78, 22, 24, 1, 0], [100, 18, 34, 1, 2], [120, 28, 22, 1, 0], [150, 20, 38, 1, 1], [172, 24, 24, 1, 0], [198, 20, 32, 1, 0], [220, 16, 20, 1, 0], [238, 20, 28, 1, 2], [260, 20, 15, 1, 0],
  [512, 16, 18, 1, 0], [530, 20, 28, 1, 0], [552, 18, 20, 1, 0], [572, 20, 34, 1, 1], [594, 26, 22, 1, 0], [622, 18, 36, 1, 2], [642, 26, 24, 1, 0], [670, 20, 32, 1, 0], [692, 26, 20, 1, 0], [720, 20, 34, 1, 1], [742, 24, 22, 1, 0], [768, 32, 28, 1, 0],
];

function skyline(layer: 0 | 1): { body: string; windows: string; roofs: string } {
  let body = '';
  let windows = '';
  let roofs = '';
  let seed = 11;
  const rnd = (): number => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  for (const [x, w, h, l, roof] of BUILDINGS) {
    if (l !== layer) continue;
    const top = GROUND - h;
    body += `M${x} ${GROUND}V${top}h${w}V${GROUND}Z`;
    if (roof === 1) body += `M${x + w / 2 - 0.6} ${top}v-8h1.2v8Z`;
    if (roof === 2) body += `M${x + 3} ${top}v-4h${w - 6}v4Z`;
    roofs += `M${x - 0.5} ${top + 1.6}q0 -3 3 -3h${w - 5}q3 0 3 3Z`;
    if (!layer) continue;
    for (let wy = top + 4; wy < GROUND - 5; wy += 5) {
      for (let wx = x + 3; wx < x + w - 3.5; wx += 4.6) if (rnd() < 0.5) windows += `M${wx.toFixed(1)} ${wy}h2v2.4h-2Z`;
    }
  }
  return { body, windows, roofs };
}
const BACK = skyline(0);
const FRONT = skyline(1);

/** QR 凸起與分頁列上緣的燈帶（同聖誕緞帶的走法：原邊線向外平移 d）。 */
function bumpPath(d: number): string {
  const r = 63.5 + d;
  const y = GROUND + 0.5 - d;
  const dx = Math.sqrt(r * r - (129 - y) * (129 - y));
  return `M0 ${y}H${(400 - dx).toFixed(2)}A${r} ${r} 0 0 1 ${(400 + dx).toFixed(2)} ${y}H800`;
}

/** 台北 101：裙樓、收分塔身、八個往外斜的斗狀節、塔冠與尖頂。原點在塔底中心、往上為負。 */
function Tower(): JSX.Element {
  const segs: JSX.Element[] = [];
  for (let i = 0; i < 8; i++) {
    const y = -36 - i * 7;
    segs.push(
      <g key={i}>
        <path d={`M-7.6 ${y}L-10.4 ${y - 7}H10.4L7.6 ${y}Z`} fill="url(#ny-glass)" />
        <path d={`M-10.8 ${y - 6.8}H10.8`} stroke="var(--ny-gold)" stroke-width="1" />
        <path d={`M-4.2 ${y - 1.4}L-5 ${y - 5.2}M0 ${y - 1.4}V${y - 5.2}M4.2 ${y - 1.4}L5 ${y - 5.2}`} stroke="var(--ny-lit)" stroke-width="1" opacity=".75" />
      </g>,
    );
  }
  return (
    <svg class="ny-tower" width="50" height="130" viewBox="-25 -126 50 130">
      <defs>
        <linearGradient id="ny-glass" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" style="stop-color:var(--ny-tower2)" />
          <stop offset=".45" style="stop-color:var(--ny-tower)" />
          <stop offset="1" style="stop-color:var(--ny-tower2)" />
        </linearGradient>
      </defs>
      <path d="M-20 0V-11H-13V-14H13V-11H20V0Z" fill="var(--ny-tower2)" />
      <path d="M-17 -7.5H-10M10 -7.5H17M-17 -4H-10M10 -4H17" stroke="var(--ny-lit)" stroke-width="1.3" stroke-dasharray="2 1.4" />
      <path d="M-12.4 0L-8.4 -36H8.4L12.4 0Z" fill="url(#ny-glass)" />
      <path d="M-6.6 -4L-5 -26M-2.2 -4L-1.8 -26M2.2 -4L1.8 -26M6.6 -4L5 -26" stroke="var(--ny-lit)" stroke-width="1" stroke-dasharray="2.2 2" opacity=".8" />
      <circle cy="-31.5" r="2.7" fill="none" stroke="var(--ny-gold)" stroke-width="1.2" />
      {segs}
      <path d="M-6 -92V-96.5H6V-92ZM-4 -96.5V-101H4V-96.5ZM-2.2 -101L-1.4 -105.5H1.4L2.2 -101Z" fill="var(--ny-tower2)" />
      <path d="M-6 -96.5H6M-4 -101H4" stroke="var(--ny-gold)" stroke-width=".9" />
      <path d="M0 -105V-120" stroke="var(--ny-gold)" stroke-width="1.5" stroke-linecap="round" />
      <circle cy="-120" r="1.6" fill="var(--ny-pink)" />
    </svg>
  );
}

const CABIN_COLORS = ['var(--ny-pink)', 'var(--ny-gold)', 'var(--ny-cyan)'];
/** 會轉的輪盤自成一個小 SVG，只用 transform 旋轉（交給 GPU，不重畫）；車廂是圓艙，轉到哪裡都不會歪。 */
function Wheel(): JSX.Element {
  const { r } = WHEEL;
  const at = (deg: number, rad: number): string => {
    const a = (deg * Math.PI) / 180;
    return `${(rad * Math.cos(a)).toFixed(2)} ${(rad * Math.sin(a)).toFixed(2)}`;
  };
  const idx = Array.from({ length: CABINS }, (_, i) => i);
  return (
    <svg class="ny-wheel" width="88" height="88" viewBox="-44 -44 88 88">
      <circle r={r} fill="var(--ny-disc)" />
      <path d={idx.map((i) => `M0 0L${at(i * 30, r)}`).join('')} stroke="var(--ny-spoke)" stroke-width=".9" />
      <circle r={r} fill="none" stroke="var(--ny-glow)" stroke-width="7" />
      <circle r={r} fill="none" stroke="var(--ny-rim)" stroke-width="2" />
      <circle r={r - 5} fill="none" stroke="var(--ny-rim)" stroke-width=".9" />
      <circle r={r - 2.5} fill="none" stroke="var(--ny-lit)" stroke-width="1.8" stroke-linecap="round" stroke-dasharray="0 4.386" />
      {idx.map((i) => {
        const [x, y] = at(i * 30, r + 2).split(' ');
        return (
          <g key={i} transform={`translate(${x} ${y})`}>
            <circle r="4.3" fill={CABIN_COLORS[i % 3]} />
            <circle r="1.9" fill="var(--ny-lit)" />
          </g>
        );
      })}
      <circle r="4.6" fill="var(--ny-rim)" />
      <circle r="2.2" fill="var(--ny-lit)" />
    </svg>
  );
}

function Skyline(): JSX.Element {
  const { x, y } = WHEEL;
  return (
    <div class="ny ny-city" aria-hidden="true">
      <svg class="ny-c" width="800" height="130" viewBox="0 0 800 130">
        <path d={BACK.body} fill="var(--ny-far)" />
        <path class="ny-roof" d={BACK.roofs} />
        <path d={FRONT.body} fill="var(--ny-near)" />
        <path d={FRONT.windows} fill="var(--ny-lit)" opacity=".85" />
        <path class="ny-roof" d={FRONT.roofs} />
      </svg>
      <div class="ny-ferris">
        <svg width="100" height="130" viewBox="0 0 100 130">
          <path d={`M${x} ${y}L${x - 19} ${GROUND}M${x} ${y}L${x + 19} ${GROUND}`} stroke="var(--ny-leg)" stroke-width="3.4" stroke-linecap="round" />
        </svg>
        <Wheel />
        <svg width="100" height="130" viewBox="0 0 100 130">
          <path d={`M${x - 27} ${GROUND}V${GROUND - 6}H${x + 27}V${GROUND}Z`} fill="var(--ny-leg)" />
          <path d={`M${x - 24} ${GROUND - 3}H${x + 24}`} stroke="var(--ny-lit)" stroke-width="1.4" stroke-dasharray="2 2.4" />
        </svg>
      </div>
      <Tower />
    </div>
  );
}

function LightLine(): JSX.Element {
  return (
    <div class="ny ny-line" aria-hidden="true">
      <svg class="ny-c" width="800" height="130" viewBox="0 0 800 130">
        <path d={bumpPath(1)} fill="none" stroke="var(--ny-near)" stroke-width="3" />
        <path d={bumpPath(1)} fill="none" stroke="var(--ny-gold)" stroke-width="2" stroke-linecap="round" stroke-dasharray="0 6" />
      </svg>
    </div>
  );
}

export function NewYearDeco(): JSX.Element {
  useEffect(() => {
    const el = document.documentElement;
    el.classList.add('ny-on');
    return () => el.classList.remove('ny-on');
  }, []);
  return (
    <>
      <Skyline />
      <LightLine />
    </>
  );
}
