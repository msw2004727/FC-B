// 賽事數據「?」說明（站長 12-07）：每個數據的取得依據與公式。文字在 clubs 字典 compStats.help.*（七語系）。
// body 一行一句（以 \n 分行）；有公式的另放 formula，畫面用灰底框顯示。

/** 有公式框的代號。 */
const HAS_FORMULA = new Set(['gpa', 'disc', 'wr', 'csr']);

export interface CompStatHelpKeys {
  titleKey: string;
  formulaKey?: string;
  bodyKey: string;
}

/** 'hex'＝標題旁的說明（六邊形怎麼畫）；其他為軸代號。沒有說明的代號回 null（不出按鈕）。 */
export function compStatHelpKeys(code: string): CompStatHelpKeys | null {
  if (code === 'hex') return { titleKey: 'clubs.compStats.title', bodyKey: 'clubs.compStats.help.hex.body' };
  if (!['reg', 'g', 'gpa', 'disc', 'wr', 'csr', 'comps'].includes(code)) return null;
  return {
    titleKey: `clubs.compStats.stat.${code}`,
    ...(HAS_FORMULA.has(code) ? { formulaKey: `clubs.compStats.help.${code}.formula` } : {}),
    bodyKey: `clubs.compStats.help.${code}.body`,
  };
}
