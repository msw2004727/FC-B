import { cleanup, fireEvent, render } from '@testing-library/preact';
import { useRef } from 'preact/hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HoloLayers, useHoloPointer, type HoloPointerOptions } from './HoloFoil';

let reduced = false;
let rafQueue: FrameRequestCallback[] = [];
function flushFrames(n = 60): void {
  for (let i = 0; i < n && rafQueue.length; i++) {
    const q = rafQueue;
    rafQueue = [];
    q.forEach((cb) => cb(performance.now()));
  }
}

beforeEach(() => {
  reduced = false;
  rafQueue = [];
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce') ? reduced : false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { rafQueue.push(cb); return rafQueue.length; });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Card({ options }: { options?: HoloPointerOptions }): preact.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  useHoloPointer(ref, options);
  return (
    <div ref={ref} class="zone">
      <div class="holo-host" data-testid="host"><span>內容</span><HoloLayers /></div>
    </div>
  );
}

function hostRect(el: HTMLElement): void {
  el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
}

describe('閃卡特效圖層', () => {
  it('三層都是 aria-hidden、放在內容後面', () => {
    const { getByTestId } = render(<Card />);
    const host = getByTestId('host');
    expect([...host.children].map((c) => c.className)).toEqual(['', 'holo-foil', 'holo-glitter', 'holo-glare']);
    host.querySelectorAll('[class^="holo-"]').forEach((el) => expect(el.getAttribute('aria-hidden')).toBe('true'));
  });

  it('滑鼠移動：rAF 後把光源位置寫成 CSS 變數；離開後回到預設角度', () => {
    const { getByTestId, container } = render(<Card />);
    const host = getByTestId('host');
    hostRect(host);
    const zone = container.querySelector('.zone') as HTMLElement;
    fireEvent.pointerMove(zone, { clientX: 180, clientY: 90, pointerType: 'mouse' });
    expect(host.style.getPropertyValue('--mx')).toBe('');
    flushFrames();
    expect(host.style.getPropertyValue('--mx')).toBe('90.00%');
    expect(host.style.getPropertyValue('--my')).toBe('90.00%');
    expect(host.style.getPropertyValue('--act')).toBe('1.000');
    fireEvent.pointerLeave(zone, { pointerType: 'mouse' });
    flushFrames(400);
    expect(host.style.getPropertyValue('--mx')).toBe('28.00%');
    expect(host.style.getPropertyValue('--act')).toBe('0.000');
  });

  it('沒有 observe 的卡（俱樂部放大卡）：滑鼠按住拖曳時光照常跟指標（Flash 初審 P2-1）', () => {
    const { getByTestId, container } = render(<Card />);
    const host = getByTestId('host');
    hostRect(host);
    const zone = container.querySelector('.zone') as HTMLElement;
    fireEvent.pointerDown(zone, { pointerType: 'mouse' });
    fireEvent.pointerMove(zone, { clientX: 20, clientY: 10, pointerType: 'mouse' });
    flushFrames();
    expect(host.style.getPropertyValue('--mx')).toBe('10.00%');
    expect(host.style.getPropertyValue('--my')).toBe('10.00%');
  });

  it('手指拖曳：touchmove 跟著手指；放開回到預設角度', () => {
    const { getByTestId, container } = render(<Card />);
    const host = getByTestId('host');
    hostRect(host);
    const zone = container.querySelector('.zone') as HTMLElement;
    fireEvent.touchMove(zone, { touches: [{ clientX: 20, clientY: 50 }] });
    flushFrames();
    expect(host.style.getPropertyValue('--mx')).toBe('10.00%');
    fireEvent.touchEnd(zone, { touches: [] });
    flushFrames(400);
    expect(host.style.getPropertyValue('--mx')).toBe('28.00%');
  });

  it('減少動態效果：不掛事件，只留 CSS 預設的靜態光澤', () => {
    reduced = true;
    const { getByTestId, container } = render(<Card />);
    const host = getByTestId('host');
    hostRect(host);
    fireEvent.pointerMove(container.querySelector('.zone') as HTMLElement, { clientX: 180, clientY: 90, pointerType: 'mouse' });
    flushFrames();
    expect(rafQueue).toHaveLength(0);
    expect(host.style.getPropertyValue('--mx')).toBe('');
  });

  it('翻轉卡：跟著被觀察元素的 style 同步更新（不排 rAF），按著拖曳時不跟指標', async () => {
    const flip = document.createElement('div');
    document.body.appendChild(flip);
    const { getByTestId, container } = render(<Card options={{ observe: () => flip, tiltX: () => 30 }} />);
    const host = getByTestId('host');
    hostRect(host);
    const zone = container.querySelector('.zone') as HTMLElement;
    fireEvent.pointerDown(zone, { pointerType: 'mouse' });
    fireEvent.pointerMove(zone, { clientX: 180, clientY: 90, pointerType: 'mouse' });
    expect(rafQueue).toHaveLength(0);
    flip.style.transform = 'rotateY(30deg)';
    await Promise.resolve();
    expect(host.style.getPropertyValue('--mx')).toBe('58.00%');
    expect(host.style.getPropertyValue('--act')).toBe('1.000');
    expect(rafQueue).toHaveLength(0);
    flip.remove();
  });

  it('followPointer:false（個人頁球員卡）：滑鼠與手指都不動光，只有轉動會帶光、停下回到靜態光澤', async () => {
    const flip = document.createElement('div');
    document.body.appendChild(flip);
    let tilt = 0;
    const { getByTestId, container } = render(<Card options={{ followPointer: false, observe: () => flip, tiltX: () => tilt }} />);
    const host = getByTestId('host');
    hostRect(host);
    const zone = container.querySelector('.zone') as HTMLElement;
    fireEvent.pointerMove(zone, { clientX: 180, clientY: 90, pointerType: 'mouse' });
    fireEvent.touchMove(zone, { touches: [{ clientX: 20, clientY: 50 }] });
    flushFrames();
    expect(rafQueue).toHaveLength(0);
    expect(host.style.getPropertyValue('--mx')).toBe('');
    tilt = -40;
    flip.style.transform = 'rotateY(47deg)';
    await Promise.resolve();
    expect(host.style.getPropertyValue('--mx')).toBe('-12.00%');
    tilt = 0;
    flip.style.transform = 'rotateY(180deg)';
    await Promise.resolve();
    expect(host.style.getPropertyValue('--mx')).toBe('28.00%');
    expect(host.style.getPropertyValue('--act')).toBe('0.000');
    flip.remove();
  });

  it('sweep：由卡片直接給光源位置與強度（個人頁球員卡沿對角線掃）', async () => {
    const flip = document.createElement('div');
    document.body.appendChild(flip);
    const { getByTestId } = render(<Card options={{ followPointer: false, observe: () => flip, sweep: () => ({ x: 80, y: 75, a: 0.6 }) }} />);
    const host = getByTestId('host');
    flip.style.transform = 'rotateY(20deg)';
    await Promise.resolve();
    expect(host.style.getPropertyValue('--mx')).toBe('80.00%');
    expect(host.style.getPropertyValue('--my')).toBe('75.00%');
    expect(host.style.getPropertyValue('--act')).toBe('0.600');
    flip.remove();
  });
});
