/**
 * 廣告網址的 UTM 名稱 → 短代號（隨 create-resume 延後載入）。改名、加素材只改這裡。
 * 代號＝平台＋波次兩位＋素材，例如 m01a；沒登記的一律 other。
 * 規則：
 * - 只看 utm_source／medium／campaign／content 四欄，每欄剛好一個、值完全相符（分大小寫）才有代號；
 * - 缺欄、重複欄、值不同都是 other；只有 utm_term、utm_id 等其他 utm_ 參數也是 other；
 * - 四欄都對時，多了 utm_term、utm_id、fbclid 等其他參數不影響結果；
 * - 完全沒有 utm_ 參數就沒有代號。
 * 改名時新值加在前面、舊值留著；用過的代號不改意思、不刪。這個檔會公開，名稱不寫內部資訊。
 */
const MEDIUM = 'paid_social';
const SOURCES: Record<string, readonly string[]> = { m: ['meta'] };
const WAVES: Record<string, readonly string[]> = { '01': ['tx_v4_host_20261230'] };
const CREATIVES: Record<string, readonly string[]> = { a: ['full486'] };
const OTHER = 'other';

function find(table: Record<string, readonly string[]>, value: string | undefined): string | undefined {
  return Object.keys(table).find((code) => value !== undefined && table[code]!.includes(value));
}

/** 照上面的規則換成代號；沒有 UTM 是 null。 */
export function codeFromUtm(search: string): string | null {
  const params = new URLSearchParams(search);
  if (![...params.keys()].some((key) => key.startsWith('utm_'))) return null;
  const one = (key: string): string | undefined => {
    const values = params.getAll(key);
    return values.length === 1 ? values[0] : undefined;
  };
  const source = find(SOURCES, one('utm_source'));
  const wave = find(WAVES, one('utm_campaign'));
  const creative = find(CREATIVES, one('utm_content'));
  return source && wave && creative && one('utm_medium') === MEDIUM ? source + wave + creative : OTHER;
}

/** 從網址讀回的代號：不在登記表內（或重複）當 other；沒有帶是 null。 */
export function knownCode(values: readonly string[]): string | null {
  if (!values.length) return null;
  const parts = values.length === 1 ? /^([a-z])(\d\d)([a-z])$/.exec(values[0]!) : null;
  return parts && SOURCES[parts[1]!] && WAVES[parts[2]!] && CREATIVES[parts[3]!] ? parts[0] : OTHER;
}
