// 廣告成效的文字。後台只做繁體中文（R-UI-037），做法同 board-strings.ts：不佔 locales/*.json 與首頁入口。
const STRINGS = {
  asOf: '統計到 {date}',
  funnel: '從進站到開團',
  ofVisit: '占進站',
  'step.visit': '進站',
  'step.login': '登入成功',
  'step.form': '開出表單',
  'step.done': '開團成功',
  compare: '比較廣告',
  'group.creative': '素材',
  'group.wave': '廣告波次',
  'group.source': '平台',
  'col.visit': '進站',
  'col.login': '登入',
  'col.form': '開表單',
  'col.done': '開團',
  rate: '開團成功率',
  best: '最高',
  few: '少於 5',
  other: '其他',
  scope: '只算同一次進站，隔天再回來開團不會算進來。',
  empty: '這段期間沒有人從廣告進站',
  noData: '這段期間沒有資料',
  gaps: '有 {count} 天沒有資料',
  startsOn: '{month} 月 {day} 日開始統計',
  readFailed: '讀取失敗',
  retry: '重試',
} as const;

export type PromoStringKey = keyof typeof STRINGS;

export function promoT(key: PromoStringKey, params?: Record<string, string>): string {
  const raw: string = STRINGS[key];
  return params ? raw.replace(/\{(\w+)\}/g, (m, name: string) => params[name] ?? m) : raw;
}
