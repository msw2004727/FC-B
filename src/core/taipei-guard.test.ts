import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// T-054c §2.1／§2.2：包含 C2／C3、列明不必修改的消費端及共用 event-time。
// 這是原始碼 token 守門，連註解／字串也掃描；不涵蓋別名、動態屬性或 Intl／toLocale*。
const GUARDED_FILES = [
  'src/core/event-time.ts',
  'src/features/events/data/terminal.ts',
  'src/features/home/data/next-activity.ts',
  'src/features/events/data/event-lifecycle.ts',
  'src/features/events/data/signup-restrictions.ts',
  'src/features/events/data/signup.ts',
  'src/features/clubs/data/team-detail-model.ts',
  'src/features/clubs/components/legacy/TeamDetailV2Panels.tsx',
  'src/features/profile/data/activity-records.ts',
  'src/features/events/data/event-calendar.ts',
  'src/features/events/data/event-comments.ts',
  'src/features/checkin/data/scan-events.ts',
  'src/features/clubs/components/legacy/TeamDetailWeekStrip.tsx',
  'src/features/events/data/attendance-settle.ts',
  'src/features/home/components/legacy/HomeNextActivity.tsx',
  'src/features/events/data/calendar-model.ts',
  'src/features/events/components/legacy/ActivityCalendar.tsx',
  'src/features/events/components/legacy/use-calendar-nav.ts',
  'src/features/events/pages/ActivitiesPage.tsx',
  'src/features/events/data/my-activities-model.ts',
  'src/features/events/data/signup-state.ts',
  'src/features/events/components/legacy/use-cancel-registration.tsx',
  'src/features/events/components/legacy/EventDetailMainView.tsx',
  'src/features/events/data/presentation.ts',
  'src/features/events/data/use-events.ts',
  'src/features/home/data/sport-rows.ts',
  'src/features/checkin/ScanSession.tsx',
  'src/features/events/pages/EventDetailPage.tsx',
  'src/features/events/data/detail-model.ts',
  'src/features/events/components/legacy/event-lifecycle-action.ts',
  // 2026-11-16 日誌中心時間區間（顧問 §3.196 硬條件 6）：只用 UTC 欄位＋固定 +8 小時。
  'src/features/logs/data/log-range.ts',
] as const;

type GuardedFile = (typeof GUARDED_FILES)[number];

interface AllowedLine {
  file: GuardedFile;
  line: number;
  source: string;
  reason: string;
}

