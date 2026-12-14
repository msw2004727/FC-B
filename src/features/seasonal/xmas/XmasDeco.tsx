// 聖誕上下邊條裝飾（站長 12-09 混搭定案，預覽見 PM 筆記 xmas-bars）。全部內嵌 SVG、無外部圖片。
// 只由 seasonal-gate 在開關打開時動態載入；本檔不得被入口或其他靜態路徑 import。
// 座標：上層 y=0 是標題列下緣；下層 y=92 是分頁列上緣，QR 凸起圓心 (400,95)、原邊線半徑 63.5。
// 12-10 站長：加降雪、積雪、結冰與雪人（xmas-snow.ts）；座標共用 xmas-geo.ts（取代原本寫死在 Corners 的禮物座標，讓積雪對得上）。
import './xmas-deco.css';
import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { BUMP_CY, LEFT_CORNER, RIGHT_CORNER, SNOWMAN_X, SNOWMAN_Y, TIERS, type CornerSpec } from './xmas-geo';
import { startSnow } from './xmas-snow';

const COLORS = ['var(--xd-red)', 'var(--xd-gold)', 'var(--xd-green)', 'var(--xd-blue)'];
const GLOW_IDS = ['r', 'y', 'g', 'b'];
const GLOW_PREFIX = 'xmas-deco-glow-';

function GlowDefs(): JSX.Element {
  return (
    <defs>
      {COLORS.map((c, i) => (
        <radialGradient key={i} id={`${GLOW_PREFIX}${GLOW_IDS[i]}`}>
          <stop offset="0" style={`stop-color:${c};stop-opacity:.9`} />
          <stop offset="1" style={`stop-color:${c};stop-opacity:0`} />
        </radialGradient>
      ))}
    </defs>
  );
}

/** 一顆朝下的燈泡，底座在 (x,y)。 */
function Bulb({ x, y, i }: { x: number; y: number; i: number }): JSX.Element {
  const k = i % 4;
  return (
    <g transform={`translate(${x} ${y}) scale(1.25)`}>
      <circle class="xd-glow" cy="7.5" r="9" fill={`url(#${GLOW_PREFIX}${GLOW_IDS[k]})`} />
      <rect x="-1.7" width="3.4" height="2.8" rx=".6" fill="var(--xd-wire)" />
      <ellipse class={`xd-tw xd-d${i % 3}`} cy="7.3" rx="3.1" ry="4.6" fill={COLORS[k]} />
      <ellipse cx="-1" cy="8.6" rx=".9" ry="1.4" fill="#fff" opacity=".55" />
    </g>
  );
}

function TopLights(): JSX.Element {
  const scallops: string[] = [];
  // 燈泡落在 40 的倍數（含畫布中心 400）：360／375／390／412 寬裁切時兩端都不會剛好切半顆燈泡（原本 360 寬左右各半顆）
  for (let x = -20; x < 800; x += 40) scallops.push(`Q${x + 20} 10 ${x + 40} 1`);
  return (
    <div class="xd xd-top" aria-hidden="true">
      <svg class="xd-c" width="800" height="20" viewBox="0 0 800 20">
        <GlowDefs />
        <rect width="800" height="2" fill="var(--xd-red)" />
        <path d={`M-20 1${scallops.join('')}`} fill="none" stroke="var(--xd-wire)" stroke-width="1" />
        {scallops.map((_, n) => <Bulb key={n} i={n} x={n * 40} y={5} />)}
      </svg>
    </div>
  );
}

const BORDER_R = 63.5;
const FLAT_Y = 92.5;
/** 原凸起邊線向外平移 d 的同心路徑（平段上移 d、弧半徑加 d）。 */
function bumpPath(d: number): string {
  const r = BORDER_R + d;
  const y = FLAT_Y - d;
  const dx = Math.sqrt(r * r - (BUMP_CY - y) * (BUMP_CY - y));
  return `M0 ${y}H${(400 - dx).toFixed(2)}A${r} ${r} 0 0 1 ${(400 + dx).toFixed(2)} ${y}H800`;
}

/** 緞帶底下的小冰柱（只在平段，避開 QR 凸起）：固定亂數，長 1.6～4.4px，最低到 y≈95.7，不超出畫布、不壓到分頁列文字。 */
function iciclePath(): string {
  let seed = 7;
  const rnd = (): number => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  let d = '';
  for (let x = 3; x < 797; ) {
    if (Math.abs(x - 400) < 76) {
      x = 476;
      continue;
    }
    const hw = 0.8 + rnd() * 0.6;
    const len = 1.6 + rnd() * 2.8;
    d += `M${(x - hw).toFixed(1)} 91.3L${(x + hw).toFixed(1)} 91.3L${(x + (rnd() - 0.5) * 0.6).toFixed(1)} ${(91.3 + len).toFixed(1)}Z`;
    x += 5 + rnd() * 7;
  }
  return d;
}

