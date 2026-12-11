// 群組成員氣泡配色（站長 12-11 第三版；色號規劃對齊 backend-plan §8.1）。
// - 色號由伺服器寫在 pmGroups/{gid}.memberColors[uid]，前端只做「色號 → 色值」，不自己分配。
// - 0–23 一般色（24 種，大於群組上限 20）；24–26 coach、27–29 captain、30–32 venue_owner、33–35 admin、36–37 super_admin。
// - 每格是兩端漸層 [淺 a, 淺 b, 深 a, 深 b]；白字對兩端的對比度都 ≥ 4.5:1（見 pm-group-colors.test.ts）。
// - 避開自己的藍綠漸層（#2563eb → #14b8a6）：沒有任何一格以藍或青綠為主色。
// - 舊資料沒有色號時，用 uid 雜湊落到一般色（同一人在同一群組固定，不會每次重畫變色）。

export const PM_GROUP_GENERAL_COLORS = 24;
export const PM_GROUP_ROLE_COLOR_START: Readonly<Record<string, number>> = {
  coach: 24,
  captain: 27,
  venue_owner: 30,
  admin: 33,
  super_admin: 36,
};

/** [淺色 a, 淺色 b, 深色 a, 深色 b] */
export const PM_GROUP_PALETTE: ReadonlyArray<readonly [string, string, string, string]> = [
  ['#b91c1c', '#c2410c', '#9a1a1d', '#a13910'], // 0 紅橙
  ['#c2410c', '#b45309', '#a13910', '#96470d'], // 1 橙琥珀
  ['#a16207', '#4d7c0f', '#86540c', '#416912'], // 2 芥末
  ['#4d7c0f', '#15803d', '#416912', '#136c38'], // 3 草綠
  ['#15803d', '#047857', '#136c38', '#05664d'], // 4 翠綠
  ['#0e7490', '#0369a1', '#0d627c', '#04598a'], // 5 湖水
  ['#4338ca', '#6d28d9', '#3931ab', '#5b24b8'], // 6 靛紫
  ['#7e22ce', '#a21caf', '#691faf', '#871a95'], // 7 紫紅
  ['#a21caf', '#be185d', '#871a95', '#9e1752'], // 8 洋紅
  ['#be185d', '#be123c', '#9e1752', '#9e1237'], // 9 玫瑰
  ['#57534e', '#44403c', '#494746', '#3a3837'], // 10 岩灰
  ['#475569', '#334155', '#3c495c', '#2c394b'], // 11 石板
  ['#be123c', '#c2410c', '#9e1237', '#a13910'], // 12 珊瑚
  ['#b45309', '#be123c', '#96470d', '#9e1237'], // 13 楓紅
  ['#15803d', '#a16207', '#136c38', '#86540c'], // 14 橄欖
  ['#047857', '#4d7c0f', '#05664d', '#416912'], // 15 青檸
  ['#0f766e', '#15803d', '#0e6460', '#136c38'], // 16 松綠
  ['#0369a1', '#4338ca', '#04598a', '#3931ab'], // 17 深海
  ['#6d28d9', '#be185d', '#5b24b8', '#9e1752'], // 18 莓紫
  ['#4338ca', '#a21caf', '#3931ab', '#871a95'], // 19 星夜
  ['#7e22ce', '#be123c', '#691faf', '#9e1237'], // 20 葡萄
  ['#9a3412', '#78350f', '#802e15', '#642f12'], // 21 可可
  ['#1e3a8a', '#4338ca', '#1b3377', '#3931ab'], // 22 海軍
  ['#3f6212', '#0f766e', '#365415', '#0e6460'], // 23 森林
  ['#b45309', '#92400e', '#96470d', '#7a3811'], // 24 coach-1
  ['#92400e', '#78350f', '#7a3811', '#642f12'], // 25 coach-2
  ['#a16207', '#92400e', '#86540c', '#7a3811'], // 26 coach-3
  ['#6d28d9', '#5b21b6', '#5b24b8', '#4d1e9b'], // 27 captain-1
  ['#5b21b6', '#4c1d95', '#4d1e9b', '#401b80'], // 28 captain-2
  ['#7c3aed', '#6d28d9', '#6833c8', '#5b24b8'], // 29 captain-3
  ['#c2410c', '#9a3412', '#a13910', '#802e15'], // 30 venue_owner-1
  ['#9a3412', '#7c2d12', '#802e15', '#682815'], // 31 venue_owner-2
  ['#c2410c', '#7c2d12', '#a13910', '#682815'], // 32 venue_owner-3
  ['#0369a1', '#075985', '#04598a', '#084c73'], // 33 admin-1
  ['#075985', '#0c4a6e', '#084c73', '#0c4060'], // 34 admin-2
  ['#0e7490', '#075985', '#0d627c', '#084c73'], // 35 admin-3
  ['#b91c1c', '#991b1b', '#9a1a1d', '#7f191c'], // 36 super_admin-1
  ['#991b1b', '#7f1d1d', '#7f191c', '#6a1b1e'], // 37 super_admin-2
];

function hashIndex(uid: string): number {
  let h = 0;
  for (let i = 0; i < uid.length; i += 1) h = (h * 31 + uid.charCodeAt(i)) >>> 0;
  return h % PM_GROUP_GENERAL_COLORS;
}

/** 色號：伺服器給的優先；沒有或超出範圍時用 uid 雜湊落到一般色。 */
export function pmGroupColorIndex(uid: string, memberColors?: Readonly<Record<string, number>> | null): number {
  const n = memberColors?.[uid];
  if (typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < PM_GROUP_PALETTE.length) return n;
  return hashIndex(uid);
}

/** 氣泡用 CSS 變數（淺深主題由 pm-group.css 切換）。 */
export function pmGroupColorStyle(index: number): Record<string, string> {
  const c = PM_GROUP_PALETTE[index] ?? PM_GROUP_PALETTE[0]!;
  return { '--pmg-a': c[0], '--pmg-b': c[1], '--pmg-a-dk': c[2], '--pmg-b-dk': c[3] };
}
