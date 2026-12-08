// 成員賽事數據：六邊形軸設定與刻度（計畫書 v2.1 §4.4、§4.6；站長 12-07 定案）。
// 軸清單、成員代號與衍生值公式和 functions-cp 的 club-stats-registry.ts 同一份定義，
// 用共用向量 __fixtures__/club-stats-vectors.json 防漂移（改一邊同步另一邊，member-hex.test.ts 驗）。換軸只改清單。
// - 刻度定案甲（俱樂部內相對＋保底）；乙、丙保留給測試與預覽對照。
// - reg = 0 仍畫底網、不畫落點（取代計畫書「reg=0 不畫圖」）；登錄 1 場以上照實畫（不設門檻）。

export type HexScale = 'a' | 'b' | 'c';
export type MemberStats = Readonly<Record<string, number | undefined>>;

/** 站長 12-07 定案（軸要有資料、能判定、公平）：零封率取代參賽賽事；非競技類不顯示勝率，以參賽賽事補上。 */
export const HEX_DEFAULT: readonly string[] = ['reg', 'g', 'gpa', 'disc', 'wr', 'csr'];
export const HEX_NON_COMPETITIVE: readonly string[] = ['reg', 'g', 'gpa', 'disc', 'comps', 'csr'];
/** 成員文件存的代號（同 functions-cp MEMBER_CODES）。 */
export const MEMBER_CODES: readonly string[] = ['comps', 'reg', 'w', 'd', 'l', 'cs', 'champ', 'g', 'y', 'r'];
/** 刻度定案：甲。 */
export const HEX_SCALE: HexScale = 'a';
/** 放大卡數字列（§5.3）。 */
export const MEMBER_FIGURES: readonly string[] = ['reg', 'g', 'y', 'r', 'champ'];

/** 本身就是 0～100 的軸：固定除以 100，不吃刻度規則。 */
const PERCENT_AXES = new Set(['disc', 'wr', 'csr']);
/** 乙 固定上限。 */
const CAP: Readonly<Record<string, number>> = { comps: 10, reg: 30, g: 20, gpa: 1.5, champ: 3 };
/** 甲 保底。 */
const FLOOR: Readonly<Record<string, number>> = { comps: 3, reg: 10, g: 5, gpa: 1, champ: 1 };
/** 甲：場均軸的俱樂部最大值只取登錄 ≥ 3 場的成員。 */
const GPA_MAX_MIN_REG = 3;
/** 0 值軸最小畫 6%，只影響圖形。 */
const MIN_DRAW = 0.06;

const num = (s: MemberStats, k: string): number => {
  const v = s[k];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
};

/** 衍生值（同 functions-cp derivedStat 的成員分支）；分母 0 回 null；文件缺該代號回 null（畫面顯示「—」，不顯示 0）。 */
export function memberStat(code: string, s: MemberStats): number | null {
  const reg = num(s, 'reg');
  switch (code) {
    case 'wr':
      return reg > 0 ? Math.round((num(s, 'w') * 100) / reg) : null;
    case 'csr':
      // 零封率：登錄場次中本隊失球 0 的比例。cs 是第三期才加的代號，舊正本沒有時回 null
      if (typeof s.cs !== 'number') return null;
      return reg > 0 ? Math.round((num(s, 'cs') * 100) / reg) : null;
    case 'gpa':
      return reg > 0 ? Math.round((num(s, 'g') * 100) / reg) / 100 : null;
    case 'disc': {
      if (reg <= 0) return null;
      const v = Math.round(100 - (50 * (num(s, 'y') + 3 * num(s, 'r'))) / reg);
      return Math.min(100, Math.max(0, v));
    }
    default:
      return typeof s[code] === 'number' ? num(s, code) : null;
  }
}

/** 俱樂部目前成員（reg ≥ 1）在每一軸的最大值 M。 */
export function clubAxisMax(members: readonly MemberStats[], axes: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const code of axes) {
    let m = 0;
    for (const s of members) {
      if (num(s, 'reg') < 1) continue;
      if (code === 'gpa' && num(s, 'reg') < GPA_MAX_MIN_REG) continue;
      m = Math.max(m, memberStat(code, s) ?? 0);
    }
    out[code] = m;
  }
  return out;
}

/** 單軸 0～1（還沒套最小畫 6%）。 */
export function axisRatio(scale: HexScale, code: string, v: number, clubMax: number): number {
  if (PERCENT_AXES.has(code)) return Math.min(1, Math.max(0, v / 100));
  let den: number;
  if (scale === 'a') den = Math.max(clubMax, FLOOR[code] ?? 1);
  else if (scale === 'b') den = CAP[code] ?? 1;
  else den = clubMax;
  return den > 0 ? Math.min(1, Math.max(0, v / den)) : 0;
}

export interface HexAxisView {
  code: string;
  /** null＝沒有數據（reg 0），軸名照畫、數字顯示「—」。 */
  value: number | null;
  /** 圖上半徑比例（已套最小 6%）；沒有數據為 0。 */
  r: number;
}

/** 六軸一律回傳；reg = 0 時每軸 value 為 null，畫面只畫底網不畫落點（站長 12-07）。 */
export function buildHexAxes(
  s: MemberStats,
  members: readonly MemberStats[],
  scale: HexScale,
  axes: readonly string[],
): HexAxisView[] {
  if (num(s, 'reg') <= 0) return axes.map((code) => ({ code, value: null, r: 0 }));
  const max = clubAxisMax(members, axes);
  return axes.map((code) => {
    // 單軸沒有數據（例如舊正本缺 cs 的零封率）：顯示「—」、落點收在中心，不當 0 畫（Flash 審 F1）。
    const value = memberStat(code, s);
    if (value === null) return { code, value: null, r: 0 };
    return { code, value, r: Math.max(MIN_DRAW, axisRatio(scale, code, value, max[code] ?? 0)) };
  });
}
