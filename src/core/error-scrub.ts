// 錯誤紀錄寫進資料庫前的遮蔽。
//
// 由 `data/firebase.ts` 轉出，和它打包在同一個檔：上報本來就要靠那個檔才能寫，
// 所以不占首頁入口，也不會多一個可能載不到的檔。只有 error-report.ts 在寫入前使用。
// 本檔不得 import 任何模組，也不得留住傳進來的文字。

const TEXT_LIMIT = 1500;

export interface ScrubbedReport {
  errorCode: string;
  errorMessage: string;
  errorStack: string;
  page: string;
  url: string;
  hash: string;
}

/** 上報時原文最多留這麼長（error-report.ts 的 RAW_LIMIT）；到這個長度代表尾巴被切過。 */
const CUT_AT = 20_000;
/** 一段文字裡找值的結尾最多看這麼多字；超過就把後面全部遮掉，不會越來越慢。 */
const SCAN_LIMIT = 200_000;

/** LINE 開頁會把 access_token 等憑證放在網址片段／參數；廣告參數（utm_*、fbclid、gclid、fcbAd）與邀請（sgi）也不留。只留鍵名，值一律遮掉。 */
const STRONG_WORDS = 'token|secret|password|handoff|clid|fcbad|sgi';
const SECRET_WORDS = `${STRONG_WORDS}|code|state|challenge|client_id|key`;
/** 網址列的參數名：含有就算；文字裡的參數名：要以這些字結尾（utm_ 開頭的整組都算），免得一般文字被遮太多。 */
const SECRET_PARAM_RE = new RegExp(`${SECRET_WORDS}|utm_`, 'i');
const SECRET_KEY_RE = new RegExp(`(?:${SECRET_WORDS})$|utm_`, 'i');
const STRONG_KEY_RE = new RegExp(`(?:${STRONG_WORDS})$|utm_`, 'i');
/** 參數名的邊界：編碼過（可多重）的 ? & # ; = 與 `"鍵":`、`"鍵": ` 的引號到冒號、其他符號。 */
const MARK_RE = /%(?:25)*(?:2[36]|3[BDF]|(?:(?:5C%(?:25)*){0,31}2[27]%(?:25)*)?3A)|\\{0,31}["']\s*:\s*|:\s*|[^\w.%-]/gi;
/** 錯誤代碼的樣子：一段一段的英文字（每段大小寫一致，最多帶三位數字）、錯誤類別名（TypeError 這類），或單純的數字（含行號）。 */
const WORD = '(?:[A-Z]?[a-z]{1,24}|[A-Z]{1,24})\\d{0,3}';
const CODE_RE = new RegExp(`^(?:${WORD}(?:[-_/.]${WORD})*|[A-Za-z]{0,40}Error|-?\\d{1,5}(?::\\d{1,7})?)?[.;:)]*$`);
/** 雙引號後面接這些才當成結尾。 */
const ENDS_RE = /[\s,;:.)\]}>"'\\]/;
/** 下一行堆疊的開頭；值沒有關好時最多遮到這裡。 */
const STACK_RE = /\n\s{0,31}at /y;
/** 記分邀請 `#i=iv_…&c=…`：鍵名太短，同一串網址裡有 `i=iv_` 時才遮 `c=`，不管先後、中間有沒有夾別的。 */
const INVITE_RE = /i(?:=|%(?:25)*3D)iv_/i;
const INVITE_CODE_RE = /(^|[^\w%.-]|%(?:25)*(?:2[36]|3[BF]))(c(?:=|%(?:25)*3D))[\w-]+/gi;

/** 還原參數名裡編碼過（可多重）的字元。 */
function decodeKey(key: string): string {
  return key.replace(/%(?:25)*([\da-f]{2})/gi, (_all, hex: string) => safeDecode(`%${hex}`));
}

function isSecretKey(key: string, pattern: RegExp = SECRET_KEY_RE): boolean {
  return pattern.test(key) || pattern.test(decodeKey(key));
}

