import { describe, expect, it } from 'vitest';
import { entryClosurePreload, entryStaticClosure, pruneLoadedDeps } from './entry-closure-preload.ts';

const chunk = (fileName, { isEntry = false, imports = [] } = {}) => ({
  type: 'chunk',
  fileName,
  isEntry,
  imports,
  moduleIds: [],
});

function bundle(extraEntry = false) {
  const items = [
    chunk('assets/index-E.js', { isEntry: true, imports: ['assets/shared-S.js'] }),
    chunk('assets/shared-S.js', { imports: ['assets/runtime-R.js'] }),
    chunk('assets/runtime-R.js'),
    chunk('assets/Page-P.js', { imports: ['assets/shared-S.js', 'assets/dep-A.js'] }),
    chunk('assets/dep-A.js'),
    { type: 'asset', fileName: 'assets/Page-P.css' },
  ];
  if (extraEntry) items.push(chunk('assets/other-O.js', { isEntry: true }));
  return Object.fromEntries(items.map((c) => [c.fileName, c]));
}

describe('entry-closure-preload（入口瘦身 C1，§3.1538）', () => {
  it('入口靜態閉包含入口自己與遞迴的靜態 import，不含只被動態載入的 chunk', () => {
    expect([...entryStaticClosure(bundle())].sort()).toEqual([
      'assets/index-E.js',
      'assets/runtime-R.js',
      'assets/shared-S.js',
    ]);
  });

  it('入口 chunk 不是剛好一個時丟錯（不猜哪個入口已載入）', () => {
    expect(() => entryStaticClosure(bundle(true))).toThrow('入口 chunk 必須剛好一個');
    expect(() => entryStaticClosure({})).toThrow('入口 chunk 必須剛好一個');
  });

  it('只拿掉閉包內的 .js；CSS 即使同名在閉包內也保留，順序不變', () => {
    const loaded = new Set(['assets/shared-S.js', 'assets/x.css']);
    expect(pruneLoadedDeps(['assets/Page-P.js', 'assets/shared-S.js', 'assets/x.css', 'assets/dep-A.js', 'assets/Page-P.css'], loaded))
      .toEqual(['assets/Page-P.js', 'assets/x.css', 'assets/dep-A.js', 'assets/Page-P.css']);
  });

  it('外掛：generateBundle 之後才濾 JS 依賴表；HTML 不動；沒有閉包時丟錯；buildStart 會清掉上次的閉包', () => {
    const { plugin, resolveDependencies } = entryClosurePreload();
    const deps = ['assets/Page-P.js', 'assets/shared-S.js', 'assets/runtime-R.js', 'assets/dep-A.js', 'assets/Page-P.css'];
    expect(() => resolveDependencies('assets/Page-P.js', deps, { hostId: 'assets/index-E.js', hostType: 'js' }))
      .toThrow('還沒有 bundle 閉包');
    expect(plugin.apply).toBe('build');
    expect(plugin.generateBundle.order).toBe('pre');
    plugin.generateBundle.handler({}, bundle());
    expect(resolveDependencies('assets/Page-P.js', deps, { hostId: 'assets/index-E.js', hostType: 'js' }))
      .toEqual(['assets/Page-P.js', 'assets/dep-A.js', 'assets/Page-P.css']);
    expect(resolveDependencies('assets/Page-P.js', deps, { hostId: 'index.html', hostType: 'html' })).toBe(deps);
    plugin.buildStart();
    expect(() => resolveDependencies('assets/Page-P.js', deps, { hostId: 'assets/index-E.js', hostType: 'js' }))
      .toThrow('還沒有 bundle 閉包');
  });
});
