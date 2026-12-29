import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BAR_LOOK, fillBootGuard, type BarLook } from '../../scripts/boot-guard-html';
import { applyUpdatePromptFx, buildKeyframes, computeOrbit, UPDATE_PROMPT_FX_CSS } from './update-prompt-fx';

// 三處底部提示列（換頁失敗、開頁失敗、特效檔載不到）要長得一樣：以 update-prompt-fx 為準，比對樣式、結構與動畫時間點。

type Bar = (el: HTMLElement) => void;
const SIZES: ReadonlyArray<readonly [number, number]> = [[328, 60], [358, 60], [420, 60], [420, 72]];

const raw = readFileSync(resolve(__dirname, '../../scripts/boot-guard.js'), 'utf8');

/** 跑一次內嵌段，取得它提供給 reload-safety 的外觀函式。 */
function loadBar(ResizeObserver?: unknown): Bar {
  const win = Object.assign(new EventTarget(), { ResizeObserver }) as EventTarget & { __fcbBar?: Bar };
  new Function('window', 'ResizeObserver', fillBootGuard(raw))(win, ResizeObserver);
  return win.__fcbBar as Bar;
}

function makePrompt(id: string, later = true): HTMLElement {
  const el = document.createElement('div');
  el.id = id;
  el.style.cssText = 'opacity:0;background:red';
  el.innerHTML = '<div data-sw-reload-title style="color:red">載入失敗</div><button type="button" data-sw-reload-now style="color:red">重新載入</button>'
    + (later ? '<button type="button" data-sw-reload-later style="color:red">稍後</button>' : '');
  document.body.append(el);
  return el;
}

/** 去掉每次不同的編號與內部名稱後的結構。 */
function shape(el: HTMLElement): string {
  const copy = el.cloneNode(true) as HTMLElement;
  // 內嵌段不設 viewBox（1 單位＝1px），與「viewBox 等於自身尺寸」相同
  copy.querySelector('.orbit')?.removeAttribute('viewBox');
  for (const node of copy.querySelectorAll('*')) {
    const attrs = [...node.attributes].map((a) => [a.name, a.value] as const).sort((a, b) => a[0].localeCompare(b[0]));
    for (const [name] of attrs) node.removeAttribute(name);
    for (const [name, value] of attrs) node.setAttribute(name, /^0?\.5$/.test(value) ? '0.5' : value.replace(/swfx\d+/g, 'fcb'));
  }
  return copy.innerHTML;
}

const squash = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, '').replace(/;}/g, '}');
const frames = (css: string, name: string): Array<{ pct: number; body: string }> => {
  const from = css.indexOf(`@keyframes ${name}{`);
  expect(from).toBeGreaterThanOrEqual(0);
  const text = css.slice(from, css.indexOf('}}', from) + 1).slice(`@keyframes ${name}{`.length);
  return [...text.matchAll(/(to|[\d.]+%)\{([^}]*)\}/g)].map((m) => ({ pct: m[1] === 'to' ? 100 : parseFloat(m[1] ?? ''), body: m[2] ?? '' }));
};
const barCss = (id: string): string => document.getElementById(`css-${id}`)?.textContent ?? '';

let size: readonly [number, number] = [328, 60];
beforeEach(() => {
  size = [328, 60];
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => size[0]);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => size[1]);
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  document.head.querySelectorAll('style').forEach((node) => { node.remove(); });
});

