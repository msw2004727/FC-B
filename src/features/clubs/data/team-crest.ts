// 俱樂部隊徽與封面的分工（站長 12-22）：隊徽一律以俱樂部頭像為主，封面只用在俱樂部頁上方。
// 只改讀取順序，不搬舊資料；順序與賽事隊徽鏡像（FC functions/cp-club-mirror.js）相同。
import type { TeamDoc } from './types';

type TeamImageSource = Partial<Pick<TeamDoc, 'image' | 'coverImage' | 'imageVariants'>> & Record<string, unknown>;

/** 正規化成可以放進 <img> 的 http(s) 網址；其餘回空字串。 */
function httpImage(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : '';
  } catch {
    return '';
  }
}

function variantOf(team: TeamImageSource, key: 'cover' | 'card'): unknown {
  const variants: unknown = team.imageVariants;
  return variants && typeof variants === 'object' ? (variants as Record<string, unknown>)[key] : undefined;
}

const avatarValues = (team: TeamImageSource): unknown[] => [team.avatarUrl, team.logoUrl, team.logo, team.avatar];
const coverValues = (team: TeamImageSource): unknown[] => [variantOf(team, 'cover'), team.image, team.coverImage];

/** 隊徽候選：頭像 → 封面的方形裁切 → 橫幅封面。無效網址已跳過；圖片載入失敗時換下一張。 */
export function getTeamCrestCandidates(team: TeamDoc | null | undefined): string[] {
  if (!team) return [];
  const source = team as TeamImageSource;
  return [...new Set([...avatarValues(source), variantOf(source, 'card'), ...coverValues(source)].map(httpImage).filter(Boolean))];
}

export function getTeamCrestUrl(team: TeamDoc | null | undefined): string {
  return getTeamCrestCandidates(team)[0] ?? '';
}

const https = (value: unknown): string => {
  const url = httpImage(value);
  return url.startsWith('https://') ? url : '';
};

/** 系統預設封面（建立時沒傳圖）；不是隊徽，不可保留成隊徽。 */
function isDefaultCover(url: string): boolean {
  return /\/LOGO\/Nocoverimage(%20| )set\.png$/i.test(new URL(url).pathname);
}

/**
 * 換封面時要一起寫的欄位（以最新文件判斷）。
 * 沒設頭像、也沒有方形裁切的俱樂部，隊徽原本就是舊封面；換封面前先把舊封面留在 card，隊徽才不會跟著變。
 */
export function buildCoverFields(fresh: Record<string, unknown>, coverUrl: string): Record<string, string> {
  const source = fresh as TeamImageSource;
  const fields: Record<string, string> = { image: coverUrl, 'imageVariants.cover': coverUrl };
  if (https(variantOf(source, 'card')) || avatarValues(source).some(https)) return fields;
  const previous = coverValues(source).map(https).find((url) => url && !isDefaultCover(url));
  if (previous) fields['imageVariants.card'] = previous;
  return fields;
}