/** 引號包住的值到哪裡；open＝開頭的引號，JSON 裡的 JSON 會帶反斜線。沒有結尾就到下一行堆疊之前。 */
function quotedEnd(text: string, from: number, open: string): number {
  const size = open.length;
  for (let slashes = 0; from < text.length; from += 1) {
    if (text[from] === '\\') slashes += 1;
    else if (text[from] === open[size - 1] && slashes % (2 * size) === size - 1) return from - size + 1;
    else {
      slashes = 0;
      STACK_RE.lastIndex = from;
      if (text[from] === '\n' && STACK_RE.test(text)) return from;
    }
  }
  return from;
}

/** 要遮的一段：[從哪裡, 到哪裡]。 */
type Span = [from: number, end: number];

/** JWT 形狀（eyJ 開頭、至少 11 字、接點再接字）從 eyJ 起整段算。每段連續字元只往前看一次。 */
function findJwt(text: string, spans: Span[]): void {
  for (const { 0: run, index } of text.matchAll(/[\w.-]+/g)) {
    let head = run.indexOf('eyJ');
    for (let at = 0, dot; head >= 0 && (dot = run.indexOf('.', at)) >= 0; at = dot + 1) {
      if (head < at) head = run.indexOf('eyJ', at);
      if (head >= 0 && dot - head >= 11 && dot + 1 < run.length) {
        spans.push([index + head, index + run.length]);
        break;
      }
    }
  }
}

