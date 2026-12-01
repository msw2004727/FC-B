import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/preact';

// 站長 12-01：九宮格左右滑換頁（不循環、兩端橡皮筋回彈）；「換一批」按鈕照舊可繞回。

const mocks = vi.hoisted(() => ({
  ordered: null as null | ((rank: readonly string[]) => unknown[]),
}));

vi.mock('./callables', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./callables')>();
  return { ...actual, saveSportPrefs: vi.fn() };
});

vi.mock('./data', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./data')>();
  return {
    ...actual,
    loadSportRank: vi.fn(async () => [] as string[]),
    devicePushOn: () => false,
    orderedSports: (rank: readonly string[]) => (mocks.ordered ? mocks.ordered(rank) : actual.orderedSports(rank)),
  };
});

vi.mock('preact-iso', () => ({ useLocation: () => ({ route: vi.fn() }) }));
vi.mock('@/ui/Toast', () => ({ toast: { show: vi.fn() } }));

import { SportPrefsModal } from './SportPrefsModal';
import { favPool } from './data';
import { rubberBand } from './use-page-swipe';

const W = 360;
let clock = 1000;

function ptr(el: Element, type: string, x: number, y = 200, opts: { id?: number; kind?: string; dt?: number } = {}): Event {
  clock += opts.dt ?? 16;
  const ev = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(ev, {
    clientX: { value: x },
    clientY: { value: y },
    pointerId: { value: opts.id ?? 1 },
    pointerType: { value: opts.kind ?? 'touch' },
    button: { value: 0 },
    isPrimary: { value: true },
    timeStamp: { value: clock },
  });
  fireEvent(el, ev);
  return ev;
}

/** 從 x0 拖到 x1（分幾步、每步 dt 毫秒），回傳放開前最後一刻的 transform */
function drag(el: Element, x0: number, x1: number, opts: { y1?: number; steps?: number; dt?: number; up?: boolean } = {}): string {
  const steps = opts.steps ?? 6;
  ptr(el, 'pointerdown', x0, 200);
  for (let i = 1; i <= steps; i += 1) {
    const y = 200 + ((opts.y1 ?? 200) - 200) * (i / steps);
    ptr(el, 'pointermove', x0 + ((x1 - x0) * i) / steps, y, { dt: opts.dt ?? 40 });
  }
  const tf = grid().style.transform;
  if (opts.up !== false) ptr(el, 'pointerup', x1, opts.y1 ?? 200, { dt: opts.dt ?? 40 });
  return tf;
}

const pager = (): HTMLElement => document.querySelector('.spf-pager') as HTMLElement;
const grid = (): HTMLElement => document.querySelector('.spf-grid') as HTMLElement;
const page = (): number => Array.from(document.querySelectorAll('.spf-dots span')).findIndex((s) => s.classList.contains('on'));
const pageCount = (): number => document.querySelectorAll('.spf-dots span').length;
const tileNames = (): string => screen.getAllByRole('checkbox').map((b) => b.textContent).join('|');
const tx = (tf: string): number => Number(/translate3d\((-?[\d.e-]+)px/.exec(tf)?.[1] ?? 'NaN');

function setReduced(on: boolean): void {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: on && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} }));
}

function open() {
  return render(<SportPrefsModal uid="u" owned={[]} onClose={vi.fn()} onSaved={vi.fn()} />);
}

const owDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');

