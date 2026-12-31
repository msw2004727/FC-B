import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('iPhone 輸入框字級', () => {
  it('iOS 規則同時涵蓋 input、select、textarea，並蓋得過行內字級', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/legacy-input-zoom.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const rule = /@supports \(-webkit-touch-callout: none\) \{\s*([^{}]+)\{([^{}]*)\}/.exec(css);
    expect(rule).not.toBeNull();
    const [, selectors = '', body = ''] = rule!;
    for (const tag of ['input', 'select', 'textarea']) expect(selectors).toMatch(new RegExp(`(^|,)\\s*${tag}:not`));
    expect(body.trim()).toBe('font-size: max(16px, 1rem) !important;');
  });
});
