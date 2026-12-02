// 防再犯：掛到 body 的東西（portal 面板、body／html 狀態 class）用到的 class，規則不能只存在 legacy/ 目錄。
//
// 背景：scripts/legacy-css-scope.mjs 會把 legacy/ 目錄 CSS 的每條選擇器改寫成 `.legacy-ui …`（html／body 也改寫到 .legacy-ui）。
// 掛在 body 底下、外框沒有包 .legacy-ui 的元素，就對不到這些規則。實際出過的兩次：
//   - 2026-12-02 俱樂部小組面板（BottomSheet）整片沒樣式；
//   - 2026-12-03 私訊對話框把 pm-dialog-open 加在 body，`.pm-dialog-open{overflow:hidden}` 改寫後對不到 body，背景沒鎖住。
//
// 判斷方式：
//   - 「有定義」以實際經過同一個外掛處理後的選擇器為準（不掃原文、不算註解）。
//     選擇器裡帶 .legacy-ui 的算「只在 .legacy-ui 之內有效」；不帶的算「body 底下也有效」。
//   - 某 class 只出現在前者、後者完全沒有，且被下面任一來源用到，就判失敗。完全沒有任何規則的 class（只當程式掛鉤）不判。
//   - legacy 檔的判斷直接用外掛匯出的 isLegacyCssFile，不另寫一份。
//
// 涵蓋的來源：
//   1. body／html 狀態 class：`document.body`／`document.documentElement`，以及同檔明確寫成 `const x = document.body`（或 documentElement）、
//      `const d = document` 再 `d.body` 的別名上
//      `classList.add(…)`／`classList.toggle(第一個參數)` 的字面字串，以及同檔 `const X = '…'` 字串常數。
//   2. `<BottomSheet>`／`<Modal>` 整個元素範圍（開頭標籤的 props，如 footer={…}，加上子元素）裡的 class；
//      開頭標籤用括號／引號配對掃到真正的結尾，不會在 `=>` 的 `>` 截斷。
//   3. 直接呼叫 `createPortal(…)` 的第一個參數範圍裡的 class。
//   4. 上面範圍內用到的子元件（同檔 import 的相對路徑 .tsx），整檔的 class 一起檢查（只往下一層）。
//   5. 會 `document.body.appendChild／append／prepend／insertBefore` 的檔：`.className = '…'`、classList.add 字面值、字串裡的 class="…"。
//   class 的寫法：`class="…"`／`className="…"`、`class={…}` 裡的字串常值、模板字串的字面部分
//   （緊貼 `${…}` 的半截 token，例如 `td-member-filter-${x}`，不算）。
//   範圍文字裡出現 `legacy-ui`（外框自己包了 .legacy-ui）就整段略過；子元件檔出現 `legacy-ui` 也略過；
//   createPortal 所在檔只要出現 `legacy-ui`（目標容器取自或建成 .legacy-ui）也略過。
//   「只有 legacy 定義」只採計改寫後沒有其他祖先限定的規則（`.legacy-ui .x`、`.legacy-ui .x.y:hover`）；
//   `.legacy-ui #create-team-modal .modal-body` 這種限定在特定容器的規則不採計；`:is(.legacy-ui, body) .x` 算 body 底下有效。
//
// 沒涵蓋（寫不出可靠判斷，不做成會誤報的檢查）：
//   - 變數、函式回傳、物件查表組出來的 class（只看字面值）；
//   - 從別的檔用 props／children 傳進 portal 的 JSX（間接 portal，例如包一層自訂 Sheet 元件後在別處塞內容）；
//   - 子元件的子元件（只往下一層）；
//   - 範圍裡同時有包 .legacy-ui 與沒包的混合內容（整段略過）；
//   - 用 setAttribute('class', …) 或 innerHTML 組字串以外方式掛到 body 的元素；
//   - 函式參數傳進來的 Document 或元素（例如 src/core/reload-safety.ts 的 `doc.body.classList.add(UPDATE_PROMPT_OPEN_CLASS)`）；
//   - 只定義在 legacy `:root` 的 CSS 變數（目前由全域的 legacy-vars.css 兜底，本測試不檢查變數）。
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import postcss, { type Rule } from 'postcss';
import { beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error 純 JS 建置工具，與 vite.config.ts 使用同一個 scope 外掛與判斷。
import { isLegacyCssFile, legacyCssScope } from '../../scripts/legacy-css-scope.mjs';

const ROOT = resolve(__dirname, '../..');
const SRC = join(ROOT, 'src');
const posix = (p: string): string => p.split(String.fromCharCode(92)).join('/');
const rel = (p: string): string => posix(relative(ROOT, p));

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const ALL = walk(SRC).filter((f) => !posix(f).includes('/src/dev/') && !posix(f).includes('/__fixtures__/'));
const SOURCES = ALL.filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.(ts|tsx)$/.test(f) && !/\.d\.ts$/.test(f));
const CSS = ALL.filter((f) => f.endsWith('.css'));

