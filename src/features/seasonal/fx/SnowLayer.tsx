// 下雪效果：落雪、積雪、雪人（站長 2026-12-10 定案；12-28 起改為獨立效果，任何主題或沒開主題都能用）。
// 只由 seasonal-gate 在開關打開時動態載入。主題想跟著變白，就讀容器上的 --xd-ice（0～1）。
import './seasonal-base.css';
import './snow-layer.css';
import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { SNOWMAN_X, SNOWMAN_Y } from '../xmas/xmas-geo';
import { startSnow } from '../xmas/xmas-snow';

/** 會收到積雪進度的容器：雪人自己，加上各主題的裝飾。 */
const HOSTS = '.xd-smh, .xd-bump, .xd-corner, .ny-city';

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

export function SnowLayer(): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => (ref.current ? startSnow(ref.current, () => Array.from(document.querySelectorAll<HTMLElement>(HOSTS))) : undefined), []);
  return (
    <>
      <canvas ref={ref} class="xd xd-snow" aria-hidden="true" />
      <div class="xd xd-smh" aria-hidden="true">
        <svg class="xd-c" width="800" height="96" viewBox="0 0 800 96">
          <defs>
            {/* 雪球填色：左上亮、往右下漸到陰影色，取代輪廓線（站長 12-10：雪不要邊框） */}
            <radialGradient id="xd-sb" cx=".4" cy=".34" r=".72">
              <stop offset=".55" style="stop-color:var(--xd-snow)" />
              <stop offset="1" style="stop-color:var(--xd-snow-sh)" />
            </radialGradient>
          </defs>
          <Snowman />
        </svg>
      </div>
    </>
  );
}