/** 記分邀請的 `c=`。cut＝原文切過：最後一串網址的 `i=iv_` 可能切掉了，直接當成邀請。 */
function findInvite(text: string, spans: Span[], cut: boolean): void {
  for (const { 0: run, index } of text.matchAll(/[^\s"'<>]+/g)) {
    if (!INVITE_RE.test(run) && !(cut && index + run.length === text.length)) continue;
    for (const { 0: all, 1: before = '', 2: key = '', index: at } of run.matchAll(INVITE_CODE_RE)) {
      spans.push([index + at + before.length + key.length, index + at + all.length]);
    }
  }
}

/**
 * 沒有引號的值到哪裡。param＝網址參數：括號、引號、分號可能是值的一部分，後面接著一般文字才算結束；
 * 否則是物件、陣列（含巢狀）或數字、布林、null。括號沒有關時最多到下一行堆疊（at …）之前。
 */
function valueEnd(text: string, from: number, param: boolean): number {
  const stop = param ? /[()';&#\s"]/g : /[[{]/.test(text[from]!) ? /\\{0,31}["']|[[\]{}]|\n\s{0,31}at /g : /[,}\]\s]/g;
  const closing = /[)'\]}]{1,9}(?::\d{1,7}:\d{1,7}[)'\]}]{0,9})?[.,:!?]*(?:\s|$)|;(?:\s|$)/y;
  let depth = 0;
  stop.lastIndex = from;
  for (let m; (m = stop.exec(text));) {
    const [mark] = m;
    closing.lastIndex = m.index;
    if (mark[0] === '\n' && !param) return m.index;
    if (/[([{]/.test(mark)) depth += 1;
    else if (depth && /[)\]}]/.test(mark)) {
      if (!(depth -= 1) && !param) return stop.lastIndex;
    } else if (depth && !param) {
      const end = quotedEnd(text, stop.lastIndex, mark);
      stop.lastIndex = text[end] === '\n' ? end : end + mark.length;
    } else if (!param || (mark === '"' ? ENDS_RE.test(text[stop.lastIndex] ?? ' ') : !/[)';]/.test(mark) || (!depth && closing.test(text)))) return m.index;
  }
  return text.length;
}

/**
 * 文字裡像上面那些參數的值都遮掉（errorMessage／errorStack 用），不管是網址參數或物件的鍵；JWT 形狀的字串也遮。
 * 每個鍵、JWT、記分邀請都在原文上各自找範圍，遮掉的是全部範圍的聯集：值裡面的鍵也照算，所以某一個的結尾猜錯，不會漏掉別的。
 * 分不出引號是開頭還是結尾時一律當成開頭，寧可多遮。cut＝原文切過。
 */
export function scrubSecrets(text: string, cut = false): string {
  const spans: Span[] = [];
  let start = 0;
  let scanned = 0;
  MARK_RE.lastIndex = 0;
  for (let m; (m = MARK_RE.exec(text));) {
    const [mark] = m;
    const key = text.slice(start, m.index);
    let from = start = MARK_RE.lastIndex;
    const param = /=|[AD]$/i.test(mark);
    if ((!param && !/:/.test(mark)) || !isSecretKey(key)) continue;
    let end = from;
    const [open] = /^\\{0,31}["']/.exec(text.slice(from, from + 32)) || [];
    if (open) {
      const inner = from + open.length;
      end = quotedEnd(text, inner, open);
      // 引號之間只有標點：是包住整個網址的引號，值是空的。
      if (/^[\s,:;.()[\]{}]+$/.test(text.slice(inner, end))) end = from;
      else from = inner;
    } else if (!param || /[[{]/.test(text[from]!)) end = valueEnd(text, from, false);
    // 引號或括號關好之後可能還有；引號後面是標點或空白就是真的結束。
    if (open ? end === from || !ENDS_RE.test(text[end + open.length] ?? ' ') : param) end = valueEnd(text, end, true);
    scanned += end - from;
    // 沒加引號的 `鍵: 值`：`code: 500`、`state: open` 這類是一般訊息。
    if (mark[0] === ':' && CODE_RE.test(text.slice(from, end)) && !isSecretKey(key, STRONG_KEY_RE)) continue;
    if (scanned > SCAN_LIMIT) end = text.length;
    spans.push([from, end]);
    if (end === text.length) break;
  }
  findJwt(text, spans);
  findInvite(text, spans, cut);
  let out = '';
  /** 這裡之前都處理好了：不是已經抄進 out，就是要遮掉。 */
  let last = -1;
  for (const [from, end] of spans.sort((a, b) => a[0] - b[0])) {
    if (from > last) out += `${text.slice(Math.max(last, 0), from)}***`;
    last = Math.max(last, end);
  }
  return out + text.slice(Math.max(last, 0));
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
      page: scrubSecrets(location.pathname || ''),
      url: scrubSecrets(redactUrl(location.href || '')),
      hash: scrubSecrets(redactHash(location.hash || '')),
    };
  } catch {
    return { page: '', url: '', hash: '' };
  }
}

/** 切過的原文，最後一段可能是切到一半的憑證，認不出形狀，整段不留。 */
function dropCutTail(text: string): string {
  let end = text.length;
  while (end > 0 && /[\w.%-]/.test(text[end - 1]!)) end -= 1;
  return `${text.slice(0, end)}***`;
}

/**
 * 一筆紀錄要寫進資料庫的文字與網址：先遮再截斷，順序不能對調。
 * 訊息也截斷：JSON.stringify 的錯誤物件可能很大（Firestore 文件上限 1MB），也避免夾帶過多內容（Opus 審 P2）
 */
export function scrubReport(message: string, stack: string, code = ''): ScrubbedReport {
  // iOS 內嵌 script 的 stack 會帶整個頁面網址（含 LINE 憑證）；非 Error 的 rejection 也可能夾帶。
  const clean = (text: string): string => (text.length < CUT_AT ? scrubSecrets(text) : scrubSecrets(dropCutTail(text), true)).slice(0, TEXT_LIMIT);
  return {
    // 不像錯誤代碼的整個不留。
    errorCode: code.length <= 64 && CODE_RE.test(code) ? code : '***',
    errorMessage: clean(message),
    errorStack: clean(stack),
    ...readLocation(),
  };
}
