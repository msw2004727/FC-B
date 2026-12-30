// 群組系統訊息由伺服器以中文固定句寫入；外語介面只在顯示時換成該語言，資料不變。
// 對不上固定句（含日後新句型）就照原文顯示。
import { lt } from '@/i18n/i18n';

const RULES: readonly [RegExp, (m: RegExpExecArray) => string][] = [
  [/^建立了群組$/, () => lt('建立了群組')],
  [/^群組改名為「(.+)」$/, (m) => lt('群組改名為「{name}」', undefined, { name: m[1]! })],
  [/^加入了 (.+)$/, (m) => lt('加入了 {names}', undefined, { names: m[1]! })],
  [/^(.+) 退出群組，並將群組轉移給新擁有者$/, (m) => lt('{name} 退出群組，並將群組轉移給新擁有者', undefined, { name: m[1]! })],
  [/^(.+) 退出群組$/, (m) => lt('{name} 退出群組', undefined, { name: m[1]! })],
];

export function pmSystemText(raw: string): string {
  for (const [re, make] of RULES) {
    const m = re.exec(raw);
    if (m) return make(m);
  }
  return raw;
}