const CLASS_TOKEN = /^-?[_a-zA-Z][\w-]*$/;

/** class → 只在 .legacy-ui 之內有效的 CSS 檔（例），以及 body 底下也有效的 class 集合。 */
const scoped = new Map<string, string>();
const reachable = new Set<string>();

/** 把 :is(…)／:where(…) 群組整段拿掉（例如 `:is(.legacy-ui, body) .x` 在 body 底下也有效）。 */
function dropIsWhere(selector: string): string {
  let out = selector;
  for (let guard = 0; guard < 20; guard += 1) {
    const m = /:(?:is|where)\(/.exec(out);
    if (!m) break;
    const close = matchClose(out, m.index + m[0].length - 1);
    if (close < 0) break;
    out = out.slice(0, m.index) + out.slice(close + 1);
  }
  return out;
}

/** 經外掛改寫後「必須在 .legacy-ui 之內」的選擇器：.legacy-ui 是某一層的祖先（不在 :is／:where 群組裡）。 */
function requiresLegacyUi(selector: string): boolean {
  return /(^|[\s>+~])\.legacy-ui(?![\w-])/.test(dropIsWhere(selector).trim());
}

/** 去掉主題前綴與 .legacy-ui 那一層後，剩下是不是單一一層（沒有其他祖先限定，例如 `#create-team-modal .modal-body` 不算）。 */
function singleCompoundAfterScope(selector: string): boolean {
  const rest = selector.trim().replace(/^\[data-theme[^\]]*\]\s*/, '').replace(/^\.legacy-ui(?![\w-])\s*[>+~]?\s*/, '');
  let depth = 0;
  for (const ch of rest) {
    if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth -= 1;
    else if (depth === 0 && /[\s>+~]/.test(ch)) return false;
  }
  return true;
}

function classesInSelector(selector: string): string[] {
  const noAttr = selector.replace(/\[[^\]]*\]/g, '');
  return [...noAttr.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1]!);
}

function insideKeyframes(rule: Rule): boolean {
  type Node = { type: string; parent?: unknown; name?: string };
  for (let p = rule.parent as Node | undefined; p; p = p.parent as Node | undefined) {
    if (p.type === 'atrule' && /keyframes$/i.test(p.name ?? '')) return true;
  }
  return false;
}

beforeAll(async () => {
  for (const file of CSS) {
    const out = await postcss([legacyCssScope()]).process(readFileSync(file, 'utf8'), { from: file });
    out.root.walkRules((rule) => {
      if (insideKeyframes(rule)) return;
      for (const sel of rule.selectors) {
        const inScope = requiresLegacyUi(sel);
        // 只在 .legacy-ui 之內有效、而且沒有別的祖先限定的規則，才當成「只有 legacy 定義」的證據，避免把限定在特定容器的規則誤報。
        if (inScope && !singleCompoundAfterScope(sel)) continue;
        for (const cls of classesInSelector(sel)) {
          if (cls === 'legacy-ui') continue;
          if (inScope) { if (!scoped.has(cls)) scoped.set(cls, rel(file)); }
          else reachable.add(cls);
        }
      }
    });
  }
});

