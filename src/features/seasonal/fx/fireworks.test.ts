// 煙火引擎：每 15 秒一枚、樣式與高度都跟上一枚不同；背景與減少動態效果不發射；放完收掉畫布、不留動畫迴圈；收尾清計時器。
// jsdom 沒有 canvas 與版面：2D context 換成空殼、尺寸固定 390×844，時間由 fake timers 推進。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildSparks, FIRST_MS, fireworksDev, INTERVAL_MS, nextShot, startFireworks, STYLES, TIERS } from './fireworks';

const noop = (): void => undefined;
let reduce = false;
let canvas: HTMLCanvasElement;
let lit: HTMLCanvasElement;
let stop: () => void;
const on = (): boolean => canvas.style.display === 'block';
const topOf = (): number => Number(/translate\([-\d.]+px,\s*([-\d.]+)px\)/.exec(canvas.style.transform)![1]);

function setVisibility(state: 'hidden' | 'visible'): void {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date'] });
  reduce = false;
  fireworksDev.auto = true;
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.documentElement.className = '';
  document.body.innerHTML = '<div id="top-bar"></div><nav id="bottom-tabs"></nav><canvas></canvas><canvas></canvas>';
  [canvas, lit] = Array.from(document.querySelectorAll('canvas')) as [HTMLCanvasElement, HTMLCanvasElement];
  const ctx = new Proxy({} as Record<string, unknown>, { get: (t, k) => (k in t ? t[k as string] : noop), set: (t, k, v) => ((t[k as string] = v), true) });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx as never);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect(this: Element) {
    const [top, height] = this.id === 'top-bar' ? [0, 56] : [780, 64];
    return { left: 0, right: 390, width: 390, top, height, bottom: top + height, x: 0, y: top, toJSON: noop } as DOMRect;
  });
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: reduce && q.includes('reduce'), media: q }));
});
afterEach(() => {
  stop?.();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('nextShot／buildSparks', () => {
  it('至少 5 種樣式、3 種高度；連放 500 枚，每枚樣式與高度都跟上一枚不同，且全部都會出現', () => {
    expect(STYLES.length).toBeGreaterThanOrEqual(5);
    let prev = nextShot(null);
    const styles = new Set([prev.style]);
    const tiers = new Set([prev.tier]);
    for (let i = 0; i < 500; i += 1) {
      const next = nextShot(prev);
      expect(next.style).not.toBe(prev.style);
      expect(next.tier).not.toBe(prev.tier);
      styles.add(next.style);
      tiers.add(next.tier);
      prev = next;
    }
    expect([styles.size, tiers.size]).toEqual([STYLES.length, TIERS.length]);
  });
  it.each(STYLES)('%s：有火花，下一枚之前一定放完', (style) => {
    const sparks = buildSparks(style, 100, [[1, 2, 3], [4, 5, 6]]);
    expect(sparks.length).toBeGreaterThan(5);
    expect(Math.max(...sparks.map((s) => s.t0 + s.life))).toBeLessThan(INTERVAL_MS / 1000 - 2);
  });
});

describe('startFireworks', () => {
  it('先等 3 秒放第一枚，放完收掉畫布與動畫；之後每 15 秒一枚', () => {
    stop = startFireworks(canvas, lit);
    vi.advanceTimersByTime(FIRST_MS - 50);
    expect(on()).toBe(false);
    vi.advanceTimersByTime(100);
    expect(on()).toBe(true);
    vi.advanceTimersByTime(8_000);
    expect(on()).toBe(false);
    expect(canvas.width).toBe(0);
    expect(vi.getTimerCount()).toBe(1); // 只剩下一枚的計時器，沒有動畫迴圈
    vi.advanceTimersByTime(INTERVAL_MS - 8_000 - 150);
    expect(on()).toBe(false);
    vi.advanceTimersByTime(150);
    expect(on()).toBe(true);
  });
  it('低、中、高：開花位置由低到高', () => {
    stop = startFireworks(canvas, lit);
    const tops = TIERS.map((tier) => {
      fireworksDev.fire!({ style: 'ring', tier });
      return topOf();
    });
    expect(tops[0]!).toBeGreaterThan(tops[1]!);
    expect(tops[1]!).toBeGreaterThan(tops[2]!);
  });
  it('頁面在背景：放到一半立刻收掉、不再發射；回來才重新開始', () => {
    stop = startFireworks(canvas, lit);
    vi.advanceTimersByTime(FIRST_MS + 500);
    expect(on()).toBe(true);
    setVisibility('hidden');
    expect(on()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    setVisibility('visible');
    vi.advanceTimersByTime(FIRST_MS + 50);
    expect(on()).toBe(true);
  });
  it('減少動態效果：完全不發射、不排計時器', () => {
    reduce = true;
    stop = startFireworks(canvas, lit);
    expect(vi.getTimerCount()).toBe(0);
    fireworksDev.fire!();
    expect(on()).toBe(false);
  });
  it('記分全螢幕不發射，離開後照常', () => {
    stop = startFireworks(canvas, lit);
    document.documentElement.classList.add('cp-score-full');
    vi.advanceTimersByTime(FIRST_MS + 50);
    expect(on()).toBe(false);
    document.documentElement.classList.remove('cp-score-full');
    vi.advanceTimersByTime(INTERVAL_MS);
    expect(on()).toBe(true);
  });
  it('網址列伸縮（只變高度）讓這枚放完；寬度變了才收掉', () => {
    stop = startFireworks(canvas, lit);
    vi.advanceTimersByTime(FIRST_MS + 500);
    const { innerWidth, innerHeight } = window;
    Object.defineProperty(window, 'innerHeight', { value: innerHeight - 60, configurable: true });
    window.dispatchEvent(new Event('resize'));
    expect(on()).toBe(true);
    Object.defineProperty(window, 'innerWidth', { value: innerWidth + 200, configurable: true });
    window.dispatchEvent(new Event('resize'));
    expect(on()).toBe(false);
    Object.defineProperty(window, 'innerWidth', { value: innerWidth, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: innerHeight, configurable: true });
  });
  it('收尾：畫布收掉、計時器與監聽都清乾淨', () => {
    stop = startFireworks(canvas, lit);
    vi.advanceTimersByTime(FIRST_MS + 500);
    stop();
    expect(on()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    setVisibility('visible');
    expect(vi.getTimerCount()).toBe(0);
  });
});
