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
import { PANEL_GAP, rubberBand } from './use-page-swipe';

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
const grid = (): HTMLElement => document.querySelector('.spf-track') as HTMLElement;
const page = (): number => Array.from(document.querySelectorAll('.spf-dots span')).findIndex((s) => s.classList.contains('on'));
const pageCount = (): number => document.querySelectorAll('.spf-dots span').length;
const tileNames = (): string => screen.getAllByRole('checkbox').map((b) => b.querySelector('.spf-name')?.textContent).join('|');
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

  it('「換一批」按鈕照舊：最後一頁再按繞回第一頁', async () => {
    open();
    const n = pageCount();
    const first = tileNames();
    const more = document.querySelector('.spf-more') as HTMLElement;
    for (let i = 1; i < n; i += 1) {
      fireEvent.click(more);
      await waitFor(() => expect(page()).toBe(i));
    }
    fireEvent.click(more);
    await waitFor(() => expect(page()).toBe(0));
    expect(tileNames()).toBe(first);
  });

  it('輪播：目前頁兩側掛相鄰頁（第一頁只有右邊、中間頁兩邊、最後一頁只有左邊）', async () => {
    open();
    const n = pageCount();
    const names = (sel: string): string => Array.from(document.querySelectorAll(`${sel} .spf-name`)).map((e) => e.textContent).join('|');
    expect(document.querySelector('.spf-peek-prev')).toBeNull();
    const nextOfFirst = names('.spf-peek-next');
    expect(nextOfFirst).not.toBe('');
    const firstNames = tileNames();
    drag(pager(), 300, 100);
    expect(tileNames()).toBe(nextOfFirst);
    expect(names('.spf-peek-prev')).toBe(firstNames);
    expect(document.querySelector('.spf-peek-next')).not.toBeNull();
    for (let i = 1; i < n - 1; i += 1) drag(pager(), 300, 100);
    expect(page()).toBe(n - 1);
    expect(document.querySelector('.spf-peek-next')).toBeNull();
    expect(document.querySelector('.spf-peek-prev')).not.toBeNull();
  });

  it('輪播：相鄰頁只是畫面，不能點、不能聚焦、讀屏略過', () => {
    open();
    const peek = document.querySelector('.spf-peek-next') as HTMLElement;
    expect(peek.getAttribute('aria-hidden')).toBe('true');
    expect(peek.hasAttribute('inert')).toBe(true);
    const btn = peek.querySelector('button') as HTMLButtonElement;
    expect(btn.tabIndex).toBe(-1);
    fireEvent.click(btn);
    expect(btn.getAttribute('aria-checked')).toBe('false');
    expect(document.querySelectorAll('.spf-tag').length).toBe(0);
    expect(screen.getAllByRole('checkbox').every((b) => !b.closest('.spf-peek'))).toBe(true);
  });

  it('輪播：中間頁拖動時整條軌道跟手，最多拖到相鄰頁完全就位（寬度＋間距）', () => {
    open();
    drag(pager(), 300, 100);
    expect(tx(drag(pager(), 300, 200, { up: false }))).toBe(-100);
    ptr(pager(), 'pointermove', -500, 200);
    expect(tx(grid().style.transform)).toBe(-(W + PANEL_GAP));
    ptr(pager(), 'pointermove', 900, 200);
    expect(tx(grid().style.transform)).toBe(W + PANEL_GAP);
    ptr(pager(), 'pointercancel', 900);
  });

  it('輪播（有動畫）：放開後整條軌道滑到相鄰頁位置，到位才換頁碼並歸零', async () => {
    setReduced(false);
    open();
    drag(pager(), 300, 100);
    expect(tx(grid().style.transform)).toBe(-(W + PANEL_GAP));
    expect(grid().style.transition).toMatch(/transform \d+ms/);
    expect(page()).toBe(0);
    await waitFor(() => expect(page()).toBe(1), { timeout: 2000 });
    expect(grid().style.transform).toBe('');
    drag(pager(), 100, 300);
    expect(tx(grid().style.transform)).toBe(W + PANEL_GAP);
    await waitFor(() => expect(page()).toBe(0), { timeout: 2000 });
    expect(grid().style.transform).toBe('');
  });

  it('按鈕（有動畫）：最後一頁按「換一批」時第一頁從右邊接上再滑過去', async () => {
    setReduced(false);
    open();
    const n = pageCount();
    const first = tileNames();
    const more = document.querySelector('.spf-more') as HTMLElement;
    for (let i = 1; i < n; i += 1) {
      fireEvent.click(more);
      await waitFor(() => expect(page()).toBe(i), { timeout: 2000 });
    }
    fireEvent.click(more);
    await waitFor(() => expect(tx(grid().style.transform)).toBe(-(W + PANEL_GAP)), { timeout: 2000 });
    const peek = Array.from(document.querySelectorAll('.spf-peek-next .spf-name')).map((e) => e.textContent).join('|');
    expect(peek).toBe(first);
    await waitFor(() => expect(page()).toBe(0), { timeout: 2000 });
    expect(tileNames()).toBe(first);
    expect(document.querySelector('.spf-peek-prev')).toBeNull();
    // 繞回後右邊掛回第 2 頁（暫掛的第一頁要收掉）
    const nextNow = Array.from(document.querySelectorAll('.spf-peek-next .spf-name')).map((e) => e.textContent).join('|');
    expect(nextNow).not.toBe(first);
    expect(nextNow).not.toBe('');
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

  it('左右方向鍵換頁不循環，焦點回到新頁同位置的格子（不會落在相鄰頁）', async () => {
    open();
    const n = pageCount();
    let at = 2;
    const tile = screen.getAllByRole('checkbox')[at]!;
    tile.focus();
    fireEvent.keyDown(tile, { key: 'ArrowLeft' });
    expect(page()).toBe(0);
    expect(document.activeElement).toBe(tile);
    // 等焦點落在目前頁（不在 .spf-peek）同位置的格子
    const focused = async (): Promise<HTMLElement> => {
      await waitFor(() => {
        const a = document.activeElement as HTMLElement;
        expect(a.closest('.spf-peek')).toBeNull();
        const live = screen.getAllByRole('checkbox');
        expect(a).toBe(live[Math.min(at, live.length - 1)]);
      });
      // 格子較少的頁面會落在最後一格，下一次換頁就從這個位置延續
      at = screen.getAllByRole('checkbox').indexOf(document.activeElement as HTMLElement);
      return document.activeElement as HTMLElement;
    };
    fireEvent.keyDown(tile, { key: 'ArrowRight' });
    expect(page()).toBe(1);
    for (let i = 1; i < n - 1; i += 1) fireEvent.keyDown(await focused(), { key: 'ArrowRight' });
    expect(page()).toBe(n - 1);
    fireEvent.keyDown(await focused(), { key: 'ArrowRight' });
    expect(page()).toBe(n - 1);
    fireEvent.keyDown(await focused(), { key: 'ArrowLeft' });
    expect(page()).toBe(n - 2);
    await focused();
  });

  it('只有 2 頁：「換一批」在第 2 頁按會繞回第 1 頁，相鄰頁跟著換邊', async () => {
    setReduced(false);
    mocks.ordered = () => favPool().slice(0, 12);
    open();
    expect(pageCount()).toBe(2);
    const first = tileNames();
    const more = document.querySelector('.spf-more') as HTMLElement;
    fireEvent.click(more);
    await waitFor(() => expect(page()).toBe(1), { timeout: 2000 });
    expect(document.querySelector('.spf-peek-prev')).not.toBeNull();
    expect(document.querySelector('.spf-peek-next')).toBeNull();
    fireEvent.click(more);
    await waitFor(() => expect(page()).toBe(0), { timeout: 2000 });
    expect(tileNames()).toBe(first);
    expect(document.querySelector('.spf-peek-prev')).toBeNull();
    expect(document.querySelector('.spf-peek-next')).not.toBeNull();
    expect(grid().style.transform).toBe('');
  });

  it('手指正在左右拖時按「換一批」先忽略', async () => {
    open();
    drag(pager(), 300, 200, { up: false });
    fireEvent.click(document.querySelector('.spf-more') as HTMLElement);
    await new Promise((r) => setTimeout(r, 50));
    expect(page()).toBe(0);
    expect(tx(grid().style.transform)).toBe(-100);
    ptr(pager(), 'pointerup', 200);
    // 放開照拖的距離換到下一頁，按鈕那一下沒有再多換一頁
    expect(page()).toBe(1);
    await new Promise((r) => setTimeout(r, 50));
    expect(page()).toBe(1);
  });

  it('最後一頁拖曳中按「換一批」：不會留下暫掛的第一頁，放開回彈後左邊仍是上一頁', async () => {
    open();
    const n = pageCount();
    for (let i = 0; i < n - 1; i += 1) drag(pager(), 300, 100);
    expect(page()).toBe(n - 1);
    drag(pager(), 300, 260, { up: false });
    fireEvent.click(document.querySelector('.spf-more') as HTMLElement);
    await new Promise((r) => setTimeout(r, 50));
    expect(document.querySelector('.spf-peek-next')).toBeNull();
    ptr(pager(), 'pointerup', 260);
    expect(page()).toBe(n - 1);
    expect(document.querySelector('.spf-peek-prev')).not.toBeNull();
    expect(document.querySelector('.spf-peek-next')).toBeNull();
  });

  it('拖到底（相鄰頁已完全就位）再放開：立刻換頁，不等動畫', () => {
    setReduced(false);
    open();
    drag(pager(), 300, 300 - W - PANEL_GAP - 50);
    expect(page()).toBe(1);
    expect(grid().style.transform).toBe('');
  });

  it('滑鼠點過格子再拖去換頁：焦點跟到新頁同位置', async () => {
    open();
    const tile = screen.getAllByRole('checkbox')[1]!;
    tile.focus();
    drag(tile, 300, 100, { up: true });
    expect(page()).toBe(1);
    await waitFor(() => {
      const a = document.activeElement as HTMLElement;
      expect(a.closest('.spf-peek')).toBeNull();
      expect(a).toBe(screen.getAllByRole('checkbox')[1]);
    });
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

  it('有動畫時：換頁滑到定位後清掉樣式；兩端回彈有過渡動畫', async () => {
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