describe('運動喜好九宮格左右滑換頁', () => {
  beforeAll(() => {
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => W });
  });
  afterAll(() => {
    if (owDesc) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', owDesc);
  });
  beforeEach(() => {
    mocks.ordered = null;
    setReduced(true);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('前提：預設清單超過一頁', () => {
    open();
    expect(favPool().length).toBeGreaterThan(18);
    expect(pageCount()).toBeGreaterThanOrEqual(3);
  });

  it('往左滑到下一頁、往右滑回上一頁，頁點跟著動', () => {
    open();
    const first = tileNames();
    drag(pager(), 300, 120);
    expect(page()).toBe(1);
    expect(tileNames()).not.toBe(first);
    drag(pager(), 100, 280);
    expect(page()).toBe(0);
    expect(tileNames()).toBe(first);
  });

  it('滑動中跟手（中間頁位移等於手指位移）', () => {
    open();
    drag(pager(), 300, 120);
    const tf = drag(pager(), 300, 240, { up: false });
    expect(tx(tf)).toBe(-60);
    ptr(pager(), 'pointercancel', 240);
    expect(page()).toBe(1);
    expect(grid().style.transform).toBe('');
  });

  it('距離短又慢：回彈不換頁', () => {
    open();
    drag(pager(), 200, 180, { steps: 4, dt: 120 });
    expect(page()).toBe(0);
    expect(grid().style.transform).toBe('');
  });

  it('快速甩動：距離短也換頁', () => {
    open();
    drag(pager(), 200, 160, { steps: 3, dt: 10 });
    expect(page()).toBe(1);
  });

  it('第一頁往右滑：橡皮筋（位移遞減）、放開回原位、不跳到最後一頁', () => {
    open();
    const t1 = tx(drag(pager(), 50, 150, { up: false }));
    ptr(pager(), 'pointermove', 250, 200);
    const t2 = tx(grid().style.transform);
    expect(t1).toBeGreaterThan(0);
    expect(t1).toBeLessThan(100);
    expect(t2 - t1).toBeLessThan(t1); // 第二段 100px 拉得比第一段少
    ptr(pager(), 'pointerup', 250, 200);
    expect(page()).toBe(0);
    expect(grid().style.transform).toBe('');
  });

  it('最後一頁往左滑：橡皮筋、不繞回第一頁', () => {
    open();
    const last = pageCount() - 1;
    for (let i = 0; i < last; i += 1) drag(pager(), 300, 100);
    expect(page()).toBe(last);
    const t = tx(drag(pager(), 330, 30, { up: false }));
    expect(t).toBeLessThan(0);
    expect(t).toBeGreaterThan(-300 * 0.5);
    ptr(pager(), 'pointerup', 30, 200);
    expect(page()).toBe(last);
    expect(grid().style.transform).toBe('');
  });

  it('「換一批」按鈕照舊：最後一頁再按繞回第一頁', () => {
    open();
    const n = pageCount();
    const more = document.querySelector('.spf-more') as HTMLElement;
    for (let i = 0; i < n - 1; i += 1) fireEvent.click(more);
    expect(page()).toBe(n - 1);
    fireEvent.click(more);
    expect(page()).toBe(0);
  });

  it('上下捲動不被攔：垂直為主的手勢不位移、不換頁，之後轉成水平也不接手', () => {
    open();
    ptr(pager(), 'pointerdown', 200, 300);
    const mv = ptr(pager(), 'pointermove', 205, 260);
    expect(mv.defaultPrevented).toBe(false);
    ptr(pager(), 'pointermove', 20, 250);
    expect(grid().style.transform).toBe('');
    ptr(pager(), 'pointerup', 20, 250);
    expect(page()).toBe(0);
  });

  it('斜向但水平沒有明顯大於垂直：不接手', () => {
    open();
    drag(pager(), 200, 100, { y1: 120 });
    expect(page()).toBe(0);
    expect(grid().style.transform).toBe('');
  });

  it('滑動後的點擊不會選取格子；一般點擊照常選取', () => {
    open();
    const tile = screen.getAllByRole('checkbox')[0]!;
    // 第一頁往右滑（橡皮筋、不換頁），手指落在同一格上放開
    drag(tile, 60, 140);
    fireEvent.click(tile);
    expect(tile.getAttribute('aria-checked')).toBe('false');
    ptr(tile, 'pointerdown', 60);
    ptr(tile, 'pointerup', 62);
    fireEvent.click(tile);
    expect(tile.getAttribute('aria-checked')).toBe('true');
  });

  it('滑動後的點擊抑制只在短時間內有效，不會殘留吃掉之後的點擊', async () => {
    open();
    const tile = screen.getAllByRole('checkbox')[0]!;
    drag(tile, 60, 140);
    await new Promise((r) => setTimeout(r, 450));
    fireEvent.click(tile); // 例如輔助技術直接觸發的 click（不經 pointerdown）
    expect(tile.getAttribute('aria-checked')).toBe('true');
  });

  it('拖曳中第二根手指碰到：不打斷第一根，放開照常回彈', () => {
    open();
    drag(pager(), 60, 200, { up: false });
    expect(tx(grid().style.transform)).toBeGreaterThan(0);
    const second = new Event('pointerdown', { bubbles: true, cancelable: true });
    Object.defineProperties(second, { clientX: { value: 300 }, clientY: { value: 200 }, pointerId: { value: 3 }, pointerType: { value: 'touch' }, button: { value: 0 }, isPrimary: { value: false }, timeStamp: { value: (clock += 16) } });
    fireEvent(pager(), second);
    ptr(pager(), 'pointermove', 230);
    expect(tx(grid().style.transform)).toBeGreaterThan(0);
    ptr(pager(), 'pointerup', 230);
    expect(grid().style.transform).toBe('');
    expect(page()).toBe(0);
  });

  it('小於門檻的手抖仍算點擊', () => {
    open();
    const tile = screen.getAllByRole('checkbox')[0]!;
    ptr(tile, 'pointerdown', 60);
    ptr(tile, 'pointermove', 69);
    ptr(tile, 'pointerup', 69);
    fireEvent.click(tile);
    expect(tile.getAttribute('aria-checked')).toBe('true');
  });

  it('左右方向鍵換頁不循環，焦點留在格子上', async () => {
    open();
    const n = pageCount();
    const firstTile = screen.getAllByRole('checkbox')[0]!;
    firstTile.focus();
    fireEvent.keyDown(firstTile, { key: 'ArrowLeft' });
    expect(page()).toBe(0);
    fireEvent.keyDown(firstTile, { key: 'ArrowRight' });
    expect(page()).toBe(1);
    const focused = async (): Promise<HTMLElement> => {
      await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('checkbox'));
      return document.activeElement as HTMLElement;
    };
    for (let i = 1; i < n - 1; i += 1) fireEvent.keyDown(await focused(), { key: 'ArrowRight' });
    expect(page()).toBe(n - 1);
    fireEvent.keyDown(await focused(), { key: 'ArrowRight' });
    expect(page()).toBe(n - 1);
    fireEvent.keyDown(await focused(), { key: 'ArrowLeft' });
    expect(page()).toBe(n - 2);
    await focused();
  });

  it('只有一頁：左右滑都是橡皮筋、放開回彈', () => {
    mocks.ordered = () => favPool().slice(0, 5);
    open();
    expect(pageCount()).toBe(1);
    const l = tx(drag(pager(), 300, 100, { up: false }));
    ptr(pager(), 'pointerup', 100);
    const r = tx(drag(pager(), 100, 300, { up: false }));
    ptr(pager(), 'pointerup', 300);
    expect(l).toBeLessThan(0);
    expect(l).toBeGreaterThan(-200);
    expect(r).toBeGreaterThan(0);
    expect(r).toBeLessThan(200);
    expect(page()).toBe(0);
    expect(grid().style.transform).toBe('');
    fireEvent.keyDown(screen.getAllByRole('checkbox')[0]!, { key: 'ArrowRight' });
    expect(page()).toBe(0);
  });

  it('有動畫時：換頁先滑出再滑入，結束後清掉樣式；兩端回彈有過渡動畫', async () => {
    setReduced(false);
    open();
    drag(pager(), 300, 100);
    expect(grid().style.transition).toContain('transform');
    await waitFor(() => expect(page()).toBe(1), { timeout: 2000 });
    await waitFor(() => expect(grid().style.transform).toBe(''), { timeout: 2000 });
    drag(pager(), 300, 100, { up: false });
    ptr(pager(), 'pointerup', 100);
    await waitFor(() => expect(page()).toBe(2), { timeout: 2000 });
    await waitFor(() => expect(grid().style.transform).toBe(''), { timeout: 2000 });
    // 第一頁往右的回彈：放開後是過渡到 0，再清掉
    cleanup();
    open();
    drag(pager(), 60, 200);
    expect(grid().style.transform).toBe('translate3d(0px,0,0)');
    expect(grid().style.transition).toContain('320ms');
    await waitFor(() => expect(grid().style.transform).toBe(''), { timeout: 2000 });
    expect(page()).toBe(0);
  });

  it('回彈途中馬上再拖：舊的回彈收尾不會把新的跟手位移清掉', async () => {
    setReduced(false);
    open();
    drag(pager(), 60, 200); // 第一頁往右，放開開始回彈（320ms）
    drag(pager(), 60, 200, { up: false });
    await new Promise((r) => setTimeout(r, 500));
    expect(tx(grid().style.transform)).toBeGreaterThan(0);
    ptr(pager(), 'pointerup', 200);
    await waitFor(() => expect(grid().style.transform).toBe(''), { timeout: 2000 });
  });

  it('換頁動畫進行中按「換一批」先忽略，不會被動畫結束蓋掉', async () => {
    setReduced(false);
    open();
    drag(pager(), 300, 100);
    fireEvent.click(document.querySelector('.spf-more') as HTMLElement);
    await waitFor(() => expect(grid().style.transform).toBe(''), { timeout: 2000 });
    expect(page()).toBe(1);
  });

  it('卸載時清掉未完成的計時，不拋錯', async () => {
    setReduced(false);
    const u = open();
    drag(pager(), 300, 100);
    u.unmount();
    await new Promise((r) => setTimeout(r, 400));
  });
});

describe('rubberBand', () => {
  it('位移越大阻力越大，永遠小於手指位移與寬度', () => {
    let prev = 0;
    for (const d of [20, 60, 120, 240, 480, 960]) {
      const v = rubberBand(d, 360);
      expect(v).toBeGreaterThan(prev);
      expect(v).toBeLessThan(d);
      expect(v).toBeLessThan(360);
      expect(v - prev).toBeGreaterThan(0);
      prev = v;
    }
    expect(rubberBand(-100, 360)).toBeCloseTo(-rubberBand(100, 360));
    expect(rubberBand(0, 360)).toBe(0);
  });
});