// 固定檔案＋行號＋完整行文字；不能以整檔、函式名或任意子字串豁免。
// 薄包裝也記錄在此，但它們沒有違規 token，不會擴大本地日期操作的豁免範圍。
const ALLOWED_LINES: readonly AllowedLine[] = [
  {
    file: 'src/features/events/data/detail-model.ts',
    // 測試同步更新（2026-11-12）：detail-model.ts 新增 actualConfirmedCount，該行由 152 移到 184。
    line: 184,
    source: "const endMs = Date.parse(`${year}-${month}-${day}T${endHour}:${endMinute}:00+08:00`);",
    reason: '模板字串帶明確 +08:00 偏移，結果是台北絕對時間，不是本地解析（顧問 10-31 裁定保留）。',
  },
  {
    file: 'src/features/events/data/signup-restrictions.ts',
    // 測試同步更新（2026-12-15）：3b i18n 第 3 批 signup-restrictions 性別／年齡文字多收選填 ft，以下五行各下移 12 行。
    line: 113,
    source: "const date = new Date(year, month - 1, day);",
    reason: '生日日曆 Q-11：只以生日年月日建構日曆值，保留既有日期合法性驗證。',
  },
  {
    file: 'src/features/events/data/signup-restrictions.ts',
    line: 114,
    source: "if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;",
    reason: '生日日曆 Q-11：生日欄位往返驗證，拒絕不存在的日期。',
  },
  {
    file: 'src/features/events/data/signup-restrictions.ts',
    line: 123,
    source: "let age = ref.year - birthday.getFullYear();",
    reason: '生日日曆 Q-11：讀取生日年份與台北基準年份比較；生日不是瞬間。',
  },
  {
    file: 'src/features/events/data/signup-restrictions.ts',
    line: 124,
    source: "if (ref.month < birthday.getMonth() + 1",
    reason: '生日日曆 Q-11：讀取生日月份；基準月份已由 taipeiParts 取得。',
  },
  {
    file: 'src/features/events/data/signup-restrictions.ts',
    line: 125,
    source: "|| (ref.month === birthday.getMonth() + 1 && ref.day < birthday.getDate())) {",
    reason: '生日日曆 Q-11：比較生日月日是否已到；基準月日已由 taipeiParts 取得。',
  },
  {
    file: 'src/features/profile/data/activity-records.ts',
    line: 461,
    source: "date.getFullYear() +",
    reason: 'D 類格式化：出席摘要 updatedAt 的裝置本地年份顯示，不解析活動日期。',
  },
  {
    file: 'src/features/profile/data/activity-records.ts',
    line: 462,
    source: "'/' + pad(date.getMonth() + 1) +",
    reason: 'D 類格式化：出席摘要 updatedAt 的裝置本地月份顯示。',
  },
  {
    file: 'src/features/profile/data/activity-records.ts',
    line: 463,
    source: "'/' + pad(date.getDate()) +",
    reason: 'D 類格式化：出席摘要 updatedAt 的裝置本地日期顯示。',
  },
  {
    file: 'src/features/profile/data/activity-records.ts',
    line: 464,
    source: "' ' + pad(date.getHours()) +",
    reason: 'D 類格式化：出席摘要 updatedAt 的裝置本地小時顯示。',
  },
  {
    file: 'src/features/profile/data/activity-records.ts',
    line: 465,
    source: "':' + pad(date.getMinutes())",
    reason: 'D 類格式化：出席摘要 updatedAt 的裝置本地分鐘顯示。',
  },
  {
    file: 'src/features/events/data/event-comments.ts',
    line: 94,
    source: "return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;",
    reason: 'D 類格式化：留言的絕對時間沿用裝置時區顯示，不參與活動結束判斷。',
  },
  {
    file: 'src/features/events/data/calendar-model.ts',
    // 測試同步更新（2026-12-24 英文介面補翻譯）：新增 import，行號順移。
    line: 75,
    source: "return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;",
    reason: '純日曆算術：將月格或月份算術產生的日曆 Date 轉成日期鍵；瞬間另用 formatTaipei。',
  },
  {
    file: 'src/features/events/data/calendar-model.ts',
    // 測試同步更新（2026-12-24 英文介面補翻譯）：新增 import，行號順移。
    line: 86,
    source: "return monthKeyFromDate(new Date(year, month - 1 + delta, 1));",
    reason: '純日曆算術：月份鍵加減與跨年進位，不與現在瞬間比較。',
  },
  {
    file: 'src/features/events/data/calendar-model.ts',
    // 測試同步更新（2026-12-24 英文介面補翻譯）：新增 import，行號順移。
    line: 93,
    source: "return MONTH_FORMATTER.format(new Date(year, month - 1, 1));",
    reason: '純日曆算術／格式化：以月份鍵產生日曆值，交給 MONTH_FORMATTER 顯示月份。',
  },
  {
    file: 'src/features/events/data/calendar-model.ts',
    // 測試同步更新（2026-12-24 英文介面補翻譯）：新增 import，行號順移。
    line: 110,
    source: "const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7;",
    reason: '純日曆算術：取得月初星期以排列月曆格。',
  },
  {
    file: 'src/features/events/data/calendar-model.ts',
    // 測試同步更新（2026-12-24 英文介面補翻譯）：新增 import，行號順移。
    line: 111,
    source: "const daysInMonth = new Date(year, month + 1, 0).getDate();",
    reason: '純日曆算術：取得當月天數。',
  },
  {
    file: 'src/features/events/data/calendar-model.ts',
    // 測試同步更新（2026-12-24 英文介面補翻譯）：新增 import，行號順移。
    line: 123,
    source: "const date = new Date(year, month - 1, offset + 1);",
    reason: '純日曆算術：依月格偏移產生日曆日期，今天／過去旗標另用台北日期鍵。',
  },
  {
    file: 'src/features/events/data/calendar-model.ts',
    // 測試同步更新（2026-12-24 英文介面補翻譯）：新增 import，行號順移。
    line: 128,
    source: "day: date.getDate(),",
    reason: '純日曆算術：讀取月格日曆日期的日欄位。',
  },
  {
    file: 'src/features/events/data/calendar-model.ts',
    // 測試同步更新（2026-12-24 英文介面補翻譯）：新增 import，行號順移。
    line: 141,
    source: "const start = new Date(year, month - 1, 1).getTime();",
    reason: '純日曆算術：月份分組下界，僅與同樣從年月日建構的日曆值比較。',
  },
  {
    file: 'src/features/events/data/calendar-model.ts',
    // 測試同步更新（2026-12-24 英文介面補翻譯）：新增 import，行號順移。
    line: 142,
    source: "const end = new Date(year, month, 1).getTime();",
    reason: '純日曆算術：月份分組上界，僅與同樣從年月日建構的日曆值比較。',
  },
  {
    file: 'src/features/events/data/calendar-model.ts',
    // 測試同步更新（2026-12-24 英文介面補翻譯）：新增 import，行號順移。
    line: 148,
    source: "const time = new Date(y, m - 1, d).getTime();",
    reason: '純日曆算術：日期鍵轉日曆值以判斷所屬月份，不與活動瞬間或現在比較。',
  },
  {
    file: 'src/features/events/pages/ActivitiesPage.tsx',
    // 測試同步更新（2026-11-13）：ActivitiesPage 新增篩選列黏頂量測，該行由 642 移到 658。
    // 測試同步更新（2026-11-13 頂部 C 方案）：新增兩行 import、刪一行常數、頁籤捲動 effect 14 行，658 移到 673。
    // 測試同步更新（2026-11-16 活動分類）：新增分類頁籤型別與篩選共 5 行，673 移到 678。
    // 測試同步更新（2026-12-01 開團轉圈）：ActivitiesPage 開團鈕 busy 狀態多 2 行，678 移到 680。
    // 測試同步更新（2026-12-24 英文介面補翻譯）：新增 import，行號順移。
    // 測試同步更新（2026-12-29 缺檔等重載）：開團表單下載改用共用函式，該行往上移 4 行。
    line: 677,
    source: "const dateObj = new Date(y, m - 1, day);",
    reason: '純日曆算術：由活動日期的年月日建構日曆值，只供星期標籤。',
  },
  {
    file: 'src/features/events/pages/ActivitiesPage.tsx',
    // 測試同步更新（2026-11-13）：同上，643 移到 659。
    // 測試同步更新（2026-11-13 頂部 C 方案）：659 移到 674。
    // 測試同步更新（2026-11-16 活動分類）：674 移到 679。
    // 測試同步更新（2026-12-01 開團轉圈）：679 移到 681。
    // 測試同步更新（2026-12-24 英文介面補翻譯）：新增 import，行號順移。
    // 測試同步更新（2026-12-29 缺檔等重載）：開團表單下載改用共用函式，該行往上移 4 行。
    line: 678,
    source: "const dayName = DAY_NAMES[dateObj.getDay()] ?? '日';",
    reason: '純日曆算術：讀取活動日期的星期；今天判斷另用台北欄位。',
  },
  {
    file: 'src/features/events/data/terminal.ts',
    line: 23,
    source: "return parseEventRangeMs(value);",
    reason: '薄包裝 Q-1：parseEventDateRange 單行委派 parseEventRangeMs；不豁免本地 getter 或建構。',
  },
  {
    file: 'src/features/home/data/next-activity.ts',
    line: 77,
    source: "return parseEventRangeMs(value);",
    reason: '薄包裝 Q-1：parseEventDateRange 單行委派 parseEventRangeMs；不豁免本地 getter 或建構。',
  },
];

