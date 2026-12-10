// 編輯區 DOM ↔ RichDoc。
// - docToDom：只用 createElement／textContent／setAttribute 建節點，不用 innerHTML。
// - domToDoc：編輯區的 DOM 一律視為不可信（瀏覽器指令、貼上、擴充套件都可能塞東西），
//   只認白名單標籤與本檔自己寫的 data-rt-* 屬性，其他屬性一律忽略；最後交給 checkRichDoc 嚴格驗證。
// - normalizeMarks：把 execCommand 產生的 <font color>、<font size>、背景色 span 換成 data-rt-* 標記。
import { checkRichUrl, cleanRichText, codePoints, RICH_COLORS, RICH_LIMITS, type RichBlock, type RichColor, type RichDoc, type RichSpan, type RichTextSpan } from '../model';

/** execCommand 用的哨兵色：每個色盤色一個獨特色碼，指令跑完再換成 data-rt-c／data-rt-bg。'none' 表示清除。 */
export const SENTINEL: Record<RichColor | 'none', string> = {
  red: '#fe0101',
  orange: '#fe0102',
  green: '#fe0103',
  blue: '#fe0104',
  muted: '#fe0105',
  none: '#fe0106',
};
/** execCommand fontSize 的值：2＝小、3＝一般（清除）、5＝大。 */
export const FONT_SIZE_VALUE = { s: '2', normal: '3', l: '5' } as const;