/** 凸起弧頂上的薄雪（弧外側，不壓 QR 鈕）。 */
function arcSnowPath(r: number): string {
  const p = (deg: number): string => {
    const a = (deg * Math.PI) / 180;
    return `${(400 + r * Math.cos(a)).toFixed(2)} ${(BUMP_CY + r * Math.sin(a)).toFixed(2)}`;
  };
  return `M${p(-148)}A${r} ${r} 0 0 1 ${p(-32)}`;
}

/** 雪人：底座中心在原點，往上約 30px。手繪感：兩顆雪球不正圓、右下帶陰影，毛線帽、紅圍巾、樹枝手。雪球不描邊，用漸層填色與陰影表現輪廓。 */
function Snowman(): JSX.Element {
  return (
    <g class="xd-sm" transform={`translate(${SNOWMAN_X} ${SNOWMAN_Y})`}>
      <ellipse cy=".4" rx="10.5" ry="1.9" fill="var(--xd-sm-shadow)" />
      <path d="M-5.6 -13.4L-12.4 -17.6M-10.2 -16.3L-11.3 -19.8M-10.6 -16.4L-13.9 -16.2M5.6 -13.8L11.6 -19.6M9.7 -17.7L13.2 -17.6" fill="none" stroke="#7c4a1e" stroke-width="1.1" stroke-linecap="round" />
      <path d="M-8.4 -6.8C-8.6 -12.3 -4.6 -15.5 .2 -15.4C5 -15.3 8.7 -12.2 8.5 -6.9C8.3 -2.2 4.6 .3 0 .3C-4.7 .3 -8.2 -2.3 -8.4 -6.8Z" fill="url(#xd-sb)" />
      <path d="M8.5 -6.9C8.3 -2.2 4.6 .3 0 .3C-2.6 .3 -4.9 -.5 -6.4 -1.9C-3.4 -.9 2.4 -1 5.4 -4C7 -5.6 7.7 -7.9 7.6 -10.4C8.2 -9.3 8.5 -8.2 8.5 -6.9Z" fill="var(--xd-snow-sh)" />
      <path d="M-4.9 -20C-5 -23.4 -2.4 -25.6 .7 -25.6C3.8 -25.5 6.1 -23.3 6 -20.1C5.9 -17 3.6 -14.6 .6 -14.6C-2.5 -14.6 -4.8 -16.9 -4.9 -20Z" fill="url(#xd-sb)" />
      <path d="M6 -20.1C5.9 -17 3.6 -14.6 .6 -14.6C-.9 -14.6 -2.3 -15.2 -3.3 -16.1C-.4 -15.6 3.4 -16.6 4.9 -19.6C5.3 -20.6 5.5 -21.6 5.4 -22.7C5.8 -21.9 6 -21 6 -20.1Z" fill="var(--xd-snow-sh)" />
      <path d="M-5.6 -15.6C-2.4 -14 3.4 -14 6.4 -15.8L6.6 -13.6C3.2 -11.9 -2.6 -12 -5.7 -13.5Z" fill="var(--xd-red)" />
      <path d="M-3.4 -13.4L-5.8 -7.6L-2.9 -7.4L-1.2 -12.8Z" fill="var(--xd-red2)" />
      <path d="M-5.8 -7.6L-6.1 -6.3M-4.8 -7.5L-5 -6.2M-3.8 -7.4L-3.9 -6.1" stroke="var(--xd-red2)" stroke-width=".6" stroke-linecap="round" />
      <path d="M-5.5 -22.4C-5.6 -26.8 -2.6 -29.6 1 -29.3C4.4 -29 6.8 -26.3 6.6 -22.3Z" fill="var(--xd-green)" />
      <path d="M-1.6 -28.8L-2.2 -23M1.6 -29.2L1.6 -22.6M4.4 -27.8L5 -22.5" stroke="var(--xd-green2)" stroke-width=".55" />
      <rect x="-6" y="-23.3" width="13.1" height="2.6" rx="1.3" fill="url(#xd-sb)" />
      <circle cx="1.4" cy="-30.2" r="1.7" fill="url(#xd-sb)" />
      <circle cx="-1.3" cy="-19.4" r=".75" fill="#26303b" />
      <circle cx="2.5" cy="-19.4" r=".75" fill="#26303b" />
      <path d="M.9 -18L5.4 -17.2L.9 -16.8Z" fill="#f08a24" />
      <circle cx="-2.7" cy="-17.2" r="1" fill="#ff8fa3" opacity=".55" />
      <circle cx="4.2" cy="-16.9" r="1" fill="#ff8fa3" opacity=".55" />
      <circle cx=".2" cy="-10.6" r=".8" fill="#26303b" />
      <circle cx=".4" cy="-6.8" r=".8" fill="#26303b" />
    </g>
  );
}