interface LocalDateUse {
  line: number;
  source: string;
  token: string;
}

function skipQuoted(source: string, i: number): number {
  const quote = source[i] ?? '';
  i += 1;
  while (i < source.length) {
    if (source[i] === '\\') {
      i += 2;
      continue;
    }
    if (source[i] === quote) return i + 1;
    if (source[i] === '\n') return i;
    i += 1;
  }
  return i;
}

function skipTemplate(source: string, i: number): number {
  i += 1;
  while (i < source.length) {
    if (source[i] === '\\') {
      i += 2;
      continue;
    }
    if (source[i] === '`') return i + 1;
    if (source[i] === '$' && source[i + 1] === '{') {
      i = skipBraceExpr(source, i + 1);
      continue;
    }
    i += 1;
  }
  return i;
}

function skipBraceExpr(source: string, braceIndex: number): number {
  let i = braceIndex + 1;
  let brace = 1;
  while (i < source.length && brace > 0) {
    const ch = source[i] ?? '';
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i = Math.min(source.length, i + 2);
      continue;
    }
    if (ch === "'" || ch === '"') {
      i = skipQuoted(source, i);
      continue;
    }
    if (ch === '`') {
      i = skipTemplate(source, i);
      continue;
    }
    if (ch === '{') brace += 1;
    else if (ch === '}') brace -= 1;
    i += 1;
  }
  return i;
}