function hexToRgb(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

/** 色碼或 rgb() 字串 → 色盤名（不是哨兵回 null）。 */
export function sentinelOf(value: string | null | undefined): RichColor | 'none' | null {
  if (!value) return null;
  const v = value.trim().toLowerCase().replace(/\s+/g, ' ');
  for (const [name, hex] of Object.entries(SENTINEL) as Array<[RichColor | 'none', string]>) {
    if (v === hex || v === hexToRgb(hex)) return name;
  }
  return null;
}

function normColor(v: string): string {
  return v.trim().toLowerCase().replace(/\s+/g, '');
}

/**
 * 瀏覽器切換清單、跳出清單時會把我們的顏色標記改寫成 <font color="#實際色">／style="color:…"（不是哨兵色）。
 * 用目前主題下色盤 class 的實際顏色對回色盤名；對不上回 null（呼叫端拿掉，編輯中看到的就是會存下的）。
 */
function paletteOf(root: HTMLElement, value: string | null | undefined, kind: 'c' | 'bg'): RichColor | null {
  if (!value) return null;
  const view = root.ownerDocument.defaultView;
  if (!view) return null;
  const probe = root.ownerDocument.createElement('span');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.display = 'none';
  root.appendChild(probe);
  const target = sentinelRgb(value);
  let found: RichColor | null = null;
  for (const color of RICH_COLORS) {
    probe.className = kind === 'c' ? `rt-c-${color}` : `rt-bg rt-bg-${color}`;
    const cs = view.getComputedStyle(probe);
    const actual = normColor(kind === 'c' ? cs.color : cs.backgroundColor);
    if (actual && actual === target) { found = color; break; }
  }
  probe.remove();
  return found;
}

/** 色碼或 rgb() 統一成無空白的 rgb(r,g,b)；其他寫法原樣小寫。 */
function sentinelRgb(value: string): string {
  const v = normColor(value);
  if (/^#[0-9a-f]{6}$/.test(v)) return normColor(hexToRgb(v));
  if (/^#[0-9a-f]{3}$/.test(v)) return normColor(hexToRgb(`#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`));
  return v;
}

function markSpan(doc: Document, attrs: Record<string, string>, cls: string): HTMLSpanElement {
  const span = doc.createElement('span');
  for (const [k, v] of Object.entries(attrs)) span.setAttribute(k, v);
  span.className = cls;
  return span;
}

function unwrap(el: Element): void {
  const parent = el.parentNode;
  if (!parent) return;
  while (el.firstChild) parent.insertBefore(el.firstChild, el);
  parent.removeChild(el);
}

function replaceWith(el: Element, next: Element): void {
  while (el.firstChild) next.appendChild(el.firstChild);
  el.replaceWith(next);
}

const IS_C = (c: string) => c.startsWith('rt-c-');
const IS_BG = (c: string) => c === 'rt-bg' || c.startsWith('rt-bg-');
const IS_SZ = (c: string) => c === 'rt-s' || c === 'rt-l';

/** 範圍內較舊的同類標記拿掉（外層新套的格式才會生效，「預設／無」也才清得掉）。 */
function stripInner(el: Element, attr: 'data-rt-c' | 'data-rt-bg' | 'data-rt-sz', isMarkClass: (c: string) => boolean): void {
  for (const inner of Array.from(el.querySelectorAll(`[${attr}]`))) {
    inner.removeAttribute(attr);
    for (const c of Array.from(inner.classList)) if (isMarkClass(c)) inner.classList.remove(c);
    if (inner.tagName === 'SPAN' && !inner.getAttribute('data-rt-c') && !inner.getAttribute('data-rt-bg') && !inner.getAttribute('data-rt-sz')) unwrap(inner);
  }
}

/** 元素本身已有的同類標記拿掉（瀏覽器把新顏色寫在原本就帶標記的元素上時）。 */
function stripSelf(el: Element, attr: 'data-rt-c' | 'data-rt-bg', isMarkClass: (c: string) => boolean): void {
  el.removeAttribute(attr);
  for (const c of Array.from(el.classList)) if (isMarkClass(c)) el.classList.remove(c);
}

/**
 * 把指令產生的格式元素換成本元件自己的標記（同時套上顯示用 class，讓編輯中看起來和顯示一樣）。
 * 回傳這次新產生或改寫的元素（呼叫端用來把選取範圍重新框回去）；「預設／無」被拆掉的不在其中。
 */
export function normalizeMarks(root: HTMLElement): Element[] {
  const doc = root.ownerDocument;
  const touched: Element[] = [];
  for (const font of Array.from(root.querySelectorAll('font'))) {
    const raw = font.getAttribute('color');
    const color = sentinelOf(raw) ?? paletteOf(root, raw, 'c');
    const size = font.getAttribute('size');
    if (color) stripInner(font, 'data-rt-c', IS_C);
    if (size) stripInner(font, 'data-rt-sz', IS_SZ);
    const attrs: Record<string, string> = {};
    const cls: string[] = [];
    if (color && color !== 'none') { attrs['data-rt-c'] = color; cls.push(`rt-c-${color}`); }
    if (size === FONT_SIZE_VALUE.s || size === FONT_SIZE_VALUE.l) {
      const sz = size === FONT_SIZE_VALUE.s ? 's' : 'l';
      attrs['data-rt-sz'] = sz;
      cls.push(`rt-${sz}`);
    }
    if (cls.length) {
      const span = markSpan(doc, attrs, cls.join(' '));
      replaceWith(font, span);
      touched.push(span);
    } else {
      unwrap(font);
    }
  }
  // 背景色（與 styleWithCSS 下的字色）：帶 style 的 span。style 一律拿掉，只留哨兵換成的標記。
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('[style]'))) {
    const bg = sentinelOf(el.style.backgroundColor) ?? paletteOf(root, el.style.backgroundColor, 'bg');
    const fg = sentinelOf(el.style.color) ?? paletteOf(root, el.style.color, 'c');
    el.removeAttribute('style');
    if (bg) { stripSelf(el, 'data-rt-bg', IS_BG); stripInner(el, 'data-rt-bg', IS_BG); }
    if (fg) { stripSelf(el, 'data-rt-c', IS_C); stripInner(el, 'data-rt-c', IS_C); }
    if (bg && bg !== 'none') {
      el.setAttribute('data-rt-bg', bg);
      el.classList.add('rt-bg', `rt-bg-${bg}`);
    }
    if (fg && fg !== 'none') {
      el.setAttribute('data-rt-c', fg);
      el.classList.add(`rt-c-${fg}`);
    }
    if (el.tagName === 'SPAN' && !el.getAttribute('data-rt-c') && !el.getAttribute('data-rt-bg') && !el.getAttribute('data-rt-sz') && !el.getAttribute('data-rt-club') && !el.getAttribute('data-rt-img')) unwrap(el);
    else if (bg || fg) touched.push(el);
  }
  return touched;
}

// ---- RichDoc → DOM ----

function textNodeFor(doc: Document, s: RichTextSpan): Node {
  let node: Node = doc.createTextNode(s.t);
  const wrap = (el: HTMLElement) => { el.appendChild(node); node = el; };
  if (s.b) wrap(doc.createElement('b'));
  if (s.i) wrap(doc.createElement('i'));
  if (s.sz) wrap(markSpan(doc, { 'data-rt-sz': s.sz }, `rt-${s.sz}`));
  if (s.c) wrap(markSpan(doc, { 'data-rt-c': s.c }, `rt-c-${s.c}`));
  if (s.bg) wrap(markSpan(doc, { 'data-rt-bg': s.bg }, `rt-bg rt-bg-${s.bg}`));
  if (s.href) {
    const a = doc.createElement('a');
    a.setAttribute('href', s.href);
    a.className = 'rt-a';
    wrap(a);
  }
  return node;
}

/** 不可編輯的小方塊（俱樂部、圖片）：整塊一起刪、游標跳過。 */
export interface ImageAtomText {
  word: string;
  host: string;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** 圖片方塊的圖示（與顯示器相同的線條圖）。 */
function imageIcon(doc: Document): SVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const [tag, attrs] of [
    ['rect', { x: '3', y: '4', width: '18', height: '16', rx: '3' }],
    ['circle', { cx: '9', cy: '10', r: '2' }],
    ['path', { d: 'M21 16l-5-5-9 9' }],
  ] as const) {
    const n = doc.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    svg.appendChild(n);
  }
  return svg;
}

