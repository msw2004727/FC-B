// 錯誤紀錄寫進資料庫前的遮蔽。
//
// 由 `data/firebase.ts` 轉出，和它打包在同一個檔：上報本來就要靠那個檔才能寫，
// 所以不占首頁入口，也不會多一個可能載不到的檔。只有 error-report.ts 在寫入前使用。
// 本檔不得 import 任何模組，也不得留住傳進來的文字。

const TEXT_LIMIT = 1500;

export interface ScrubbedReport {
  errorMessage: string;
  errorStack: string;
  page: string;
  url: string;
  hash: string;
}

/** LINE 開頁會把 access_token 等憑證放在網址片段／參數；廣告參數（utm_*、fbclid、gclid、fcbAd）也不留。只留鍵名，值一律遮掉。 */
const SECRET_WORDS = 'token|code|state|secret|challenge|client_id|password|key|handoff|clid|fcbad';
/** 網址列的參數名：含有就算；文字裡的參數名：要以這些字結尾（utm_ 開頭的整組都算），免得一般文字被遮太多。 */
const SECRET_PARAM_RE = new RegExp(`${SECRET_WORDS}|utm_`, 'i');
const SECRET_KEY_RE = new RegExp(`(?:${SECRET_WORDS})$|utm_`, 'i');
/** 參數名的邊界：編碼過（可多重）的 ? & # ; =、`"鍵": ` 的引號到冒號、其他符號。 */
const MARK_RE = /%(?:25)*(?:2[36]|3[BDF])|\\{0,31}["']\s*:\s*|:\s*|[^\w.%-]/gi;
const JWT_RE = /eyJ[\w-]{8,}\.[\w.-]+/g;

/** 還原參數名裡編碼過（可多重）的字元。 */
function decodeKey(key: string): string {
  return key.replace(/%(?:25)*([\da-f]{2})/gi, (_all, hex: string) => safeDecode(`%${hex}`));
}

function isSecretKey(key: string, pattern: RegExp = SECRET_KEY_RE): boolean {
  return pattern.test(key) || pattern.test(decodeKey(key));
}

/** 引號包住的值到哪裡；open＝開頭的引號，JSON 裡的 JSON 會帶反斜線。 */
function quotedEnd(text: string, from: number, open: string): number {
  const size = open.length;
  for (let slashes = 0; from < text.length; from += 1) {
    if (text[from] === '\\') slashes += 1;
    else if (text[from] === open[size - 1] && slashes % (2 * size) === size - 1) return from - size + 1;
    else slashes = 0;
  }
  return from;
}

/**
 * 沒有引號的值到哪裡。param＝網址參數：括號、單引號、分號可能是值的一部分，後面接著一般文字或下一個參數才算結束；
 * 否則是物件、陣列（含巢狀）或數字、布林、null。
 */
function valueEnd(text: string, from: number, param: boolean): number {
  const stop = param ? /[()';&#\s"<>]/g : /[[{]/.test(text[from]!) ? /\\{0,31}["']|[[\]{}]/g : /[,}\]\s]/g;
  const closing = /[)'\]}]{1,9}(?::\d|[.,:!?]*(?:\s|$))|;(?:[\w.%-]*=|\s|$)/y;
  let depth = 0;
  stop.lastIndex = from;
  for (let m; (m = stop.exec(text));) {
    const [mark] = m;
    closing.lastIndex = m.index;
    if (/[([{]/.test(mark)) depth += 1;
    else if (depth && /[)\]}]/.test(mark)) {
      if (!(depth -= 1) && !param) return stop.lastIndex;
    } else if (depth && !param) stop.lastIndex = quotedEnd(text, stop.lastIndex, mark) + mark.length;
    else if (!param || !/[)';]/.test(mark) || (!depth && closing.test(text))) return m.index;
  }
  return text.length;
}

/**
 * 文字裡像上面那些參數的值都遮掉（errorMessage／errorStack 用），不管是網址參數或物件的鍵；JWT 形狀的字串也遮。
 * 由左到右只掃一次：錯誤訊息可能很長，不用會重複回頭比對的寫法。
 */
