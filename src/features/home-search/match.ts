// 站內搜尋比對（預覽版；施工時照此搬進正式模組並補單元測試）。
// 索引全在手機上比對：包含 → 同義詞 → 二字詞重疊 → 容錯一字，分數高者在前；已結束的另外收。

export type SearchKind = 'event' | 'competition' | 'club' | 'venue';

export interface SearchDoc {
  k: SearchKind;
  id: string;
  /** 名稱 */
  n: string;
  /** 地點（場地名／城市區） */
  p?: string;
  /** 標籤（運動、類型、級別等） */
  t?: string[];
  /** 日期（YYYY-MM-DD；俱樂部、場地沒有） */
  d?: string;
  /** 狀態：open 報名中／full 已額滿／live 進行中／soon 未開放／closed 報名截止／postponed 延期／ended 已結束／cancelled 已取消 */
  s?: 'open' | 'full' | 'live' | 'soon' | 'closed' | 'postponed' | 'ended' | 'cancelled';
  /** 運動 key（畫圖示用） */
  sp?: string;
  /** 俱樂部人數、場地活動數等附加數字 */
  c?: number;
  /** 活動有黑名單（R-EVT-011）：登入者要先判斷可見性才顯示 */
  b?: boolean;
}

export interface SearchHit {
  doc: SearchDoc;
  score: number;
  /** 實際命中的字串（畫高亮用） */
  marks: string[];
  /** 經同義詞或容錯才命中 */
  fuzzy: 'syn' | 'typo' | 'bigram' | null;
}

/** 同義詞組（一小份；施工時放 siteConfig 讓管理員可補）。 */
export const SYNONYMS: string[][] = [
  ['比賽', '賽事', '盃', '聯賽', '錦標賽'],
  ['新手', '入門', '初學', '新手團', '菜鳥'],
  ['足球', '踢球', '五人制'],
  ['羽球', '羽毛球'],
  ['桌球', '乒乓球'],
  ['籃球', '鬥牛'],
];

export function norm(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/臺/g, '台')
    .replace(/[\s·・｜|,，、()（）「」\-_/]+/g, '');
}

function bigrams(s: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < s.length - 1; i += 1) out.push(s.slice(i, i + 2));
  return out;
}

/** 長度相同的片段裡，有沒有只差一個字的（替換一字）。 */
function withinOne(hay: string, q: string): string | null {
  if (q.length < 3 || hay.length < q.length) return null;
  for (let i = 0; i + q.length <= hay.length; i += 1) {
    let diff = 0;
    for (let j = 0; j < q.length && diff <= 1; j += 1) if (hay[i + j] !== q[j]) diff += 1;
    if (diff === 1) return hay.slice(i, i + q.length);
  }
  return null;
}

function expand(q: string, groups: string[][]): string[] {
  const out = new Set<string>();
  for (const group of groups) {
    for (const w of group) {
      if (q.includes(w)) for (const alt of group) if (alt !== w) out.add(q.replace(w, alt));
    }
  }
  out.delete(q);
  // 「新手團」裡的「新手」換成「新手團」會變「新手團團」：含原查詢的展開詞沒有意義，拿掉。
  return [...out].filter((a) => !a.includes(q));
}

const STATUS_RANK: Record<string, number> = { live: 0, open: 1, soon: 2, full: 3, closed: 4, postponed: 6, ended: 9, cancelled: 9 };

/** 已結束與已取消都收在「已結束」區。 */
export function isDone(doc: SearchDoc): boolean {
  return doc.s === 'ended' || doc.s === 'cancelled';
}

export function searchIndex(docs: SearchDoc[], raw: string, synonyms: string[][] = SYNONYMS): SearchHit[] {
  const q = norm(raw);
  if (!q) return [];
  const alts = expand(q, synonyms.map((g) => g.map(norm).filter(Boolean)));
  const hits: SearchHit[] = [];
  for (const doc of docs) {
    const fields: Array<[string, number]> = [[doc.n, 3], [doc.p ?? '', 2], [(doc.t ?? []).join(' '), 2]];
    let best = 0;
    let marks: string[] = [];
    let fuzzy: SearchHit['fuzzy'] = null;
    for (const [text, w] of fields) {
      const h = norm(text);
      if (!h) continue;
      if (h.includes(q)) {
        const s = 100 * w + (h.startsWith(q) ? 20 : 0);
        if (s > best) { best = s; marks = [raw.trim()]; fuzzy = null; }
        continue;
      }
      for (const a of alts) {
        if (h.includes(a) && 80 * w > best) { best = 80 * w; marks = [a]; fuzzy = 'syn'; }
      }
      const typo = withinOne(h, q);
      if (typo && 40 * w > best) { best = 40 * w; marks = [typo]; fuzzy = 'typo'; }
      if (q.length >= 3) {
        const bq = bigrams(q);
        const got = bq.filter((b) => h.includes(b));
        const ratio = got.length / bq.length;
        if (ratio >= 0.5 && 50 * ratio * w > best) { best = 50 * ratio * w; marks = got; fuzzy = 'bigram'; }
      }
    }
    if (best > 0) hits.push({ doc, score: best, marks, fuzzy });
  }
  return hits.sort((a, b) => {
    const ea = isDone(a.doc) ? 1 : 0;
    const eb = isDone(b.doc) ? 1 : 0;
    if (ea !== eb) return ea - eb;
    if (b.score !== a.score) return b.score - a.score;
    const ra = STATUS_RANK[a.doc.s ?? ''] ?? 5;
    const rb = STATUS_RANK[b.doc.s ?? ''] ?? 5;
    if (ra !== rb) return ra - rb;
    return (a.doc.d ?? '').localeCompare(b.doc.d ?? '');
  });
}

/** 找不到時的建議詞：索引裡和查詢共用最多二字詞的名稱／地點，沒有就給熱門。 */
export function suggest(docs: SearchDoc[], raw: string, popular: string[]): string[] {
  const q = norm(raw);
  const bq = new Set(bigrams(q));
  const scored = new Map<string, number>();
  for (const doc of docs) {
    for (const text of [doc.p ?? '', ...(doc.t ?? [])]) {
      const h = norm(text);
      if (!h) continue;
      const n = bigrams(h).filter((b) => bq.has(b)).length;
      if (n > 0) scored.set(text, Math.max(scored.get(text) ?? 0, n));
    }
  }
  const out = [...scored.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t).slice(0, 4);
  for (const p of popular) if (out.length < 4 && !out.includes(p)) out.push(p);
  return out;
}