export function atomFor(doc: Document, span: RichSpan, image?: ImageAtomText): HTMLElement {
  const el = doc.createElement('span');
  el.setAttribute('contenteditable', 'false');
  if ('club' in span) {
    el.setAttribute('data-rt-club', span.club);
    el.setAttribute('data-rt-name', span.name);
    el.className = 'rt-club';
    el.textContent = `@${span.name}`;
  } else if ('img' in span) {
    el.setAttribute('data-rt-img', span.img);
    el.className = 'rt-img';
    const word = doc.createElement('span');
    word.className = 'rt-img__t';
    word.textContent = image?.word ?? '';
    const host = doc.createElement('span');
    host.className = 'rt-img__h';
    host.textContent = image?.host ?? span.img;
    el.append(imageIcon(doc), word, host);
  }
  return el;
}

/** 依文件重建編輯區內容（先清空）。 */
export function docToDom(root: HTMLElement, value: RichDoc | null, imageText: (url: string) => ImageAtomText): void {
  const doc = root.ownerDocument;
  root.replaceChildren();
  const blocks = value?.blocks ?? [];
  let list: HTMLUListElement | null = null;
  for (const block of blocks) {
    const el = doc.createElement(block.k === 'h' ? 'h3' : block.k === 'li' ? 'li' : 'p');
    for (const span of block.s) {
      if ('t' in span) el.appendChild(textNodeFor(doc, span));
      else el.appendChild(atomFor(doc, span, 'img' in span ? imageText(span.img) : undefined));
    }
    if (block.k === 'li') {
      if (!list) { list = doc.createElement('ul'); root.appendChild(list); }
      list.appendChild(el);
    } else {
      list = null;
      root.appendChild(el);
    }
  }
  if (!root.firstChild) root.appendChild(doc.createElement('p')).appendChild(doc.createElement('br'));
}

// ---- DOM → RichDoc ----

interface Marks {
  b?: 1;
  i?: 1;
  sz?: 's' | 'l';
  c?: RichColor;
  bg?: RichColor;
  href?: string;
}

const BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'BLOCKQUOTE', 'PRE', 'SECTION', 'ARTICLE']);
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'NOSCRIPT', 'TEXTAREA', 'SELECT', 'BUTTON', 'INPUT', 'IMG', 'VIDEO', 'AUDIO', 'CANVAS']);

function isColor(v: string | null): v is RichColor {
  return v != null && (RICH_COLORS as readonly string[]).includes(v);
}