describe('三處提示列外觀一致', () => {
  it.each(['boot-fail', 'sw-reload-deferred-prompt'])('#%s 的樣式與 update-prompt-fx 逐字相同', (id) => {
    loadBar()(makePrompt(id));
    const want = squash(UPDATE_PROMPT_FX_CSS.replaceAll('#sw-reload-deferred-prompt', `#${id}`));
    expect(want.length).toBeGreaterThan(3000);
    expect(squash(barCss(id)).startsWith(want)).toBe(true);
    expect(barCss(id)).not.toMatch(/NaN|&|undefined/);
  });

  it.each([true, false])('圖示、光點、星芒、標題與按鈕的結構相同（有稍後：%s）', (later) => {
    const fx = makePrompt('sw-reload-deferred-prompt', later);
    const cleanup = applyUpdatePromptFx(fx);
    const want = shape(fx);
    cleanup();
    fx.remove();
    const bar = makePrompt('sw-reload-deferred-prompt', later);
    loadBar()(bar);
    expect(shape(bar)).toBe(want);
    expect(bar.className).toBe(fx.className);
    expect(bar.getAttribute('style') || null).toBeNull();
  });

  it.each(SIZES)('尺寸 %sx%s：光點與星芒的時間點相同', (w, h) => {
    size = [w, h];
    loadBar()(makePrompt('boot-fail'));
    const want = buildKeyframes('x', computeOrbit(w, h));
    const got = barCss('boot-fail');
    const burst = frames(want, 'xburst');
    const mine = frames(got, 'fcbburst');
    expect(mine).toHaveLength(burst.length);
    burst.forEach((stop, i) => {
      expect(Math.abs((mine[i]?.pct ?? -1) - stop.pct)).toBeLessThan(0.02);
      expect(mine[i]?.body.replace('opacity:0.', 'opacity:.')).toBe(stop.body);
      if (i > 0) expect(mine[i]?.pct).toBeGreaterThan(mine[i - 1]?.pct ?? 100);
    });
    for (const name of ['tail', 'mid', 'head']) {
      const line = frames(got, `fcb${name}`);
      const offset = (body: string): number => Number(body.split(':')[1]);
      const from = offset(line[0]?.body ?? '');
      const to = offset(line[1]?.body ?? '');
      for (const stop of frames(want, `xrun${name}`)) {
        expect(from + ((to - from) * stop.pct) / 100).toBeCloseTo(offset(stop.body), 1);
      }
      const dash = new RegExp(`\\.${name}\\{stroke-dasharray:([\\d.]+) ([\\d.]+);animation:\\w+ ([\\d.]+s linear infinite)`);
      const a = dash.exec(want.slice(want.indexOf(`xrun${name}{`)));
      const b = dash.exec(got.slice(got.indexOf(`fcb${name}{`)));
      expect([Number(b?.[1]), Number(b?.[2]), b?.[3]]).toEqual([Number(a?.[1]), Number(a?.[2]), a?.[3]]);
    }
  });

  it('兩條同時在頁面上：各有各的樣式，後套的不會換掉前一條的', () => {
    const bar = loadBar();
    bar(makePrompt('boot-fail'));
    const first = barCss('boot-fail');
    bar(makePrompt('sw-reload-deferred-prompt'));
    expect(barCss('boot-fail')).toBe(first);
    expect(first).toContain('#boot-fail.sw-reload-fx');
    expect(first).not.toContain('#sw-reload-deferred-prompt');
    expect(barCss('sw-reload-deferred-prompt')).toContain('#sw-reload-deferred-prompt.sw-reload-fx');
    // 同一條再套一次不會多出一份
    document.getElementById('boot-fail')?.remove();
    bar(makePrompt('boot-fail'));
    expect(document.querySelectorAll('style')).toHaveLength(2);
  });

  it('標題與按鈕沿用同一個節點，點擊與之後改字照常', () => {
    const el = makePrompt('sw-reload-deferred-prompt');
    const now = el.querySelector('[data-sw-reload-now]') as HTMLButtonElement;
    const click = vi.fn();
    now.addEventListener('click', click);
    loadBar()(el);
    (el.querySelector('.go') as HTMLButtonElement).click();
    expect(click).toHaveBeenCalledTimes(1);
    expect(el.querySelector('.go')).toBe(now);
  });
});

describe('提示列換掉之後', () => {
  it('舊的那條不再改寫同 id 的樣式；還在頁面上的照樣隨尺寸重算', () => {
    const resized: Array<() => void> = [];
    class FakeObserver {
      constructor(run: () => void) { resized.push(run); }
      observe(): void { /* 由測試手動觸發 */ }
    }
    const bar = loadBar(FakeObserver);
    size = [420, 60];
    const old = makePrompt('boot-fail');
    bar(old);
    old.remove();
    bar(makePrompt('boot-fail'));
    const css = barCss('boot-fail');
    size = [328, 60];
    resized[0]?.();
    expect(barCss('boot-fail')).toBe(css);
    resized[1]?.();
    expect(barCss('boot-fail')).not.toBe(css);
  });
});

describe('建置時取不到完整外觀就丟錯', () => {
  const cases: ReadonlyArray<readonly [string, Partial<BarLook>, RegExp]> = [
    ['樣式變空', { css: '' }, /樣式選擇器/],
    ['選擇器的 class 改名', { css: BAR_LOOK.css.replaceAll('.sw-reload-fx', '.renamed') }, /樣式選擇器/],
    ['只有部分選擇器改名', { css: `${BAR_LOOK.css}#sw-reload-deferred-prompt .x{color:red}` }, /樣式選擇器/],
    ['圖示變空', { icon: '' }, /圖示/],
    ['星芒變空', { flare: '' }, /星芒/],
    ['光軌關鍵幀變空', { motion: { ...BAR_LOOK.motion, layers: [] } }, /關鍵幀/],
    ['星芒關鍵幀變空', { motion: { ...BAR_LOOK.motion, burst: [] } }, /關鍵幀/],
  ];
  it.each(cases)('%s', (_name, broken, message) => {
    expect(() => fillBootGuard(raw)).not.toThrow();
    expect(() => fillBootGuard(raw, { ...BAR_LOOK, ...broken })).toThrow(message);
  });
});
