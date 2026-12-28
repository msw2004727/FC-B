// 煙火效果（站長 2026-12-28）：節慶共用效果，聖誕、跨年都能開，也能和下雪同時開。只由 seasonal-gate 在開關打開時動態載入。
import './fireworks-layer.css';
import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { startFireworks } from './fireworks';

export function Fireworks(): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null);
  const lit = useRef<HTMLCanvasElement>(null);
  useEffect(() => (ref.current && lit.current ? startFireworks(ref.current, lit.current) : undefined), []);
  // 直接放在殼層、不包容器：mix-blend-mode 要跟頁面內容混色，包在有 z-index 的容器裡會失效。
  return (
    <>
      <canvas ref={ref} class="ny-fw" aria-hidden="true" />
      <canvas ref={lit} class="ny-fw ny-fw-lit" aria-hidden="true" />
    </>
  );
}
