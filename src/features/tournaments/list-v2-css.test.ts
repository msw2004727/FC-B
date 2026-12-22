import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postcss, { type Rule } from 'postcss';
import { describe, expect, it } from 'vitest';

// jsdom 不套 CSS。外部卡名稱不截斷、色票子集同值、沒有深色專屬規則，用靜態規則守住（寫法同 tournaments-glass-css.test.ts）。

interface Flat { selector: string; decls: Record<string, string> }

function flat(rel: string): Flat[] {
  const path = resolve(process.cwd(), rel);
  const root = postcss.parse(readFileSync(path, 'utf8'));
  const out: Flat[] = [];
  root.walkRules((rule: Rule) => {
    const decls: Record<string, string> = {};
    rule.walkDecls((d) => { decls[d.prop] = d.value; });
    for (const selector of rule.selectors) out.push({ selector, decls });
  });
  return out;
}

const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

function decls(body: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of body.matchAll(/(--d2-[\w-]+)\s*:\s*([^;]+);/g)) out.set(m[1] ?? '', (m[2] ?? '').trim());
  return out;
}

/** 某支檔裡選擇器清單含 `selector` 的那一條規則宣告的 --d2-*（同名只取第一次）。 */
function tokensOf(rel: string, selector: string): Map<string, string> {
  const css = withoutComments(readFileSync(resolve(process.cwd(), rel), 'utf8')).replace(/@import[^;]*;/g, '');
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sels = (m[1] ?? '').split(',').map((x) => x.trim().replace(/\s+/g, ' '));
    if (sels.includes(selector)) return decls(m[2] ?? '');
  }
  return new Map();
}

describe('list-v2.css：清單頁新外觀（清-3）', () => {
  const REL = 'src/features/tournaments/list-v2.css';
  const rules = flat(REL);
  const raw = withoutComments(readFileSync(resolve(process.cwd(), REL), 'utf8'));

  // 意圖沿用改寫前那一條：外部賽事名稱是外面來的內容，可以換行、不截斷（先前刻意定的）。
  // 站長 11-22 外部清單改回大卡片：編輯鈕壓在封面右上角，管理者看到的名稱也不再單行省略（取代顧問 §3.494 的管理者列例外）。
  it('外部卡名稱不在任何省略或不換行規則裡', () => {
    const names = rules.filter((rule) => rule.selector.includes('.cpl-xcard__name'));
    expect(names.length).toBeGreaterThan(0);
    for (const rule of names) {
      expect(rule.decls['text-overflow'], rule.selector).not.toBe('ellipsis');
      expect(rule.decls['white-space'], rule.selector).not.toBe('nowrap');
    }
    expect(names.some((rule) => rule.decls['overflow-wrap'] === 'break-word')).toBe(true);
    expect(raw).not.toMatch(/cpl-xrow--edit|cpl-xrow__name|cpl-xlist/);
  });

  it('色票子集：同名變數與 competitions.css 淺色、深色逐字同值；兩個主題的變數名稱一致', () => {
    const light = tokensOf(REL, '.tournaments-root[data-d2]');
    const dark = tokensOf(REL, '[data-theme="dark"] .tournaments-root[data-d2]');
    const compLight = tokensOf('src/features/competitions/competitions.css', '.tournaments-root[data-d2]');
    const compDark = tokensOf('src/features/competitions/competitions.css', '[data-theme="dark"] .tournaments-root[data-d2]');
    expect(light.size).toBeGreaterThan(10);
    expect([...dark.keys()].sort()).toEqual([...light.keys()].sort());
    let shared = 0;
    for (const [name, value] of light) {
      if (!compLight.has(name)) continue;
      shared += 1;
      expect(value, name).toBe(compLight.get(name));
      // competitions.css 深色那條沒寫的變數沿用淺色值
      expect(dark.get(name), `${name}（深色）`).toBe(compDark.get(name) ?? compLight.get(name));
    }
    expect(shared).toBeGreaterThanOrEqual(16);
  });

  it('深色專屬規則只有色票那一條（含確認框那個選擇器）；沒有 !important、color-mix、backdrop-filter、:has(、:is(', () => {
    const darkRules = rules.filter((rule) => rule.selector.startsWith('[data-theme="dark"]'));
    expect(darkRules.map((rule) => rule.selector)).toEqual([
      '[data-theme="dark"] .tournaments-root[data-d2]',
      '[data-theme="dark"].cp-danger-confirm #app-confirm-modal',
    ]);
    expect(raw).not.toContain('!important');
    expect(raw).not.toMatch(/color-mix|backdrop-filter|:has\(|:is\(/);
  });
});

describe('下拉選單鈕（運動、站內狀態）：直接開外部那側、站內樣式還沒載到時也是玻璃外觀', () => {
  const rules = flat('src/features/tournaments/list-v2.css');
  const merged = (selector: string) => Object.assign({}, ...rules.filter((rule) => rule.selector === selector).map((rule) => rule.decls)) as Record<string, string>;

  it('蓋掉共用次要鈕的藍框／琥珀框、底色與字色', () => {
    expect(merged('.d2-dd > .d2-dd__btn::before')['border-color']).toBe('transparent');
    expect(merged('#page-tournaments .d2-dd__btn::before')).toMatchObject({ background: 'var(--d2-glass-gloss), var(--d2-glass-base)', 'box-shadow': 'var(--d2-glass-sh)' });
    expect(merged('.d2-dd > .d2-dd__btn')).toMatchObject({ color: 'var(--d2-text)', 'font-size': '13px', 'font-weight': '600' });
    expect(merged('.d2-dd__btn > .ui-button__label')['white-space']).toBe('nowrap');
  });

  it('展開與已選的選中色排在玻璃底之後（同權重才蓋得過）', () => {
    const at = (selector: string) => rules.findIndex((rule) => rule.selector === selector);
    const base = at('#page-tournaments .d2-dd__btn::before');
    expect(base).toBeGreaterThanOrEqual(0);
    for (const state of ['[aria-expanded="true"]', '[data-on]']) {
      expect(at(`#page-tournaments .d2-dd__btn${state}::before`), state).toBeGreaterThan(base);
      expect(merged(`#page-tournaments .d2-dd__btn${state}::before`).background, state).toBe('var(--d2-seg-on)');
    }
  });

  it('--d2-seg-on 含純色，只能單獨當 background：後面再疊一層整條會失效', () => {
    for (const rule of [...rules, ...flat('src/features/competitions/competitions.css')]) {
      expect(rule.decls.background ?? '', rule.selector).not.toMatch(/var\(--d2-seg-on\)\s*,/);
    }
  });

  it('面板最小高度容得下整個運動選單（舊站 .page 會裁掉超出的部分）', () => {
    const menu = parseInt(merged('#page-tournaments .cpl-headdd .d2-menu')['max-height'] ?? '', 10);
    const panel = parseInt(merged('#page-tournaments .cpl-panel')['min-height'] ?? '', 10);
    // 選單離按鈕 6；按鈕下緣到面板頂＝標題列下方 8＋分類列 40＋間距 10。
    expect(panel).toBeGreaterThanOrEqual(menu + 6 - 58);
  });
});