/** `new Date(` 參數頂層（括號／方括／大括深度皆回到呼叫本身）出現逗號或字串／模板字面量。 */
function dateCallViolates(source: string, openParen: number, kind: 'new' | 'parse'): boolean {
  let i = openParen + 1;
  let paren = 1;
  let bracket = 0;
  let brace = 0;
  let topComma = false;
  let topLiteral = false;
  const atTop = (): boolean => paren === 1 && bracket === 0 && brace === 0;

  while (i < source.length && paren > 0) {
    const ch = source[i] ?? '';
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i = Math.min(source.length, i + 2);
      continue;
    }
    if (ch === "'" || ch === '"') {
      if (atTop()) topLiteral = true;
      i = skipQuoted(source, i);
      continue;
    }
    if (ch === '`') {
      if (atTop()) topLiteral = true;
      i = skipTemplate(source, i);
      continue;
    }
    if (ch === '(') {
      paren += 1;
      i += 1;
      continue;
    }
    if (ch === ')') {
      paren -= 1;
      i += 1;
      continue;
    }
    if (ch === '[') {
      bracket += 1;
      i += 1;
      continue;
    }
    if (ch === ']') {
      if (bracket > 0) bracket -= 1;
      i += 1;
      continue;
    }
    if (ch === '{') {
      brace += 1;
      i += 1;
      continue;
    }
    if (ch === '}') {
      if (brace > 0) brace -= 1;
      i += 1;
      continue;
    }
    if (ch === ',' && atTop()) topComma = true;
    i += 1;
  }

  return topLiteral || (kind === 'new' && topComma);
}

