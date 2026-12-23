import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { buildTeamThemeVars } from '../data/team-theme-palette';

const read = (rel: string): string => readFileSync(resolve(process.cwd(), 'src/features/clubs', rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe('team-theme.css：俱樂部主題色（站長 12-23）', () => {
  const css = read('legacy/team-theme.css');

  it('每條規則只套有主題色的俱樂部頁或大廳卡片，沒設主題色的不受影響', () => {
    postcss.parse(css).walkRules((rule) => {
      for (const sel of rule.selectors) expect(sel).toMatch(/\.td-v2-shell\.has-theme\[data-cat\]|#page-teams \.tc-card\.tc-row\.tc-themed\[data-team-id\]/);
    });
  });

  it('大廳卡的主題色權重一定高於 teams-glass.css（正式打包後本檔排在前面，不能靠順序）', () => {
    // 只算 class／屬性／偽類（兩邊都有同一個 #page-teams）；:not(x) 以內容計一個。
    const weight = (sel: string): number => (sel.replace(/:not\(([^)]*)\)/g, '$1').match(/\.[\w-]+|\[[^\]]+\]|:hover/g) ?? []).length;
    const card = /\.tc-card\.tc-row[^ ]*$/;
    const list = (source: string): Array<{ sel: string; props: string[] }> => {
      const out: Array<{ sel: string; props: string[] }> = [];
      postcss.parse(source).walkRules((rule) => {
        const props: string[] = [];
        rule.walkDecls((d) => { props.push(d.prop); });
        for (const sel of rule.selectors) if (card.test(sel)) out.push({ sel, props });
      });
      return out;
    };
    const dark = (sel: string): boolean => sel.startsWith('[data-theme="dark"]');
    const base = '#page-teams .tc-card.tc-row.tc-themed[data-team-id]:not(.tc-attention-effect)';
    for (const theme of ['', '[data-theme="dark"] ']) {
      const rivals = list(read('legacy/teams-glass.css'))
        .filter(({ sel }) => dark(sel) === (theme !== '') && !/\.tc-attention-effect(?!\))/.test(sel));
      expect(rivals.length).toBeGreaterThanOrEqual(4);
      expect(list(css).map((r) => r.sel)).toContain(theme + base);
      for (const { sel } of rivals) expect(weight(theme + base), sel).toBeGreaterThan(weight(sel));
    }
  });

  it('用到的 --tt-* 都由配色函式提供，不用 color-mix', () => {
    const provided = Object.keys(buildTeamThemeVars('#123456')!);
    const used = new Set(css.match(/var\(--tt-[\w-]+/g)!.map((v) => v.slice(4)));
    for (const name of used) expect(provided).toContain(name);
    expect(css).not.toMatch(/color-mix/);
  });

  it('光跡卡外框不被主題色蓋掉；已加入、審核中的按鈕維持狀態色', () => {
    postcss.parse(css).walkRules((rule) => {
      if (rule.selector.includes('.tc-attention-effect::after')) rule.walkDecls((d) => { expect(d.prop).toBe('background'); });
    });
    expect(css).toContain('.td-v2-cta-primary:not(.joined):not(.pending)');
  });

  it('封面遮罩四種分類共用一條中性黑，不再依分類染色', () => {
    const shades: string[] = [];
    postcss.parse(read('legacy/team-detail-poster.css')).walkRules((rule) => {
      if (/td-v2-hero-shade/.test(rule.selector)) shades.push(rule.selector);
      if (/td-v2-hero-(shade|media|motif)|td-v2-kicker/.test(rule.selector)) expect(rule.toString()).not.toMatch(/--tp-/);
    });
    expect(shades).toEqual(['.td-v2-shell[data-cat] .td-v2-hero-shade']);
  });
});
