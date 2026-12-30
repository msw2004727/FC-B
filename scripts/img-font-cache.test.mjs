// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const config = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8');

describe('SPEED-1-7 /img 與 /fonts 短快取', () => {
  it('固定檔名用一天快取加 stale-while-revalidate，且能蓋過內測全站 no-cache', () => {
    for (const path of ['/img/*', '/fonts/*']) {
      const at = config.indexOf(`'${path}'`);
      expect(at).toBeGreaterThan(config.indexOf("'/assets/*',"));
      const block = config.slice(at, at + 220);
      expect(block).toContain('! Cache-Control');
      expect(block).toContain('Cache-Control: public, max-age=86400, stale-while-revalidate=86400');
      expect(block).not.toContain('immutable');
    }
    // 內測段（或只有 /*）在前、共同段在後：後面的規則才蓋得過 /* 的 no-cache。
    expect(config).toContain("const lines = [...(enabled ? INTERNAL_TEST_HEADERS : ['/*']), `  Content-Security-Policy: ${FRAME_POLICY}`, ...COMMON_HEADERS];");
  });
});

describe('預設活動封面 7 天快取（列表縮圖 A 案）', () => {
  it.each(['/LOGO/Nocoverimage%20set.png', '/LOGO/event-default-cover.jpg'])('%s：7 天、不用 immutable，並蓋過內測全站 no-cache', (path) => {
    const at = config.indexOf(`'${path}',`);
    expect(at).toBeGreaterThan(config.indexOf("'/assets/*',"));
    const block = config.slice(at, at + 120);
    expect(block).toContain('! Cache-Control');
    expect(block).toContain('Cache-Control: public, max-age=604800');
    expect(block).not.toContain('immutable');
    expect(config).not.toContain("'/LOGO/*'");
  });
});
