// 好友／關注截圖台的記憶體資料（只給本機截圖，不參與正式 build）。全是假人、假 UID。
export const ME = 'U' + '0a'.repeat(16);
const uid = (c: string): string => 'U' + c.repeat(32);

export const P = {
  ming: uid('1'),
  betty: uid('2'),
  mei: uid('3'),
  coach: uid('4'),
  out: uid('5'),
  rain: uid('6'),
  stranger: uid('7'),
  hank: uid('8'),
  yuki: uid('9'),
  ann: uid('b'),
  kai: uid('c'),
  joe: uid('d'),
  tina: uid('e'),
  lee: uid('f'),
  longName: uid('0'),
  // 已移除的帳號：名單裡還有、users 文件已不存在（名片顯示「已停用」）。
  gone: uid('a'),
} as const;

const NAMES: Record<string, { n: string; role?: string }> = {
  [P.ming]: { n: '阿明' },
  [P.betty]: { n: 'Betty Chen' },
  [P.mei]: { n: '小美' },
  [P.coach]: { n: '陳教練', role: 'coach' },
  [P.out]: { n: '王大同' },
  [P.rain]: { n: '林小雨', role: 'coach' }, // 12-11：「其他」頁籤的層級底色截圖用
  [P.stranger]: { n: '路人甲' },
  [P.hank]: { n: '黃志豪', role: 'captain' },
  [P.yuki]: { n: 'Yuki' },
  [P.ann]: { n: '安安' },
  [P.kai]: { n: '凱文', role: 'venue_owner' },
  [P.joe]: { n: '周杰' },
  [P.tina]: { n: 'Tina' },
  [P.lee]: { n: '李大華' },
  [P.longName]: { n: '羽球打到天亮的阿哲同學' },
};
export const nameOf = (id: string): string => NAMES[id]?.n ?? '會員';

const NOW = Date.now();
const DAY = 86_400_000;

export const DB: Record<string, Record<string, unknown>> = {};

/** 假的「參與活動雜湊串」：第 from～to-1 場，每場 6 字元。 */
function fakeCo(from: number, to: number): string {
  let s = '';
  for (let k = from; k < to; k += 1) s += 'h' + String(k).padStart(5, '0');
  return s;
}

export function seed(scene: string): void {
  const entries: Record<string, Record<string, unknown>> = {
    [P.ming]: { f: true, fr: true, n: '阿明', fAt: NOW - 30 * DAY, frAt: NOW - 30 * DAY },
    [P.betty]: { f: false, fr: true, n: 'Betty Chen', frAt: NOW - 9 * DAY },
    [P.mei]: { f: true, fr: false, n: '小美', fAt: NOW - 5 * DAY },
    [P.coach]: { f: true, fr: false, n: '陳教練', fAt: NOW - 3 * DAY },
    [P.out]: { f: true, fr: false, n: '王大同', fAt: NOW - DAY },
    [P.hank]: { f: true, fr: true, n: '黃志豪' },
    [P.yuki]: { f: true, fr: false, n: 'Yuki', m: true },
    [P.ann]: { f: false, fr: true, n: '安安' },
    [P.kai]: { f: true, fr: false, n: '凱文' },
    [P.joe]: { f: true, fr: true, n: '周杰' },
    [P.tina]: { f: true, fr: false, n: 'Tina' },
    [P.lee]: { f: false, fr: true, n: '李大華' },
    [P.longName]: { f: true, fr: true, n: '羽球打到天亮的阿哲同學' },
    [P.gone]: { f: true, fr: false, n: '舊暱稱' },
  };
  if (scene === 'empty') {
    DB[`socialGraph/${ME}`] = { entries: {}, pendingOut: {}, pendingIn: {}, counts: { following: 0, friends: 0 }, prefs: {} };
  } else {
    DB[`socialGraph/${ME}`] = {
      entries,
      pendingOut: { [P.out]: { at: NOW - DAY, exp: NOW + 13 * DAY } },
      pendingIn: { [P.rain]: { at: NOW - 2 * 3600_000, exp: NOW + 14 * DAY, n: '林小雨' } },
      counts: { following: 9, friends: 7 },
      prefs: scene === 'open-off' ? { openNotify: false } : {},
    };
  }
  DB[`socialGraph/${ME}/meta/avatars`] = {};
  Object.entries(NAMES).forEach(([id, v], i) => {
    DB[`users/${id}`] = { uid: id, name: v.n, displayName: v.n, role: v.role ?? 'user', exp: 1200 + i * 37, gender: '' };
    DB[`userAttendanceStats/${id}`] = {
      expectedCount: 6 + ((i * 7) % 30),
      attendedCount: 5 + ((i * 5) % 26),
      completedCount: 4 + ((i * 3) % 20),
      // 「一起參與」假雜湊串：和我重疊的場數隨 i 變化；黃志豪模擬「還沒重算」（沒有欄位）、阿哲模擬超過 500 場被截斷。
      ...(id === P.hank ? {} : { coEvents: fakeCo(i * 3, i * 3 + 6 + ((i * 7) % 30)), coEventsCapped: id === P.longName }),
    };
  });
  DB[`userAttendanceStats/${ME}`] = { expectedCount: 48, attendedCount: 44, completedCount: 40, coEvents: fakeCo(0, 48) };
  DB[`users/${ME}`] = { uid: ME, name: '我自己', displayName: '我自己', role: 'user', gender: '男', birthday: '1990/01/01', region: '台北市', sports: '羽球' };
}

export function relationEntry(peer: string): Record<string, unknown> | null {
  const g = DB[`socialGraph/${ME}`] as { entries: Record<string, Record<string, unknown>> };
  return g.entries[peer] ?? null;
}