function marksOf(el: Element, base: Marks): Marks {
  const m: Marks = { ...base };
  const tag = el.tagName;
  if (tag === 'B' || tag === 'STRONG') m.b = 1;
  if (tag === 'I' || tag === 'EM') m.i = 1;
  const sz = el.getAttribute('data-rt-sz');
  if (sz === 's' || sz === 'l') m.sz = sz;
  const c = el.getAttribute('data-rt-c');
  if (isColor(c)) m.c = c;
  const bg = el.getAttribute('data-rt-bg');
  if (isColor(bg)) m.bg = bg;
  if (tag === 'A') {
    const href = checkRichUrl(el.getAttribute('href'));
    if (href) m.href = href;
  }
  return m;
}

function sameMarks(a: RichTextSpan, b: Marks): boolean {
  return a.b === b.b && a.i === b.i && a.sz === b.sz && a.c === b.c && a.bg === b.bg && a.href === b.href;
}

function mergeBlankSpans(spans: RichSpan[]): RichSpan[] {
  const out: RichSpan[] = [];
  let carry = '';
  for (const span of spans) {
    if ('t' in span && span.t.trim() === '') {
      const prev = out[out.length - 1];
      if (prev && 't' in prev && !prev.href && !prev.bg) {
        prev.t = `${prev.t}${span.t}`.replace(/ {2,}/g, ' ');
      } else {
        carry += span.t;
      }
      continue;
    }
    if (carry && 't' in span) span.t = `${carry}${span.t}`.replace(/ {2,}/g, ' ');
    carry = '';
    out.push(span);
  }
  if (carry) {
    const prev = out[out.length - 1];
    if (prev && 't' in prev) prev.t = `${prev.t}${carry}`.replace(/ {2,}/g, ' ');
  }
  return out;
}

function isVariantOrJoiner(ch: string): boolean {
  const cp = ch.codePointAt(0) ?? 0;
  return ch === '\u200d' || (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0x1f3fb && cp <= 0x1f3ff) || /\p{M}/u.test(ch);
}

function splitTextByGrapheme(text: string, limit: number): string[] {
  const Segmenter = (Intl as unknown as { Segmenter?: new (locales?: string | string[], options?: { granularity: 'grapheme' }) => { segment(input: string): Iterable<{ segment: string }> } }).Segmenter;
  if (Segmenter) {
    const seg = new Segmenter(undefined, { granularity: 'grapheme' });
    const out: string[] = [];
    let cur = '';
    let n = 0;
    for (const { segment } of seg.segment(text)) {
      const len = codePoints(segment);
      if (n > 0 && n + len > limit) {
        out.push(cur);
        cur = '';
        n = 0;
      }
      cur += segment;
      n += len;
    }
    if (cur) out.push(cur);
    return out;
  }
  const chars = Array.from(text);
  const out: string[] = [];
  let start = 0;
  while (start < chars.length) {
    let cut = Math.min(start + limit, chars.length);
    if (cut < chars.length) {
      while (cut > start + 1) {
        const after = chars[cut];
        const before = chars[cut - 1];
        if (after !== undefined && before !== undefined && (isVariantOrJoiner(after) || before === '\u200d')) cut -= 1;
        else break;
      }
    }
    out.push(chars.slice(start, cut).join(''));
    start = cut;
  }
  return out;
}

/** 同格式合併後超過單段上限的文字，照字素切成多段（不切斷組合 emoji）。 */
function splitLongSpans(spans: RichSpan[]): RichSpan[] {
  const out: RichSpan[] = [];
  for (const span of spans) {
    if (!('t' in span) || codePoints(span.t) <= RICH_LIMITS.spanChars) { out.push(span); continue; }
    for (const t of splitTextByGrapheme(span.t, RICH_LIMITS.spanChars)) out.push({ ...span, t });
  }
  return out;
}

class Builder {
  blocks: RichBlock[] = [];
  private cur: RichBlock | null = null;

  open(k: RichBlock['k']): void {
    this.close();
    this.cur = { k, s: [] };
  }