export function scrubSecrets(text: string): string {
  let out = '';
  let last = 0;
  let start = 0;
  // MARK_RE 找到底會自己歸零，不必先重設。
  for (let m; (m = MARK_RE.exec(text));) {
    const [mark] = m;
    const before = text[start - 1] ?? ' ';
    const key = text.slice(start, m.index);
    const param = /=|D$/i.test(mark);
    let from = MARK_RE.lastIndex;
    start = from;
    // 網址參數名前面是斜線或逗號（路徑、列舉）的不算；沒加引號的 `鍵: 值` 只認廣告參數（utm_、clid、fcbAd），`code: 500` 這類是一般訊息。
    if (isSecretKey(key) && (param ? !/[/,]/.test(before) : /:/.test(mark) && (mark[0] !== ':' || /utm_|clid|ad$/i.test(key)))) {
      const [open] = /^\\{0,31}["']/.exec(text.slice(from, from + 32)) || [];
      let end = from;
      // 網址裡的單引號是值的一部分，不當成一對引號。
      if (open && (!param || (/["\s(]/.test(before + open) && /[\w%]/.test(text[from + open.length]!)))) end = quotedEnd(text, from += open.length, open);
      else if (!param || /[[{]/.test(text[from]!)) end = valueEnd(text, from, false);
      // 網址參數的值可能只是以引號或括號開頭，後面還有。
      if (param) end = valueEnd(text, end, true);
      out += `${text.slice(last, from)}***`;
      // start 留在值的開頭：不合格式的「鍵:值:值」裡，值也可能是下一個鍵。
      start = from;
      last = MARK_RE.lastIndex = end;
    }
  }
  return (out + text.slice(last)).replace(JWT_RE, '***');
}

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function redactPairs(raw: string, mask: (key: string) => boolean): string {
  return raw.split(/([&;])/).map((pair) => {
    const eq = pair.indexOf('=');
    if (eq < 0) return pair;
    const key = pair.slice(0, eq);
    const value = safeDecode(pair.slice(eq + 1));
    // 值裡夾帶編碼過的網址（next=…%3Fcode%3D…）也算。
    return mask(key) || scrubSecrets(value) !== value ? `${key}=***` : pair;
  }).join('');
}

/** B 不用片段路由：有 key=value 的片段全部遮值；沒有 = 的只留短錨點，其餘整段遮掉。 */
export function redactHash(hash: string): string {
  if (!hash.includes('=')) return /^#?[\w-]{0,40}$/.test(hash) ? hash : '#***';
  return '#' + redactPairs(hash.replace(/^#/, ''), () => true);
}

export function redactUrl(href: string): string {
  const hashAt = href.indexOf('#');
  const base = hashAt < 0 ? href : href.slice(0, hashAt);
  const hash = hashAt < 0 ? '' : redactHash(href.slice(hashAt));
  const queryAt = base.indexOf('?');
  if (queryAt < 0) return base + hash;
  return base.slice(0, queryAt + 1)
    + redactPairs(base.slice(queryAt + 1), (key) => isSecretKey(key, SECRET_PARAM_RE)) + hash;
}

function readLocation(): { page: string; url: string; hash: string } {
  try {
    return {
      page: location.pathname || '',
      url: scrubSecrets(redactUrl(location.href || '')),
      hash: scrubSecrets(redactHash(location.hash || '')),
    };
  } catch {
    return { page: '', url: '', hash: '' };
  }
}

/**
 * 一筆紀錄要寫進資料庫的文字與網址：先遮再截斷，順序不能對調。
 * 訊息也截斷：JSON.stringify 的錯誤物件可能很大（Firestore 文件上限 1MB），也避免夾帶過多內容（Opus 審 P2）
 */
export function scrubReport(message: string, stack: string): ScrubbedReport {
  // iOS 內嵌 script 的 stack 會帶整個頁面網址（含 LINE 憑證）；非 Error 的 rejection 也可能夾帶。
  return {
    errorMessage: scrubSecrets(message).slice(0, TEXT_LIMIT),
    errorStack: scrubSecrets(stack).slice(0, TEXT_LIMIT),
    ...readLocation(),
  };
}