const legacyOnly = (cls: string): boolean => scoped.has(cls) && !reachable.has(cls);

/* ── 原始碼掃描小工具 ── */

/** 從 open（指向開括號）找對應的關括號位置；略過字串、模板字串（含 ${}）。找不到回 -1。 */
function matchClose(src: string, open: number): number {
  const pairs: Record<string, string> = { '(': ')', '{': '}', '[': ']' };
  const stack: string[] = [pairs[src[open]!]!];
  let i = open + 1;
  while (i < src.length && stack.length) {
    const ch = src[i]!;
    if (ch === '\'' || ch === '"') {
      i = skipQuote(src, i);
      continue;
    }
    if (ch === '`') {
      i = skipTemplate(src, i);
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); if (i < 0) return -1; continue; }
    if (ch === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i); if (i < 0) return -1; i += 2; continue; }
    if (pairs[ch]) stack.push(pairs[ch]!);
    else if (ch === stack[stack.length - 1]) stack.pop();
    i += 1;
  }
  return stack.length ? -1 : i - 1;
}

function skipQuote(src: string, start: number): number {
  const q = src[start];
  let i = start + 1;
  while (i < src.length && src[i] !== q && src[i] !== '\n') i += src[i] === String.fromCharCode(92) ? 2 : 1;
  return i + 1;
}

function skipTemplate(src: string, start: number): number {
  let i = start + 1;
  while (i < src.length && src[i] !== '`') {
    if (src[i] === String.fromCharCode(92)) { i += 2; continue; }
    if (src[i] === '$' && src[i + 1] === '{') {
      const end = matchClose(src, i + 1);
      if (end < 0) return src.length;
      i = end + 1;
      continue;
    }
    i += 1;
  }
  return i + 1;
}

/** `<Tag` 起點 → 整個元素的結束位置（含關標籤）。開頭標籤以括號／引號配對找結尾，不會在 `=>` 截斷。 */
function elementEnd(src: string, start: number, tag: string): number {
  let i = start + 1 + tag.length;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === '{') { const e = matchClose(src, i); if (e < 0) return -1; i = e + 1; continue; }
    if (ch === '"' || ch === '\'') { i = skipQuote(src, i); continue; }
    if (ch === '>') break;
    i += 1;
  }
  if (i >= src.length) return -1;
  if (src[i - 1] === '/') return i; // 自閉合
  let depth = 1;
  const re = new RegExp(`<(/?)${tag}(?![\\w.])`, 'g');
  re.lastIndex = i + 1;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    if (m[1]) {
      depth -= 1;
      if (depth === 0) { const close = src.indexOf('>', m.index); return close < 0 ? -1 : close; }
    } else {
      const e = elementEnd(src, m.index, tag);
      if (e < 0) return -1;
      if (src[e - 1] !== '/') { re.lastIndex = e + 1; continue; }
      re.lastIndex = e + 1;
    }
  }
  return -1;
}

function tokens(text: string): string[] {
  return text.split(/\s+/).filter((t) => CLASS_TOKEN.test(t));
}

/** 範圍文字裡的 class：class="…"、class={…} 內的字串常值與模板字串字面部分。 */
function extractClasses(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\bclass(?:Name)?="([^"]*)"/g)) out.push(...tokens(m[1]!));
  for (const m of text.matchAll(/\bclass(?:Name)?=\{/g)) {
    const open = m.index! + m[0].length - 1;
    const close = matchClose(text, open);
    if (close < 0) continue;
    out.push(...literalTokens(text.slice(open + 1, close)));
  }
  return out;
}

