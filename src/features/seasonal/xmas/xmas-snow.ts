// 聖誕降雪＋積雪＋結冰＋雪人（站長 12-10）。單一 canvas、不吃點擊、不讀資料、不呼叫後端。
// 由 fx/SnowLayer 掛在 App 殼層（與主題無關）：站內換頁、切底部頁籤不卸載，積雪保留；離開畫面（pagehide，或背景超過 LEAVE_MS）才清掉。
// 效能：最多 30fps；分頁隱藏停 rAF；每格只擦掉／補回雪花自己那一小塊（髒矩形），積雪層只在變厚時重畫，到上限後不再重畫。
import { BAR_TOP, buildGround, depthAt, surfaceAt, type CornerBox, LEFT_CORNER, RIGHT_CORNER, type Ground } from './xmas-geo';

/** 從開始到積滿的時間（只算畫面在前景的時間）。 */
export const FILL_MS = 150_000;
/** 背景超過這麼久才算「離開」：掃 QR、LINE 分享選人、付款跳轉這類短暫切出去回來，雪還在。 */
export const LEAVE_MS = 20_000;
const FRAME_MS = 1000 / 30 - 2;
/** 截圖台加速用：k＝時間倍率、jump＝下一格直接快轉的毫秒數。正式站不會改它。 */
export const snowClock = { k: 1, jump: 0 };

interface Flake { x: number; y: number; r: number; s: number; vy: number; ph: number; amp: number; a: number; life: number }

/** 整理畫面元素位置：canvas、分頁列、聖誕兩角 SVG（有才算）。 */
function measure(canvas: HTMLCanvasElement): { w: number; h: number; g: Ground } | null {
  const cr = canvas.getBoundingClientRect();
  const nav = document.getElementById('bottom-tabs');
  if (!cr.width || !nav) return null;
  const nr = nav.getBoundingClientRect();
  const cl = document.documentElement.classList;
  // 有主題時雪堆在緞帶／燈帶上緣；沒有主題就直接堆在分頁列上緣（低 2.5px）。clientTop＝分頁列上框線 1px，主題邊條是蓋在框線上的。
  const bare = cl.contains('xd-on') || cl.contains('ny-on') ? 0 : 2.5;
  const corners: CornerBox[] = [];
  const l = document.querySelector('.xd-corner .xd-l');
  const r = document.querySelector('.xd-corner .xd-r');
  if (l) { const b = l.getBoundingClientRect(); corners.push({ left: b.left - cr.left, top: b.top - cr.top, spec: LEFT_CORNER }); }
  if (r) { const b = r.getBoundingClientRect(); corners.push({ left: b.left - cr.left, top: b.top - cr.top, spec: RIGHT_CORNER }); }
  return { w: cr.width, h: cr.height, g: buildGround(cr.width, nr.left + nr.width / 2 - 400 - cr.left, nr.top + nav.clientTop - BAR_TOP + bare - cr.top, corners) };
}

function sprite(r: number, dpr: number, dark: boolean): HTMLCanvasElement {
  const c = document.createElement('canvas');
  const s = Math.ceil((r * 2 + 2) * dpr);
  c.width = c.height = s;
  const x = c.getContext('2d');
  if (!x) return c;
  const m = s / 2;
  const rr = r * dpr;
  // 站長 12-10：雪不要邊框。只留柔和填色從中心往外淡出（不畫外圈，取代原本的藍灰外緣）；
  // 淺色底上純白看不見，整片帶一點霜藍、邊緣自然淡掉。
  const gr = x.createRadialGradient(m, m, 0, m, m, rr + dpr);
  gr.addColorStop(0, dark ? '#fff' : '#f2f6fc');
  gr.addColorStop(0.5, dark ? 'rgba(244,249,255,.9)' : 'rgba(208,222,240,.95)');
  gr.addColorStop(1, dark ? 'rgba(230,240,255,0)' : 'rgba(190,208,232,0)');
  x.fillStyle = gr;
  x.fillRect(0, 0, s, s);
  return c;
}

/**
 * 開始下雪。host＝要設定結冰進度（--xd-ice）與雪人淡入 class 的裝飾容器。回傳收尾函式。
 * reduced-motion：不落雪、不跑動畫，直接畫「積滿＋結冰＋雪人」的靜態最終畫面。
 */
