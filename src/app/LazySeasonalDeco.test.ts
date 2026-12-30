// 入口瘦身契約：入口只留動態 import；開關讀取在 seasonal-gate，裝飾 SVG 要等開關打開才由閘門動態載入。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string): string => readFileSync(new URL(p, import.meta.url), 'utf8');
// String.raw：一般 template 字串裡的 \s 會變成字母 s，regex 就永遠不中（Flash 初審 12-09 指出）。
const STATIC_IMPORT = (target: string) => new RegExp(String.raw`^\s*import\s+(?!type\b)[^;]*from\s+['"][^'"]*${target}['"]`, 'm');

describe('季節裝飾延後載入', () => {
  it('偵測式本身會抓到靜態 import，不誤抓 type import 與動態 import', () => {
    expect("import { startSeasonal } from '@/features/seasonal/seasonal-gate';").toMatch(STATIC_IMPORT('seasonal-gate'));
    expect("  import x from './xmas/XmasDeco';").toMatch(STATIC_IMPORT('XmasDeco'));
    expect("import type { X } from '@/features/seasonal/seasonal-gate';").not.toMatch(STATIC_IMPORT('seasonal-gate'));
    expect("const m = await import('@/features/seasonal/seasonal-gate');").not.toMatch(STATIC_IMPORT('seasonal-gate'));
  });
  it('LazySeasonalDeco 不靜態 import 閘門或裝飾', () => {
    const src = read('./LazySeasonalDeco.tsx');
    expect(src).not.toMatch(STATIC_IMPORT('seasonal-gate'));
    expect(src).not.toMatch(STATIC_IMPORT('XmasDeco'));
    expect(src).toContain("import('@/features/seasonal/seasonal-gate')");
  });
  it('App 殼層不靜態 import 閘門或裝飾', () => {
    const src = read('./App.tsx');
    expect(src).not.toMatch(STATIC_IMPORT('seasonal-gate'));
    expect(src).not.toMatch(STATIC_IMPORT('XmasDeco'));
  });
  it.each(['xmas/XmasDeco', 'newyear/NewYearDeco', 'fx/SnowLayer', 'fx/FireworksLayer'])('閘門不靜態 import %s，只動態載入', (m) => {
    const src = read('../features/seasonal/seasonal-gate.ts');
    expect(src).not.toMatch(STATIC_IMPORT(m));
    expect(src).toContain(`import('./${m}')`);
  });
  it('裝飾層不吃點擊、減少動態效果時燈不閃、摩天輪不轉', () => {
    const css = read('../features/seasonal/xmas/xmas-deco.css');
    expect(read('../features/seasonal/fx/seasonal-base.css')).toMatch(/\.xd\s*\{[^}]*pointer-events:\s*none/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.xd-tw\s*\{\s*animation:\s*none/);
    const ny = read('../features/seasonal/newyear/newyear-deco.css');
    expect(ny).toMatch(/\.ny\s*\{[^}]*pointer-events:\s*none/);
    expect(ny).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.ny-ferris > \.ny-wheel\s*\{\s*animation:\s*none/);
    expect(read('../features/seasonal/fx/fireworks-layer.css')).toMatch(/\.ny-fw\s*\{[^}]*pointer-events:\s*none/);
  });
});