/** 運算式裡的字串常值與模板字串字面部分（緊貼 ${} 的半截 token 丟掉）。 */
function literalTokens(expr: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i]!;
    if (ch === '\'' || ch === '"') {
      const end = skipQuote(expr, i);
      out.push(...tokens(expr.slice(i + 1, end - 1)));
      i = end;
      continue;
    }
    if (ch === '`') {
      const end = skipTemplate(expr, i);
      const body = expr.slice(i + 1, end - 1);
      let flat = '';
      for (let j = 0; j < body.length; j += 1) {
        if (body[j] === '$' && body[j + 1] === '{') {
          const e = matchClose(body, j + 1);
          if (e < 0) break;
          flat += String.fromCharCode(0);
          j = e;
        } else flat += body[j];
      }
      out.push(...flat.split(/\s+/).filter((t) => !t.includes(String.fromCharCode(0))).filter((t) => CLASS_TOKEN.test(t)));
      i = end;
      continue;
    }
    i += 1;
  }
  return out;
}

/** 同檔 import 的相對路徑元件檔（.tsx）。 */
function importedComponentFile(src: string, file: string, name: string): string | null {
  const re = new RegExp(`import\\s+(?:\\{[^}]*\\b${name}\\b[^}]*\\}|${name}\\b[^;]*?)\\s+from\\s+'(\\.{1,2}/[^']+)'`);
  const m = re.exec(src);
  if (!m) return null;
  const base = resolve(dirname(file), m[1]!);
  for (const cand of [`${base}.tsx`, join(base, 'index.tsx')]) if (ALL.includes(cand)) return cand;
  return null;
}

interface Hit { where: string; cls: string; css: string }

function checkRange(file: string, src: string, text: string, label: string, hits: Hit[]): void {
  if (text.includes('legacy-ui')) return;
  for (const cls of extractClasses(text)) if (legacyOnly(cls)) hits.push({ where: `${rel(file)} ${label}`, cls, css: scoped.get(cls)! });
  for (const m of text.matchAll(/<([A-Z]\w*)/g)) {
    const child = importedComponentFile(src, file, m[1]!);
    if (!child) continue;
    const childSrc = readFileSync(child, 'utf8');
    if (childSrc.includes('legacy-ui')) continue;
    for (const cls of extractClasses(childSrc)) {
      if (legacyOnly(cls)) hits.push({ where: `${rel(file)} ${label} → ${rel(child)}`, cls, css: scoped.get(cls)! });
    }
  }
}