export function startSnow(canvas: HTMLCanvasElement, hosts: () => HTMLElement[]): () => void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => undefined;
  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pile = document.createElement('canvas');
  const pctx = pile.getContext('2d');
  let dpr = 1;
  let W = 0;
  let H = 0;
  let g: Ground | null = null;
  let top = new Float32Array(0);
  let bandTop = 0;
  let bandH = 0;
  let dark = false;
  let sprites: HTMLCanvasElement[] = [];
  const flakes: Flake[] = [];
  let prevRects: number[] = [];
  let elapsed = 0;
  let level = 0;
  let pileLevel = -1;
  let iceShown = -1;
  /** null＝容器剛換過，下次一定重新套用。 */
  let snowman: boolean | null = false;
  let needFull = true;
  let needMeasure = true;
  let raf = 0;
  let last = 0;
  let hiddenAt = 0;

  const setHosts = (): void => {
    const ice = Math.round(level * 50) / 50;
    if (ice !== iceShown) {
      iceShown = ice;
      for (const el of hosts()) el.style.setProperty('--xd-ice', String(ice));
    }
    const on = level >= 1;
    if (on !== snowman) {
      snowman = on;
      for (const el of hosts()) el.classList.toggle('xd-sm-on', on);
    }
  };

  const spawn = (f: Flake | null, anywhere: boolean): Flake => {
    const k = Math.random();
    const s = k < 0.45 ? 0 : k < 0.85 ? 1 : 2;
    const o = f ?? ({} as Flake);
    o.s = s;
    o.r = [1.3, 2, 2.8][s]!;
    o.x = Math.random() * W;
    o.y = anywhere ? Math.random() * H : -6 - Math.random() * 40;
    o.vy = (22 + s * 9 + Math.random() * 14) / 1000;
    o.ph = Math.random() * 6.28;
    o.amp = 4 + Math.random() * 10;
    o.a = 0.7 + Math.random() * 0.3;
    o.life = 0;
    return o;
  };

  const remeasure = (): void => {
    needMeasure = false;
    const m = measure(canvas);
    if (!m || !pctx) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = m.w;
    H = m.h;
    g = m.g;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    let lo = H;
    let hi = 0;
    for (let x = 0; x < g.bank.length; x++) {
      if (g.bank[x]! > 0) { lo = Math.min(lo, g.ry - g.bank[x]! - 3); hi = Math.max(hi, g.ry + 3); }
      if (g.cap[x]! > 0) { lo = Math.min(lo, g.base[x]! - g.cap[x]! - 3); hi = Math.max(hi, g.base[x]! + 3); }
    }
    bandTop = Math.max(0, Math.floor(lo));
    bandH = Math.max(1, Math.ceil(hi) - bandTop);
    pile.width = Math.round(W * dpr);
    pile.height = Math.round(bandH * dpr);
    top = new Float32Array(g.cap.length);
    // 站長 12-10：雪量減半（原 40～60 片），積雪速度照舊（由 FILL_MS 時間決定，與片數無關）。
    const n = still ? 0 : Math.max(20, Math.min(30, Math.round(W / 16)));
    while (flakes.length < n) flakes.push(spawn(null, true));
    flakes.length = n;
    pileLevel = -1;
    needFull = true;
    retheme();
  };

  const retheme = (): void => {
    dark = document.documentElement.getAttribute('data-theme') === 'dark';
    sprites = [1.3, 2, 2.8].map((r) => sprite(r, dpr, dark));
    pileLevel = -1;
    needFull = true;
  };

  /** 依目前 level 重畫積雪層到離屏 canvas（只在變厚或換主題、尺寸時呼叫）。 */
  const drawPile = (): void => {
    if (!g || !pctx) return;
    pileLevel = level;
    const gr = g;
    for (let x = 0; x < top.length; x++) top[x] = surfaceAt(gr, x, level);
    pctx.setTransform(1, 0, 0, 1, 0, 0);
    pctx.clearRect(0, 0, pile.width, pile.height);
    pctx.setTransform(dpr, 0, 0, dpr, 0, -bandTop * dpr);
    const grad = pctx.createLinearGradient(0, bandTop, 0, bandTop + bandH);
    grad.addColorStop(0, dark ? '#f6f9fd' : '#ffffff');
    grad.addColorStop(1, dark ? '#cfdcec' : '#dbe5f2');
    pctx.fillStyle = grad;
    // 站長 12-10：雪不要邊框。取代原本的雪面描邊，改用很淡的柔和陰影讓雪堆在淺色底上也分得出來。
    const shade = dark ? 'rgba(0,0,0,.35)' : 'rgba(84,110,148,.3)';
    const n = top.length;
    const sparkle = dark ? 'rgba(170,225,255,.95)' : 'rgba(110,182,232,.9)';
    /** 畫一層雪堆：capArr＝上限、baseOf＝該欄地面；同一平面（地面高度相同）連成一段。 */
    const layer = (capArr: Float32Array, baseOf: (x: number) => number): void => {
      const d = new Float32Array(n);
      for (let x = 0; x < n; x++) d[x] = capArr[x]! > 0 ? depthAt(capArr, gr, x, level) : 0;
      let x = 0;
      while (x < n) {
        if (d[x]! < 0.35) { x++; continue; }
        const x0 = x;
        while (x + 1 < n && d[x + 1]! >= 0.35 && Math.abs(baseOf(x + 1) - baseOf(x)) < 0.5) x++;
        const x1 = x;
        const by0 = baseOf(x0);
        pctx.beginPath();
        pctx.moveTo(x0, by0 + 1.5);
        pctx.lineTo(x0, by0 - d[x0]! / 2);
        for (let i = x0; i <= x1; i++) pctx.lineTo(i + 0.5, by0 - d[i]!);
        pctx.lineTo(x1 + 1, by0 - d[x1]! / 2);
        pctx.lineTo(x1 + 1, by0 + 1.5);
        pctx.closePath();
        pctx.shadowColor = shade;
        pctx.shadowBlur = 3 * dpr;
        pctx.fill();
        pctx.shadowColor = 'transparent';
        pctx.shadowBlur = 0;
        // 過半後雪面冒出幾點冰晶反光
        if (level > 0.5) {
          const fs = pctx.fillStyle;
          pctx.fillStyle = sparkle;
          for (let i = x0 + 3; i <= x1; i += 17) if (d[i]! > 4) pctx.fillRect(i, by0 - d[i]! + 1.5 + (i % 3), 1, 1);
          pctx.fillStyle = fs;
        }
        x++;
      }
    };
    layer(gr.bank, () => gr.ry);
    layer(gr.cap, (x) => gr.base[x]!);
    needFull = true;
  };

  /** 從離屏積雪層把某一塊（裝置像素）補回主畫布。 */
  const restore = (x: number, y: number, w: number, h: number): void => {
    const by0 = bandTop * dpr;
    const y0 = Math.max(y, by0);
    const y1 = Math.min(y + h, by0 + pile.height);
    if (y1 <= y0 || w <= 0) return;
    ctx.drawImage(pile, x, y0 - by0, w, y1 - y0, x, y0, w, y1 - y0);
  };

  const paint = (dt: number): void => {
    if (needFull) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      restore(0, 0, canvas.width, canvas.height);
      needFull = false;
      prevRects = [];
    } else {
      // 先全部擦掉上一格雪花（含積雪處補回），再畫這一格，彼此重疊也不會留殘影。
      for (let i = 0; i < prevRects.length; i += 4) {
        ctx.clearRect(prevRects[i]!, prevRects[i + 1]!, prevRects[i + 2]!, prevRects[i + 3]!);
        restore(prevRects[i]!, prevRects[i + 1]!, prevRects[i + 2]!, prevRects[i + 3]!);
      }
      prevRects = [];
    }
    if (!g) return;
    const t = performance.now() / 1000;
    for (const f of flakes) {
      const x = f.x + Math.sin(t * 0.9 + f.ph) * f.amp;
      if (f.life > 0) {
        // 落地後停在雪面上淡出（約 0.8 秒）
        f.life -= dt / 800;
        if (f.life <= 0) { spawn(f, false); continue; }
      } else {
        f.y += f.vy * dt;
        const surf = top[Math.min(top.length - 1, Math.max(0, Math.floor(x)))] ?? H;
        if (f.y + f.r * 0.6 >= surf) {
          f.y = surf - f.r * 0.6;
          f.life = 1;
          f.x = x;
          f.amp = 0;
        } else if (f.y > H + 10) {
          spawn(f, false);
          continue;
        }
      }
      const sp = sprites[f.s];
      if (!sp) continue;
      const px = Math.round((x - f.r - 1) * dpr);
      const py = Math.round((f.y - f.r - 1) * dpr);
      ctx.globalAlpha = f.life > 0 ? f.a * f.life : f.a;
      ctx.drawImage(sp, px, py);
      prevRects.push(px - 1, py - 1, sp.width + 2, sp.height + 2);
    }
    ctx.globalAlpha = 1;
  };

  const tick = (now: number): void => {
    raf = requestAnimationFrame(tick);
    if (now - last < FRAME_MS) return;
    const dt = Math.min(now - last, 100);
    last = now;
    // 畫布被藏起來（記分全螢幕把 .xd display:none）：停掉迴圈，等 ResizeObserver 看到畫布有寬度再接回。沒有 ResizeObserver 的瀏覽器照舊每格醒來檢查。
    if (!canvas.clientWidth) { needMeasure = true; if (ro) stop(); return; }
    if (needMeasure) remeasure();
    elapsed += dt * snowClock.k + snowClock.jump;
    snowClock.jump = 0;
    level = Math.min(1, elapsed / FILL_MS);
    // 積雪層每厚 0.4% 才重畫一次（150 秒約 250 次）；積滿後 pileLevel 停在 1，不再重畫。
    if (pileLevel < 0 || (pileLevel < 1 && (level - pileLevel >= 0.004 || level >= 1))) drawPile();
    setHosts();
    paint(dt);
  };

  const run = (): void => {
    if (raf) return;
    last = performance.now();
    raf = requestAnimationFrame(tick);
  };
  const stop = (): void => {
    cancelAnimationFrame(raf);
    raf = 0;
  };

  const reset = (): void => {
    elapsed = 0;
    level = still ? 1 : 0;
    pileLevel = -1;
    for (const f of flakes) spawn(f, true);
    needFull = true;
    setHosts();
  };

  const drawStill = (): void => {
    remeasure();
    level = 1;
    drawPile();
    setHosts();
    paint(0);
  };

  const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
    if (canvas.clientWidth && !raf && !still && document.visibilityState !== 'hidden') run();
  });

  const onVis = (): void => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      stop();
      return;
    }
    if (hiddenAt && Date.now() - hiddenAt > LEAVE_MS) reset();
    hiddenAt = 0;
    if (still) drawStill();
    else run();
  };
  // 關閉、重新整理、跳到別的網址：一律清掉；從 bfcache 回來也從頭開始。
  const onHide = (): void => reset();
  const onShow = (e: PageTransitionEvent): void => { if (e.persisted) { reset(); if (still) drawStill(); } };
  const onResize = (): void => {
    needMeasure = true;
    if (still) drawStill();
  };
  // 後台當場切換主題時下雪不重掛：主題 class 變了就重新量地面，並把積雪進度交給新主題的容器。
  const themeKey = (): string => ['xd-on', 'ny-on'].filter((c) => document.documentElement.classList.contains(c)).join();
  let themeShown = themeKey();
  const mo = new MutationObserver((list) => {
    const swapped = themeShown !== themeKey();
    if (swapped) {
      themeShown = themeKey();
      needMeasure = true;
      iceShown = -1;
      snowman = null;
    } else if (list.every((r) => r.attributeName === 'class')) return;
    retheme();
    if (still) drawStill();
  });
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
  ro?.observe(canvas);
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('pagehide', onHide);
  window.addEventListener('pageshow', onShow);
  window.addEventListener('resize', onResize);

  if (still) {
    drawStill();
  } else if (document.visibilityState !== 'hidden') {
    run();
  }
  return () => {
    stop();
    ro?.disconnect();
    mo.disconnect();
    document.removeEventListener('visibilitychange', onVis);
    window.removeEventListener('pagehide', onHide);
    window.removeEventListener('pageshow', onShow);
    window.removeEventListener('resize', onResize);
    for (const el of hosts()) {
      el.style.removeProperty('--xd-ice');
      el.classList.remove('xd-sm-on');
    }
  };
}
