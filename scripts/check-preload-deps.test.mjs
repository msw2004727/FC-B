import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  evaluatePreloadDeps,
  inspectPreloadDeps,
  listDynamicImports,
  listStaticImports,
  readMapDepsTable,
  renderPreloadDepsReport,
} from './check-preload-deps.mjs';

// 照 Vite 8／rolldown 實際輸出的樣子寫（依賴表在檔頭，import 用反引號）。
const table = (list) => `const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=${JSON.stringify(list)})))=>i.map(i=>d[i]);`;

function makeDist(files) {
  const dir = mkdtempSync(path.join(tmpdir(), 'preload-deps-'));
  mkdirSync(path.join(dir, 'assets'));
  writeFileSync(path.join(dir, 'index.html'), '<script type="module" crossorigin src="/assets/index-E.js"></script>');
  for (const [name, body] of Object.entries(files)) {
    if (body !== undefined) writeFileSync(path.join(dir, 'assets', name), body);
  }
  return dir;
}

// 入口靜態 import shared；入口動態載入 Page；Page 靜態 import shared 與 dep。
const GOOD = {
  'index-E.js': `${table(['assets/Page-P.js', 'assets/dep-A.js', 'assets/Page-P.css'])}import{a as e}from"./shared-S.js";l(()=>import(\`./Page-P.js\`),__vite__mapDeps([0,1,2]));`,
  'shared-S.js': 'import"./runtime-R.js";export const a=1;',
  'runtime-R.js': 'export{};',
  'Page-P.js': 'import{a}from"./shared-S.js";import{b}from"./dep-A.js";export default 1;',
  'dep-A.js': 'export const b=2;',
  'Page-P.css': '.x{}',
};