  close(): void {
    if (this.cur) {
      // 只有空白的文字（例如「粗體 斜體」中間那格）併進相鄰文字，否則嚴格驗證會整份拒絕
      const s = mergeBlankSpans(this.cur.s);
      // 去掉段首段尾空白；整段沒字就丟掉
      const first = s[0];
      if (first && 't' in first) first.t = first.t.replace(/^ +/, '');
      const last = s[s.length - 1];
      if (last && 't' in last) last.t = last.t.replace(/ +$/, '');
      this.cur.s = splitLongSpans(s.filter((x) => !('t' in x) || x.t.length > 0));
      if (this.cur.s.length) this.blocks.push(this.cur);
    }
    this.cur = null;
  }

  private ensure(k: RichBlock['k'] = 'p'): RichBlock {
    if (!this.cur) this.cur = { k, s: [] };
    return this.cur;
  }

  text(raw: string, marks: Marks): void {
    const t = cleanRichText(raw);
    if (!t) return;
    const block = this.ensure();
    const last = block.s[block.s.length - 1];
    if (last && 't' in last && sameMarks(last, marks)) {
      last.t = `${last.t}${t}`.replace(/ {2,}/g, ' ');
      return;
    }
    const span: RichTextSpan = { t };
    if (marks.b) span.b = 1;
    if (marks.i) span.i = 1;
    if (marks.sz) span.sz = marks.sz;
    if (marks.c) span.c = marks.c;
    if (marks.bg) span.bg = marks.bg;
    if (marks.href) span.href = marks.href;
    block.s.push(span);
  }

  atom(span: RichSpan, kind: RichBlock['k'] | null): void {
    if (kind === 'p') { this.open('p'); this.ensure().s.push(span); this.close(); return; }
    this.ensure().s.push(span);
  }

  get kind(): RichBlock['k'] | null {
    return this.cur?.k ?? null;
  }
}

function walk(node: Node, marks: Marks, out: Builder, blockKind: RichBlock['k']): void {
  if (node.nodeType === 3) {
    out.text(node.nodeValue ?? '', marks);
    return;
  }
  if (node.nodeType !== 1) return;
  const el = node as Element;
  // svg、math 等非 HTML 元素的 tagName 是小寫，SKIP_TAGS 比不到：整個略過
  if (el.namespaceURI !== 'http://www.w3.org/1999/xhtml') return;
  const tag = el.tagName;
  if (SKIP_TAGS.has(tag)) return;
  if (tag === 'BR') {
    out.close();
    return;
  }
  const club = el.getAttribute('data-rt-club');
  if (club != null) {
    out.atom({ club, name: el.getAttribute('data-rt-name') ?? '' }, null);
    return;
  }
  const img = el.getAttribute('data-rt-img');
  if (img != null) {
    out.atom({ img }, 'p');
    return;
  }
  if (tag === 'UL' || tag === 'OL') {
    out.close();
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === 1 && (child as Element).tagName === 'LI') {
        out.open('li');
        for (const c of Array.from(child.childNodes)) {
          walk(c, marks, out, 'li');
          if (out.kind === null) out.open('li'); // 項目裡斷行或圖片之後：接著仍是清單項目
        }
        out.close();
      } else {
        walk(child, marks, out, 'p');
      }
    }
    return;
  }
  if (BLOCK_TAGS.has(tag)) {
    const k: RichBlock['k'] = /^H[1-6]$/.test(tag) ? 'h' : tag === 'LI' ? 'li' : blockKind === 'li' ? 'li' : 'p';
    out.open(k);
    for (const child of Array.from(el.childNodes)) {
      walk(child, marksOf(el, marks), out, k);
      if (out.kind === null) out.open(k === 'h' ? 'p' : k); // <br> 之後同一個元素裡還有字：開新段
    }
    out.close();
    return;
  }
  const next = marksOf(el, marks);
  for (const child of Array.from(el.childNodes)) walk(child, next, out, blockKind);
}

/** 讀編輯區組成文件（本身不驗證；編輯器回報變更前接著跑 checkRichDoc）。 */
export function domToDoc(root: HTMLElement): RichDoc | null {
  const out = new Builder();
  for (const child of Array.from(root.childNodes)) walk(child, {}, out, 'p');
  out.close();
  return out.blocks.length ? { v: 1, blocks: out.blocks } : null;
}
