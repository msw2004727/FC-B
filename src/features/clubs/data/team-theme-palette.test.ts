import { describe, expect, it } from 'vitest';
import { buildTeamThemeVars } from './team-theme-palette';

type Rgb = [number, number, number];
function parse(value: string): Rgb {
  if (value === '#fff') return [255, 255, 255];
  if (value.startsWith('#')) return [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16)) as Rgb;
  return (value.match(/\d+/g) ?? []).map(Number) as Rgb;
}
function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [x, y] = [luminance(parse(a)), luminance(parse(b))];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** 卡片淡色＋標籤底疊了約三成主題色後的實際底色。 */
function tinted(card: string, hex: string): string {
  const [a, b] = [parse(card), parse(hex)];
  return `rgb(${a.map((v, i) => Math.round(v + (b[i]! - v) * 0.3)).join(',')})`;
}

describe('buildTeamThemeVars（站長 12-23 主題色）', () => {
  it.each([undefined, null, '', 'red', '#12345', '#12345g', 'red;}body{display:none'])('沒設或格式不對（%s）回 null，維持原本配色', (value) => {
    expect(buildTeamThemeVars(value)).toBeNull();
  });

  it('原色原封不動提供給淡色與光暈', () => {
    expect(buildTeamThemeVars('#DC2626')?.['--tt-rgb']).toBe('220,38,38');
  });

  it('任何主題色的文字與按鈕，淺色、深色都有 4.5 以上對比', () => {
    const steps = ['00', '33', '66', '99', 'cc', 'ff'];
    for (const r of steps) for (const g of steps) for (const b of steps) {
      const hex = `#${r}${g}${b}`;
      const v = buildTeamThemeVars(hex)!;
      expect(contrast(v['--tt-ink']!, '#edf1f6'), `${hex} 淺色文字`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(v['--tt-ink-dark']!, '#262e40'), `${hex} 深色文字`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(v['--tt-ink']!, tinted('#edf1f6', hex)), `${hex} 淺色標籤`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(v['--tt-ink-dark']!, tinted('#262e40', hex)), `${hex} 深色標籤`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(v['--tt-on']!, v['--tt-fill']!), `${hex} 按鈕字`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(v['--tt-on']!, v['--tt-fill-end']!), `${hex} 按鈕字（漸層尾）`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('亮色（黃）按鈕保留原色、改用深色字；深色（紅）用白字', () => {
    expect(buildTeamThemeVars('#facc15')).toMatchObject({ '--tt-fill': 'rgb(250,204,21)', '--tt-on': '#111827' });
    expect(buildTeamThemeVars('#dc2626')?.['--tt-on']).toBe('#fff');
  });
});