describe('check-preload-deps（入口瘦身 C1，§3.1538）', () => {
  it('解析靜態 import、字面動態 import 與 m.f 檔名表', () => {
    expect(listStaticImports(GOOD['Page-P.js'])).toEqual(['shared-S.js', 'dep-A.js']);
    expect(listStaticImports(GOOD['shared-S.js'])).toEqual(['runtime-R.js']);
    expect(listStaticImports(GOOD['index-E.js'])).toEqual(['shared-S.js']);
    expect(listDynamicImports(GOOD['index-E.js'])).toEqual(['Page-P.js']);
    expect(readMapDepsTable(GOOD['index-E.js'])).toEqual(['assets/Page-P.js', 'assets/dep-A.js', 'assets/Page-P.css']);
    expect(readMapDepsTable('export{}')).toBeNull();
    expect(() => readMapDepsTable('__vite__mapDeps([0])')).toThrow('解析不出 m.f');
  });

  it('濾掉的都在入口閉包內：通過', () => {
    const dir = makeDist(GOOD);
    try {
      const r = inspectPreloadDeps(dir, '/assets/index-E.js');
      expect(r.problems).toEqual([]);
      expect(r.ok).toBe(true);
      expect(r.entryClosure).toEqual(['assets/index-E.js', 'assets/runtime-R.js', 'assets/shared-S.js']);
      expect(r.tables).toBe(1);
      expect(renderPreloadDepsReport(r)).toContain('結果：通過');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('表裡還有入口閉包內的 JS（沒套濾法）：失敗', () => {
    const files = { ...GOOD, 'index-E.js': GOOD['index-E.js'].replace('"assets/dep-A.js"', '"assets/dep-A.js","assets/shared-S.js"') };
    const dir = makeDist(files);
    try {
      const r = inspectPreloadDeps(dir, '/assets/index-E.js');
      expect(r.ok).toBe(false);
      expect(r.problems.join('\n')).toContain('仍含入口閉包內的 JS');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('濾掉了入口閉包以外的依賴（dep-A 不見）：失敗', () => {
    const files = { ...GOOD, 'index-E.js': GOOD['index-E.js'].replace(',"assets/dep-A.js"', '') };
    const dir = makeDist(files);
    try {
      const r = inspectPreloadDeps(dir, '/assets/index-E.js');
      expect(r.ok).toBe(false);
      expect(r.problems.join('\n')).toContain('需要的 assets/dep-A.js 不在依賴表');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('表裡的檔不存在、靜態 import 斷鏈、入口不存在、表格式變了：失敗', () => {
    const missingCss = makeDist({ ...GOOD, 'Page-P.css': undefined });
    const broken = makeDist({ ...GOOD, 'runtime-R.js': undefined });
    const badTable = makeDist({ ...GOOD, 'index-E.js': 'l(()=>import(`./Page-P.js`),__vite__mapDeps([0]));' });
    try {
      expect(inspectPreloadDeps(missingCss, '/assets/index-E.js').problems.join('\n')).toContain('列了不存在的檔：assets/Page-P.css');
      expect(inspectPreloadDeps(broken, '/assets/index-E.js').problems.join('\n')).toContain('指向不存在的 chunk：assets/runtime-R.js');
      expect(inspectPreloadDeps(missingCss, '/assets/nope.js').ok).toBe(false);
      expect(inspectPreloadDeps(badTable, '/assets/index-E.js').problems.join('\n')).toContain('解析不出 m.f');
      expect(inspectPreloadDeps(missingCss, 'bad').ok).toBe(false);
    } finally {
      for (const d of [missingCss, broken, badTable]) rmSync(d, { recursive: true, force: true });
    }
  });

  it('出現抓不到的 import 寫法（子目錄、外部套件、非字面 import()）：失敗；字串裡的 from 不誤判', () => {
    const cases = [
      `${GOOD['Page-P.js']}import"./sub/x.js";`,
      `${GOOD['Page-P.js']}import{c}from"lib";`,
      `${GOOD['Page-P.js']}const m=import(name);`,
    ];
    for (const body of cases) {
      const dir = makeDist({ ...GOOD, 'Page-P.js': body });
      try {
        expect(inspectPreloadDeps(dir, '/assets/index-E.js').problems.join('\n')).toContain('無法解析的 import 寫法');
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    const prose = makeDist({ ...GOOD, 'Page-P.js': `${GOOD['Page-P.js']}const msg="Failed to read from 'Options': x";` });
    try {
      expect(inspectPreloadDeps(prose, '/assets/index-E.js').ok).toBe(true);
    } finally {
      rmSync(prose, { recursive: true, force: true });
    }
  });

  it('呼叫端執行時它的靜態閉包已載入、目標本身由 import() 下載，兩者不必在表裡', () => {
    const chunks = new Map([
      ['assets/index-E.js', { staticImports: [], dynamicImports: ['assets/Host-H.js'], mapDeps: ['assets/lib-L.js'] }],
      ['assets/Host-H.js', { staticImports: ['assets/lib-L.js'], dynamicImports: ['assets/T-T.js'], mapDeps: null }],
      ['assets/lib-L.js', { staticImports: [], dynamicImports: [], mapDeps: null }],
      ['assets/T-T.js', { staticImports: ['assets/lib-L.js', 'assets/Host-H.js'], dynamicImports: [], mapDeps: null }],
    ]);
    const r = evaluatePreloadDeps('assets/index-E.js', chunks, new Set(chunks.keys()));
    expect(r.problems).toEqual([]);
  });

  it('check-bundle-budget CLI 接上複核：依賴表沒濾時 exit 1', () => {
    const script = path.resolve(process.cwd(), 'scripts/check-bundle-budget.mjs');
    const good = makeDist(GOOD);
    const stale = makeDist({ ...GOOD, 'index-E.js': GOOD['index-E.js'].replace('"assets/dep-A.js"', '"assets/dep-A.js","assets/shared-S.js"') });
    try {
      const ok = spawnSync(process.execPath, [script, good], { encoding: 'utf8' });
      expect(ok.stdout).toContain('動態 import 依賴表複核');
      expect(ok.status).toBe(0);
      const bad = spawnSync(process.execPath, [script, stale], { encoding: 'utf8' });
      expect(bad.stdout).toContain('仍含入口閉包內的 JS');
      expect(bad.status).toBe(1);
    } finally {
      for (const d of [good, stale]) rmSync(d, { recursive: true, force: true });
    }
  });
});
