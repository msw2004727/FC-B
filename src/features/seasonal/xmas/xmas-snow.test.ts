// 降雪引擎（站長 12-10）：離開畫面才清、短暫切出保留、reduced-motion 直接畫靜態滿版且不跑 rAF。
// jsdom 沒有 canvas 與版面：2D context 換成空殼、尺寸固定 390×844，rAF／時間／matchMedia 由測試手動推進。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FILL_MS, LEAVE_MS, snowClock, startSnow } from './xmas-snow';

const noop = (): void => undefined;
function fakeCtx(): CanvasRenderingContext2D {
  const grad = { addColorStop: noop };
  return new Proxy({} as Record<string, unknown>, {
    get: (t, k) => (k in t ? t[k as string] : k === 'createLinearGradient' || k === 'createRadialGradient' ? () => grad : noop),
    set: (t, k, v) => { t[k as string] = v; return true; },
  }) as unknown as CanvasRenderingContext2D;
}

let frames: FrameRequestCallback[] = [];
let rafCalls = 0;
let now = 0;
let wall = 1_000_000;
let reduce = false;
let host: HTMLElement;
let canvas: HTMLCanvasElement;
let stop: () => void;

function frame(ms = 40): void {
  now += ms;
  const q = frames;
  frames = [];
  for (const cb of q) cb(now);
}
const ice = (): number => Number(host.style.getPropertyValue('--xd-ice') || 0);
function setVisibility(state: 'hidden' | 'visible'): void {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  frames = [];
  rafCalls = 0;
  now = 0;
  reduce = false;
  snowClock.k = 1;
  snowClock.jump = 0;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => fakeCtx() as never);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844, x: 0, y: 0, toJSON: noop } as DOMRect);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(390);
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(Date, 'now').mockImplementation(() => wall);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { rafCalls++; frames.push(cb); return rafCalls; });
  vi.stubGlobal('cancelAnimationFrame', () => { frames = []; });
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: reduce && q.includes('reduce'), media: q }));
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.body.innerHTML = '<nav id="bottom-tabs"></nav><div class="xd-bump"><svg class="xd-c"></svg></div><canvas></canvas>';
  host = document.querySelector('.xd-bump') as HTMLElement;
  canvas = document.querySelector('canvas') as HTMLCanvasElement;
});
afterEach(() => {
  stop?.();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('startSnow', () => {
  it('前景時間累積成積雪進度，積滿後雪人出場', () => {
    stop = startSnow(canvas, () => [host]);
    frame();
    snowClock.jump = FILL_MS / 2;
    frame();
    expect(ice()).toBeCloseTo(0.5, 1);
    expect(host.classList.contains('xd-sm-on')).toBe(false);
    snowClock.jump = FILL_MS;
    frame();
    expect(ice()).toBe(1);
    expect(host.classList.contains('xd-sm-on')).toBe(true);
  });

  it('pagehide（關閉、重新整理、跳走）後清空積雪與雪人', () => {
    stop = startSnow(canvas, () => [host]);
    frame();
    snowClock.jump = FILL_MS;
    frame();
    expect(host.classList.contains('xd-sm-on')).toBe(true);
    window.dispatchEvent(new Event('pagehide'));
    expect(ice()).toBe(0);
    expect(host.classList.contains('xd-sm-on')).toBe(false);
  });

  it(`背景 ${LEAVE_MS / 1000} 秒內回來保留；超過才清；隱藏期間不排 rAF`, () => {
    stop = startSnow(canvas, () => [host]);
    frame();
    snowClock.jump = FILL_MS * 0.6;
    frame();
    const kept = ice();
    expect(kept).toBeGreaterThan(0.5);

    setVisibility('hidden');
    const before = rafCalls;
    frame();
    expect(rafCalls).toBe(before);
    wall += LEAVE_MS - 1000;
    setVisibility('visible');
    frame();
    expect(ice()).toBeGreaterThanOrEqual(kept);

    setVisibility('hidden');
    wall += LEAVE_MS + 1000;
    setVisibility('visible');
    frame();
    expect(ice()).toBeLessThan(0.05);
  });

  it('reduced-motion：直接畫積滿＋結冰＋雪人的靜態畫面，不啟動 rAF', () => {
    reduce = true;
    stop = startSnow(canvas, () => [host]);
    expect(ice()).toBe(1);
    expect(host.classList.contains('xd-sm-on')).toBe(true);
    expect(rafCalls).toBe(0);
    setVisibility('hidden');
    setVisibility('visible');
    expect(rafCalls).toBe(0);
  });

  it.each([false, true])('下雪中換主題（不重掛）：重新量地面，新主題的容器馬上收到積雪與雪人（減少動態＝%s）', async (still) => {
    reduce = still;
    stop = startSnow(canvas, () => Array.from(document.querySelectorAll<HTMLElement>('.xd-bump, .ny-city')));
    if (!still) {
      frame();
      snowClock.jump = FILL_MS;
      frame();
    }
    const city = document.createElement('div');
    city.className = 'ny-city';
    document.body.append(city);
    const nav = document.getElementById('bottom-tabs')!;
    const measured = vi.spyOn(nav, 'getBoundingClientRect');
    document.documentElement.classList.add('ny-on');
    await Promise.resolve();
    if (!still) frame();
    expect(measured).toHaveBeenCalled();
    expect(city.style.getPropertyValue('--xd-ice')).toBe('1');
    expect(city.classList.contains('xd-sm-on')).toBe(true);
    measured.mockClear();
    document.documentElement.classList.add('other');
    await Promise.resolve();
    if (!still) frame();
    expect(measured).not.toHaveBeenCalled();
    document.documentElement.className = '';
  });

  it('收尾時拿掉結冰進度與雪人 class', () => {
    stop = startSnow(canvas, () => [host]);
    frame();
    snowClock.jump = FILL_MS;
    frame();
    stop();
    expect(host.style.getPropertyValue('--xd-ice')).toBe('');
    expect(host.classList.contains('xd-sm-on')).toBe(false);
  });
});