/** 純掃描函式：不讀檔、不套允許清單，可直接以違規字串驗證。連註解與字串一併掃描。 */
export function findLocalDateUses(source: string): LocalDateUse[] {
  const lines = source.split(/\r?\n/);
  const hits: Array<LocalDateUse & { index: number }> = [];
  const push = (index: number, token: string): void => {
    const line = source.slice(0, index).split('\n').length;
    hits.push({ index, line, source: (lines[line - 1] ?? '').trim(), token });
  };

  const getter = /\.(?:getHours|getMinutes|getFullYear|getMonth|getDate|getDay)\s*\(/g;
  for (const match of source.matchAll(getter)) {
    push(match.index ?? 0, match[0]);
  }

  const calls = /\b(?:new\s+Date|Date\.parse)\s*\(/g;
  for (const match of source.matchAll(calls)) {
    const token = match[0];
    const openParen = (match.index ?? 0) + token.length - 1;
    const kind = token.includes('parse') ? 'parse' : 'new';
    if (dateCallViolates(source, openParen, kind)) push(match.index ?? 0, token);
  }

  hits.sort((a, b) => a.index - b.index);
  return hits.map(({ line, source: lineSource, token }) => ({ line, source: lineSource, token }));
}

/** 讀檔由呼叫端負責；本函式對新增或改寫的本地日期操作直接報錯。 */
export function assertTaipeiSource(file: string, source: string, allowed: readonly AllowedLine[] = []): void {
  const violations = findLocalDateUses(source).filter((hit) => !allowed.some((entry) => (
    entry.file === file && entry.line === hit.line && entry.source === hit.source
  )));
  if (violations.length > 0) {
    throw new Error(violations.map((hit) => (
      file + ':' + hit.line + ': ' + hit.source
    )).join('\n'));
  }
}

const ROOT = resolve(__dirname, '../..');
const readSource = (file: string): string => readFileSync(resolve(ROOT, file), 'utf8');

describe('T-054c 台北時間靜態守門', () => {
  it.each(GUARDED_FILES)('S1 %s 不得新增本地日期讀回／建構', (file) => {
    expect(() => assertTaipeiSource(file, readSource(file), ALLOWED_LINES)).not.toThrow();
  });

  it.each(ALLOWED_LINES)('S2 $file:$line 允許行必須存在且有理由', (entry) => {
    expect(entry.reason.trim().length).toBeGreaterThan(0);
    expect(GUARDED_FILES).toContain(entry.file);
    const lines = readSource(entry.file).split(/\r?\n/);
    expect(lines[entry.line - 1]?.trim()).toBe(entry.source);
  });

  it.each(ALLOWED_LINES.filter((entry) => entry.reason.startsWith('薄包裝')))(
    'S2 $file 的 parseEventDateRange 維持單行委派',
    (entry) => {
      expect(readSource(entry.file)).toContain(
        'export function parseEventDateRange(value: unknown): DateRange | null {\n'
        + '  ' + entry.source + '\n}',
      );
    },
  );

  it('S3 元測試：getHours() 違規字串必須讓相同守門函式拋錯', () => {
    const source = 'const targetA = evtA.getHours();';
    expect(() => assertTaipeiSource('src/core/event-time.ts', source, ALLOWED_LINES))
      .toThrow('src/core/event-time.ts:1: ' + source);
  });

  it.each([
    'evtA.getMinutes()',
    'evtA.getFullYear()',
    'evtA.getMonth()',
    'evtA.getDate()',
    'evtA.getDay()',
    'new Date(targetA, 0, 1)',
    'new Date(2026, 0, 1)',
    'evtA.getHours ( )',
    'new Date(\n  targetA, 0, 1)',
    'new Date(getY(x), 1)',
    "new Date('2026/10/19')",
    'Date.parse(`${d} ${t}`)',
  ])('S3 元測試：攔下 %s', (source) => {
    expect(() => assertTaipeiSource('src/core/event-time.ts', source, ALLOWED_LINES)).toThrow();
  });

  it('S3 元測試：絕對毫秒建構及 UTC getter 可通過', () => {
    expect(() => assertTaipeiSource('src/core/event-time.ts', 'new Date(targetA).getUTCHours()'))
      .not.toThrow();
  });

  it('S3 元測試：單參數、巢狀括號與識別字不誤報', () => {
    const source = [
      'new Date()',
      'new Date(targetA)',
      'new Date(getY(x))',
      'new Date(Date.UTC(year, month, 0))',
      'Date.parse(targetA)',
      'new Date(foo(\'2026/10/19\'))',
      'new Date(endMs < Date.parse(start) ? endMs + 1 : endMs)',
    ].join('\n');
    expect(() => assertTaipeiSource('src/core/event-time.ts', source, ALLOWED_LINES)).not.toThrow();
  });
});