const ICICLES = iciclePath();
function Bow(): JSX.Element {
  const RIB = 3;
  return (
    <div class="xd xd-bump" aria-hidden="true">
      <svg class="xd-c" width="800" height="96" viewBox="0 0 800 96">
        <defs>
          <linearGradient id="xd-icicle" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style="stop-color:#fff;stop-opacity:.95" />
            <stop offset="1" style="stop-color:var(--xd-ice-c);stop-opacity:.45" />
          </linearGradient>
          {/* 雪球填色：左上亮、往右下漸到陰影色，取代原本的輪廓線（站長 12-10：雪不要邊框） */}
          <radialGradient id="xd-sb" cx=".4" cy=".34" r=".72">
            <stop offset=".55" style="stop-color:var(--xd-snow)" />
            <stop offset="1" style="stop-color:var(--xd-snow-sh)" />
          </radialGradient>
        </defs>
        <path d={bumpPath(RIB)} fill="none" stroke="var(--xd-red)" stroke-width="4" />
        {/* 結冰：隨積雪進度（--xd-ice，0～1，由 xmas-snow 設在容器上）轉冰藍、長霜紋與高光 */}
        <path class="xd-ice-a" d={bumpPath(RIB)} fill="none" stroke="var(--xd-ice-c)" stroke-width="4.2" />
        <path class="xd-ice-b" d={bumpPath(RIB - 0.5)} fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-dasharray=".6 3.4 2.2 4.6 1 6" />
        <path d={bumpPath(RIB + 1)} fill="none" stroke="#fff" stroke-width=".9" opacity=".3" />
        <path class="xd-ice-c" d={bumpPath(RIB + 1.5)} fill="none" stroke="#fff" stroke-width=".8" />
        <path d={bumpPath(0)} fill="none" stroke="var(--xd-green)" stroke-width="1.4" />
        <path class="xd-icl" d={ICICLES} fill="url(#xd-icicle)" />
        <path class="xd-cap" d={arcSnowPath(69.9)} fill="none" stroke="var(--xd-snow)" stroke-width="2.3" stroke-linecap="round" stroke-dasharray="16 2.5 9 2 22 3" />
        <Snowman />
        <g transform={`translate(400 ${BUMP_CY - BORDER_R - RIB})`}>
          <path d="M-2 1L-16 13L-12 14L-15 18L-1 4Z" fill="var(--xd-red2)" />
          <path d="M2 1L16 13L12 14L15 18L1 4Z" fill="var(--xd-red2)" />
          <path d="M0 0C-6 -9 -20 -12 -20 -4C-20 3 -8 3 0 0Z" fill="var(--xd-red)" />
          <path d="M0 0C6 -9 20 -12 20 -4C20 3 8 3 0 0Z" fill="var(--xd-red)" />
          <path d="M-3 -1.5C-8 -6 -15 -7 -16 -4M3 -1.5C8 -6 15 -7 16 -4" fill="none" stroke="#fff" stroke-width="1" opacity=".35" />
          <rect x="-3.4" y="-3.6" width="6.8" height="6.4" rx="2" fill="var(--xd-red2)" />
          <path class="xd-cap" d="M-18.6 -7.4C-15 -10.6 -9 -9.6 -5 -6.2C-9.6 -7.6 -14.6 -7.9 -18.6 -7.4ZM18.6 -7.4C15 -10.6 9 -9.6 5 -6.2C9.6 -7.6 14.6 -7.9 18.6 -7.4Z" fill="var(--xd-snow)" />
        </g>
      </svg>
    </div>
  );
}

