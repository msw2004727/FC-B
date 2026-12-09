// 聖誕上下邊條裝飾（站長 12-09 混搭定案，預覽見 PM 筆記 xmas-bars）。全部內嵌 SVG、無外部圖片。
// 只由 seasonal-gate 在開關打開時動態載入；本檔不得被入口或其他靜態路徑 import。
// 座標：上層 y=0 是標題列下緣；下層 y=92 是分頁列上緣，QR 凸起圓心 (400,95)、原邊線半徑 63.5。
import './xmas-deco.css';
import type { JSX } from 'preact';
import { useEffect } from 'preact/hooks';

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

const BUMP_CY = 95;
const BORDER_R = 63.5;
const FLAT_Y = 92.5;
/** 原凸起邊線向外平移 d 的同心路徑（平段上移 d、弧半徑加 d）。 */
function bumpPath(d: number): string {
  const r = BORDER_R + d;
  const y = FLAT_Y - d;
  const dx = Math.sqrt(r * r - (BUMP_CY - y) * (BUMP_CY - y));
  return `M0 ${y}H${(400 - dx).toFixed(2)}A${r} ${r} 0 0 1 ${(400 + dx).toFixed(2)} ${y}H800`;
}

function Bow(): JSX.Element {
  const RIB = 3;
  return (
    <div class="xd xd-bump" aria-hidden="true">
      <svg class="xd-c" width="800" height="96" viewBox="0 0 800 96">
        <path d={bumpPath(RIB)} fill="none" stroke="var(--xd-red)" stroke-width="4" />
        <path d={bumpPath(RIB + 1)} fill="none" stroke="#fff" stroke-width=".9" opacity=".3" />
        <path d={bumpPath(0)} fill="none" stroke="var(--xd-green)" stroke-width="1.4" />
        <g transform={`translate(400 ${BUMP_CY - BORDER_R - RIB})`}>
          <path d="M-2 1L-16 13L-12 14L-15 18L-1 4Z" fill="var(--xd-red2)" />
          <path d="M2 1L16 13L12 14L15 18L1 4Z" fill="var(--xd-red2)" />
          <path d="M0 0C-6 -9 -20 -12 -20 -4C-20 3 -8 3 0 0Z" fill="var(--xd-red)" />
          <path d="M0 0C6 -9 20 -12 20 -4C20 3 8 3 0 0Z" fill="var(--xd-red)" />
          <path d="M-3 -1.5C-8 -6 -15 -7 -16 -4M3 -1.5C8 -6 15 -7 16 -4" fill="none" stroke="#fff" stroke-width="1" opacity=".35" />
          <rect x="-3.4" y="-3.6" width="6.8" height="6.4" rx="2" fill="var(--xd-red2)" />
        </g>
      </svg>
    </div>
  );
}

function Tree({ x, s = 1 }: { x: number; s?: number }): JSX.Element {
  return (
    <g transform={`translate(${x} 0) scale(${s})`}>
      <rect x="-3" y="40" width="6" height="6" fill="#7c4a1e" />
      <polygon points="0,20 18,40 -18,40" fill="var(--xd-green2)" />
      <polygon points="0,11 15,29 -15,29" fill="var(--xd-green)" />
      <polygon points="0,3 11,19 -11,19" fill="var(--xd-green2)" />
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

function Corners(): JSX.Element {
  return (
    <div class="xd xd-corner" aria-hidden="true">
      <svg class="xd-l" width="98" height="50" viewBox="0 -4 98 50">
        <Tree x={20} />
        <Gift x={40} y={25} w={30} h={21} box="var(--xd-red)" rib="var(--xd-gold)" />
        <Gift x={47} y={13} w={17} h={12} box="var(--xd-gold)" rib="var(--xd-red)" />
        <Gift x={71} y={33} w={22} h={13} box="var(--xd-green)" rib="var(--xd-red)" />
      </svg>
      <svg class="xd-r" width="98" height="50" viewBox="0 -4 98 50">
        <Gift x={4} y={31} w={22} h={15} box="var(--xd-gold)" rib="var(--xd-green)" />
        <Gift x={26} y={23} w={30} h={23} box="var(--xd-blue)" rib="var(--xd-gold)" />
        <Gift x={33} y={11} w={16} h={12} box="var(--xd-red)" rib="#fff" />
        <Tree x={78} s={0.92} />
      </svg>
    </div>
  );
}

export function XmasDeco(): JSX.Element {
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
    </>
  );
}
