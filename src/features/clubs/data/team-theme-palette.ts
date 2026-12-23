/**
 * 俱樂部主題色配色（站長 12-23：主題色要反映在俱樂部內頁與大廳卡片）。
 * 站方只存一個 #RRGGBB；這裡算出淺色、深色都看得清楚的一組 CSS 變數，由 team-theme.css 使用。
 * 不用 color-mix（LINE WebView／舊 Safari），所以在這裡先算好。
 */
import { normalizeTeamThemeColor } from './team-list-model';

type Rgb = readonly [number, number, number];

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];
/** 內文門檻 4.5，留一點餘裕給玻璃底色。 */
const TEXT_CONTRAST = 4.8;
/** 淺色卡片最暗的底、深色卡片最亮的底（team-detail-poster.css 的 #edf1f6、#262e40）。 */
const LIGHT_CARD: Rgb = [237, 241, 246];
const DARK_CARD: Rgb = [38, 46, 64];
/** 卡片淡色加標籤底色，最多約疊這麼多主題色（team-theme.css）。 */
const TINT = 0.3;
/** 超過這個亮度的主題色（黃、淺綠…）按鈕改用深色字，不把顏色壓暗。 */
const BRIGHT_LUMINANCE = 0.4;

const mix = (from: Rgb, to: Rgb, amount: number): Rgb => [
  Math.round(from[0] + (to[0] - from[0]) * amount),
  Math.round(from[1] + (to[1] - from[1]) * amount),
  Math.round(from[2] + (to[2] - from[2]) * amount),
];

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** 往黑或白調，直到與底色的對比足夠；本來就夠就維持原色。 */
function readableOn(color: Rgb, backgrounds: readonly Rgb[], toward: Rgb): Rgb {
  for (let amount = 0; amount < 1; amount += 0.04) {
    const next = mix(color, toward, amount);
    if (backgrounds.every((bg) => contrast(next, bg) >= TEXT_CONTRAST)) return next;
  }
  return toward;
}

/** 沒有設主題色（或格式不對）回 null，畫面維持原本配色。 */
export function buildTeamThemeVars(value: unknown): Record<string, string> | null {
  const hex = normalizeTeamThemeColor(value);
  if (!hex) return null;
  const n = parseInt(hex.slice(1), 16);
  const raw: Rgb = [n >> 16, (n >> 8) & 255, n & 255];
  const bright = luminance(raw) > BRIGHT_LUMINANCE;
  const fill = bright ? raw : readableOn(raw, [WHITE], BLACK);
  // 標籤與圖示底疊了一層主題色，有疊色與沒疊色的底都要夠清楚。
  const inkDark = readableOn(raw, [DARK_CARD, mix(DARK_CARD, raw, TINT)], WHITE);
  return {
    '--tt-rgb': raw.join(','),
    '--tt-ink': `rgb(${readableOn(raw, [LIGHT_CARD, mix(LIGHT_CARD, raw, TINT)], BLACK).join(',')})`,
    '--tt-ink-dark': `rgb(${inkDark.join(',')})`,
    '--tt-ink-dark-rgb': inkDark.join(','),
    '--tt-fill': `rgb(${fill.join(',')})`,
    '--tt-fill-end': `rgb(${mix(fill, BLACK, bright ? 0.12 : 0.45).join(',')})`,
    '--tt-on': bright ? '#111827' : '#fff',
  };
}
