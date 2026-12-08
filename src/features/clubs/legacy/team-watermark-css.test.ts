import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postcss, { type Rule } from 'postcss';
import { describe, expect, it } from 'vitest';

// 站長 12-07 俱樂部卡右側破框浮水印（D 封面佔右半；無封面退回 A 名稱巨字）：jsdom 不套 CSS，這裡靜態守住規則。
const css = readFileSync(resolve(process.cwd(), 'src/features/clubs/legacy/team.css'), 'utf8');
const rules = new Map<string, Record<string, string>>();
postcss.parse(css).walkRules((rule: Rule) => {
  const decls: Record<string, string> = {};
  rule.walkDecls((d) => { decls[d.prop] = d.value; });
  for (const sel of rule.selectors) rules.set(sel, { ...(rules.get(sel) ?? {}), ...decls });
});
const get = (sel: string): Record<string, string> => {
  const r = rules.get(sel);
  if (!r) throw new Error(`找不到 ${sel}`);
  return r;
};

describe('team.css：俱樂部卡破框浮水印', () => {
  it('只套俱樂部列表，四種分類都有淺色與深色字色', () => {
    for (const cat of ['competitive', 'education', 'leisure', 'none']) {
      expect(get(`#page-teams .tc-card.tc-row[data-cat="${cat}"]`)['--tc-wm-color']).toMatch(/^#[0-9a-f]{6}$/i);
      expect(get(`[data-theme="dark"] #page-teams .tc-card.tc-row[data-cat="${cat}"]`)['--tc-wm-color']).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('封面浮水印佔右半、超出卡邊、在內容下層且不可點', () => {
    const cover = get('#page-teams .tc-card.tc-row > .tc-wm-cover');
    expect(cover.left).toBe('50%');
    expect(cover.position).toBe('absolute');
    expect(cover['z-index']).toBe('1');
    expect(cover['background-image']).toBe('var(--tc-wm-img)');
    expect(cover['pointer-events']).toBe('none');
    expect(cover['-webkit-mask-image']).toBe(cover['mask-image']);
    for (const side of ['top', 'right', 'bottom']) expect(cover[side]).toMatch(/^-/);
  });

  it('名稱巨字從右側 1/3 起、不換行、依分類色、在內容下層', () => {
    const wm = get('#page-teams .tc-card.tc-row > .tc-wm');
    expect(wm.position).toBe('absolute');
    expect(wm.left).toBe('66.667%');
    expect(wm['white-space']).toBe('nowrap');
    expect(wm.color).toMatch(/^var\(--tc-wm-color/);
    expect(wm['z-index']).toBe('1');
    expect(wm['pointer-events']).toBe('none');
    expect(get('#page-teams .tc-card.tc-row > :not(.tc-wm):not(.tc-wm-cover)')['z-index']).toBe('2');
  });
});