function portalHits(): Hit[] {
  const hits: Hit[] = [];
  for (const file of SOURCES.filter((f) => f.endsWith('.tsx'))) {
    const src = readFileSync(file, 'utf8');
    for (const tag of ['BottomSheet', 'Modal']) {
      const re = new RegExp(`<${tag}(?![\\w.])`, 'g');
      for (let m = re.exec(src); m; m = re.exec(src)) {
        const end = elementEnd(src, m.index, tag);
        if (end < 0) continue;
        checkRange(file, src, src.slice(m.index, end + 1), `<${tag}>`, hits);
      }
    }
    for (const m of src.matchAll(/\bcreatePortal\(/g)) {
      const open = m.index! + m[0].length - 1;
      const close = matchClose(src, open);
      if (close < 0) continue;
      // createPortal 的目標容器若在同檔取自或建成 .legacy-ui（例如 EventLocationPicker 的 portalHost），檔內會出現 legacy-ui 字樣，視為已包。
      if (src.includes('legacy-ui')) continue;
      checkRange(file, src, src.slice(open + 1, close), 'createPortal', hits);
    }
  }
  return hits;
}

function appendChildHits(): Hit[] {
  const hits: Hit[] = [];
  for (const file of SOURCES) {
    const src = readFileSync(file, 'utf8');
    if (!/document\.body\??\.(?:appendChild|append|prepend|insertBefore)\(/.test(src) || src.includes('legacy-ui')) continue;
    const found: string[] = [];
    for (const m of src.matchAll(/\.className\s*=\s*(['"`])([^'"`]*)\1/g)) found.push(...tokens(m[2]!));
    for (const m of src.matchAll(/\bclass="([^"]*)"/g)) found.push(...tokens(m[1]!));
    for (const m of src.matchAll(/\.classList\.add\(([^)]*)\)/g)) found.push(...literalTokens(m[1]!));
    for (const cls of found) if (legacyOnly(cls)) hits.push({ where: `${rel(file)} body.appendChild`, cls, css: scoped.get(cls)! });
  }
  return hits;
}

const escapeRe = (s: string): string => s.replace(/[$]/g, '[$]');

/**
 * body／html 狀態 class（classList.add 全部字串參數、toggle 第一個參數；同檔字串常數也解）。
 * 2026-12-03 退修（Flash P2）：只認 `document.body`／`document.documentElement`，以及同檔明確寫成
 * `const x = document.body`（或 documentElement）、`const d = document` 再 `d.body` 的別名；
 * 取代原本把任何名為 body／html／root 的變數都當成 body 的寫法（區域變數同名會誤報）。
 * 函式參數傳進來的 Document（例如 reload-safety.ts 的 `doc.body`）不認，屬未涵蓋。
 */
export function bodyStateClasses(src: string): string[] {
  const consts = new Map<string, string>();
  for (const m of src.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*'([^']*)'/g)) consts.set(m[1]!, m[2]!);
  const targets = ['document\\.body', 'document\\.documentElement'];
  for (const m of src.matchAll(/\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*document\.(?:body|documentElement)\s*[;\n]/g)) {
    targets.push(escapeRe(m[1]!));
  }
  for (const m of src.matchAll(/\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*document\s*[;\n]/g)) {
    targets.push(`${escapeRe(m[1]!)}\\.body`, `${escapeRe(m[1]!)}\\.documentElement`);
  }
  const out: string[] = [];
  const re = new RegExp(`(?<![\\w$.])(?:${targets.join('|')})\\??\\.classList\\.(add|toggle)\\(`, 'g');
  for (const m of src.matchAll(re)) {
    const open = m.index! + m[0].length - 1;
    const close = matchClose(src, open);
    if (close < 0) continue;
    const args = src.slice(open + 1, close);
    const parts = m[1] === 'toggle' ? [args.split(',')[0] ?? ''] : args.split(',');
    for (const part of parts) {
      const p = part.trim();
      const lit = /^'([^']*)'$|^"([^"]*)"$/.exec(p);
      if (lit) out.push(...tokens(lit[1] ?? lit[2] ?? ''));
      else if (consts.has(p)) out.push(...tokens(consts.get(p)!));
    }
  }
  return out;
}

function bodyStateHits(): Hit[] {
  const hits: Hit[] = [];
  for (const file of SOURCES) {
    for (const cls of bodyStateClasses(readFileSync(file, 'utf8'))) {
      if (legacyOnly(cls)) hits.push({ where: `${rel(file)} body／html classList`, cls, css: scoped.get(cls)! });
    }
  }
  return hits;
}

/**
 * 已知、待裁定，不在本卡修（2026-12-03 本測試第一次全掃描新發現，寫進 portal-scan/fix-report.md）：
 * 共用 Modal 本體同時掛 `ui-modal__body`（ui/modal.css 有樣式）與相容用的 `modal-body`；legacy/base.css 的
 * `.modal-body { padding; font-size:.88rem; color:secondary }` 改寫後對不到 body 底下的共用 Modal。目前外觀由 ui-modal__body 決定，
 * 要不要讓舊版 .modal-body 樣式生效屬外觀決定。裁定後從這裡拿掉。
 */
const KNOWN = new Set<string>(['src/ui/Modal.tsx createPortal: .modal-body']);

const fmt = (hits: Hit[]): string[] => [...new Set(hits
  .filter((h) => !KNOWN.has(`${h.where}: .${h.cls}`))
  .map((h) => `${h.where}: .${h.cls}（只在 ${h.css} 經改寫後的 .legacy-ui 規則）`))];

describe('掛到 body 的元件用到的 class，規則不能只存在 legacy/ 目錄（經 legacy-css-scope 處理後判斷）', () => {
  it('掃描器本身：開頭標籤遇到 => 不截斷、模板字串只取字面部分、狀態 class 解得出常數', () => {
    const src = 'const OPEN = \'x-open\';\n<Modal onClose={() => a > b} class="m1" footer={<div class={`f1 ${c} f2-${d}`}>ok</div>}><p className="m2" /></Modal>\ndocument.body.classList.add(\'s1\', OPEN); const html = document.documentElement;\nhtml.classList.toggle(\'s2\', on);';
    const start = src.indexOf('<Modal');
    const end = elementEnd(src, start, 'Modal');
    const text = src.slice(start, end + 1);
    expect(text.endsWith('</Modal>')).toBe(true);
    expect(extractClasses(text).sort()).toEqual(['f1', 'm1', 'm2']);
    expect(bodyStateClasses(src).sort()).toEqual(['s1', 's2', 'x-open']);
    expect(isLegacyCssFile('/x/src/styles/legacy/message.css')).toBe(true);
    expect(isLegacyCssFile('/x/src/styles/legacy-body-state.css')).toBe(false);
  });

  it('狀態 class 只認 document.body／documentElement 與同檔明確別名；區域變數 body／html／root 不觸發', () => {
    const local = [
      'function f(body: HTMLElement, root: HTMLElement) { body.classList.add(\'not-body\'); root.classList.toggle(\'not-root\'); }',
      'const html = makePanel(); html.classList.add(\'not-html\');',
      'el.document.body.classList.add(\'not-doc\');',
    ].join('\n');
    expect(bodyStateClasses(local)).toEqual([]);
    const aliased = 'const b = document.body;\nconst d = document;\nb.classList.add(\'via-const\'); d.documentElement.classList.toggle(\'via-doc\', on);';
    expect(bodyStateClasses(aliased).sort()).toEqual(['via-const', 'via-doc']);
  });

  it('isLegacyCssFile 邊界：undefined、反斜線路徑、legacy 子資料夾', () => {
    const bs = String.fromCharCode(92);
    expect(isLegacyCssFile(undefined)).toBe(false);
    expect(isLegacyCssFile('')).toBe(false);
    expect(isLegacyCssFile(['C:', 'repo', 'src', 'styles', 'legacy', 'message.css'].join(bs))).toBe(true);
    expect(isLegacyCssFile(['C:', 'repo', 'src', 'styles', 'legacy-body-state.css'].join(bs))).toBe(false);
    expect(isLegacyCssFile('/repo/src/styles/legacy/sub/x.css')).toBe(false);
    expect(isLegacyCssFile('/repo/src/styles/legacy/x.scss')).toBe(false);
  });

  it('body／html 上的狀態 class', () => {
    expect(fmt(bodyStateHits())).toEqual([]);
  });

  it('<BottomSheet>／<Modal>／createPortal 範圍內（含 props、子元素、一層子元件）的 class', () => {
    expect(fmt(portalHits())).toEqual([]);
  });

  it('已知待裁定清單仍然成立（修好或裁定後要從 KNOWN 拿掉）', () => {
    const all = [...portalHits(), ...bodyStateHits(), ...appendChildHits()].map((h) => `${h.where}: .${h.cls}`);
    for (const k of KNOWN) expect(all).toContain(k);
  });

  it('直接 document.body.appendChild 的元素 class', () => {
    expect(fmt(appendChildHits())).toEqual([]);
  });
});