/** 樹枝上的雪帽：沿該層兩側斜邊到 72% 處，下緣波浪。上一層會蓋掉頂端，只露出肩上那段。 */
function capPath(ay: number, hw: number, by: number): string {
  const yt = ay + (by - ay) * 0.72;
  const r = hw * 0.72;
  const f = (v: number): string => v.toFixed(2);
  return `M0 ${f(ay - 0.7)}L${f(r + 0.4)} ${f(yt)}Q${f(r * 0.62)} ${f(yt + 1.9)} ${f(r * 0.3)} ${f(yt + 0.7)}Q0 ${f(yt + 2.3)} ${f(-r * 0.3)} ${f(yt + 0.9)}Q${f(-r * 0.66)} ${f(yt + 1.8)} ${f(-r - 0.4)} ${f(yt)}Z`;
}
const TIER_FILL = ['var(--xd-green2)', 'var(--xd-green)', 'var(--xd-green2)'];

function Tree({ x, s = 1 }: { x: number; s?: number }): JSX.Element {
  return (
    <g transform={`translate(${x} 0) scale(${s})`}>
      <rect x="-3" y="40" width="6" height="6" fill="#7c4a1e" />
      {TIERS.map(([ay, hw, by], i) => (
        <g key={i}>
          <polygon points={`0,${ay} ${hw},${by} ${-hw},${by}`} fill={TIER_FILL[i]} />
          <path class="xd-cap" d={capPath(ay, hw, by)} fill="var(--xd-snow)" />
        </g>
      ))}
      <polygon points="0,-3 1.6,1.2 6,1.4 2.5,4 3.8,8.3 0,5.8 -3.8,8.3 -2.5,4 -6,1.4 -1.6,1.2" fill="var(--xd-gold)" />
      <circle class="xd-tw" cx="-5" cy="16" r="1.8" fill="var(--xd-red)" />
      <circle class="xd-tw xd-d1" cx="6" cy="25" r="1.8" fill="var(--xd-gold)" />
      <circle class="xd-tw xd-d2" cx="-8" cy="33" r="1.8" fill="var(--xd-blue)" />
      <circle class="xd-tw" cx="9" cy="36" r="1.8" fill="var(--xd-red)" />
      <circle class="xd-tw xd-d1" cx="1" cy="31" r="1.6" fill="#fff" />
    </g>
  );
}

function Gift({ x, y, w, h, box, rib }: { x: number; y: number; w: number; h: number; box: string; rib: string }): JSX.Element {
  const cx = x + w / 2;
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx="1.5" fill={box} />
      <rect x={x} y={y} width={w} height={h * 0.28} rx="1.5" fill="#000" opacity=".12" />
      <rect x={cx - 2} y={y} width="4" height={h} fill={rib} />
      <rect x={x} y={y + h * 0.3} width={w} height="3.2" fill={rib} />
      <ellipse cx={cx - 4} cy={y - 2.6} rx="4.2" ry="2.8" fill="none" stroke={rib} stroke-width="2" />
      <ellipse cx={cx + 4} cy={y - 2.6} rx="4.2" ry="2.8" fill="none" stroke={rib} stroke-width="2" />
    </g>
  );
}

function Corner({ spec, cls }: { spec: CornerSpec; cls: string }): JSX.Element {
  return (
    <svg class={cls} width="98" height="50" viewBox="0 -4 98 50">
      <Tree x={spec.tree.x} s={spec.tree.s} />
      {spec.gifts.map((g, i) => <Gift key={i} {...g} />)}
    </svg>
  );
}

function Corners(): JSX.Element {
  return (
    <div class="xd xd-corner" aria-hidden="true">
      <Corner spec={LEFT_CORNER} cls="xd-l" />
      <Corner spec={RIGHT_CORNER} cls="xd-r" />
    </div>
  );
}

/** 降雪畫布（單一 canvas、不吃點擊）。積雪進度與雪人淡入由 xmas-snow 設在下層兩個容器上。 */
function Snow(): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return undefined;
    return startSnow(c, () => Array.from(document.querySelectorAll<HTMLElement>('.xd-bump, .xd-corner')));
  }, []);
  return <canvas ref={ref} class="xd xd-snow" aria-hidden="true" />;
}

/** snow=false（後台「下雪效果」關）：不掛降雪畫布，積雪／結冰／雪人跟著不出現（--xd-ice 維持 0），回到 12-09 的邊條。 */
function Deco({ snow }: { snow: boolean }): JSX.Element {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('xd-on');
    return () => root.classList.remove('xd-on');
  }, []);
  return (
    <>
      <TopLights />
      <Corners />
      <Bow />
      {snow ? <Snow /> : null}
    </>
  );
}

export function XmasDeco(): JSX.Element {
  return <Deco snow />;
}

export function XmasDecoNoSnow(): JSX.Element {
  return <Deco snow={false} />;
}
