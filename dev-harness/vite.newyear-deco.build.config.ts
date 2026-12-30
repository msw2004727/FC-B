// 跨年風格預覽：打包成一個可離線開的 HTML（假資料、不連任何服務，不參與正式 build）。
// 用法：NY_OUT=<輸出資料夾> node node_modules/vite/bin/vite.js build --config dev-harness/vite.newyear-deco.build.config.ts
import { defineConfig, type Plugin } from 'vite';
import preact from '@preact/preset-vite';
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import { legacyCssScope } from '../scripts/legacy-css-scope.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const src = (p: string): string => fileURLToPath(new URL(`../src/${p}`, import.meta.url));
const data = (p: string, type: string): string => `data:${type};base64,${readFileSync(`${root}/public${p}`).toString('base64')}`;

/** 只留繁中字典；圖檔改內嵌。 */
const slim: Plugin = {
  name: 'ny-slim',
  enforce: 'pre',
  load(id) {
    const p = id.split('?')[0]!.replace(/\\/g, '/');
    if (/\/(locales|messages|legacy)\/[\w-]+\.json$/.test(p) && !p.endsWith('/zh-TW.json')) return '{}';
    return null;
  },
  transform(code, id) {
    if (!id.replace(/\\/g, '/').endsWith('/src/ui/TopBar.tsx')) return null;
    return code
      .replace("'/assets/logo-black.webp'", `'${data('/assets/logo-black.webp', 'image/webp')}'`)
      .replace("'/assets/logo-white.webp'", `'${data('/assets/logo-white.webp', 'image/webp')}'`)
      .replace('"/img/chat.png"', `"${data('/img/chat.png', 'image/png')}"`);
  },
};
/** 預覽不得帶 Firebase：SDK 與 data/firebase.ts 全換成同名的空殼，呼叫就丟錯。 */
const noFirebase: Plugin = {
  name: 'ny-no-firebase',
  enforce: 'pre',
  resolveId(id) {
    return /^@?firebase\//.test(id) ? `\0fb:${id}` : null;
  },
  async load(id) {
    const shell = (names: string[]): string =>
      `const no = () => { throw new Error('preview: no backend'); };\n${[...new Set(names)].filter((n) => n !== 'default').map((n) => `export const ${n} = no;`).join('\n')}`;
    if (id.startsWith('\0fb:')) return shell(Object.keys(await import(id.slice(4))));
    if (id.replace(/\\/g, '/').endsWith('/src/data/firebase.ts')) {
      const names = [...readFileSync(id, 'utf8').matchAll(/^export (?:async )?(?:function|const|let|class) (\w+)/gm)].map((m) => m[1]!);
      return shell(names.filter((n) => !/^getFirebase(Core)?$/.test(n))) + '\nexport const getFirebase = async () => ({ db: {} });\nexport const getFirebaseCore = getFirebase;';
    }
    return null;
  },
};
const single: Plugin = {
  name: 'ny-single',
  enforce: 'post',
  generateBundle(_o, bundle) {
    let css = '';
    let js = '';
    for (const [name, f] of Object.entries(bundle)) {
      if (name.endsWith('.css') && f.type === 'asset') { css += f.source; delete bundle[name]; }
      if (f.type === 'chunk') {
        // 只有轉出口的小片段（預覽用不到的 iOS 推播狀態）直接略過；真的有內容就停。
        if (!f.isEntry && f.code.length > 500) throw new Error(`unexpected chunk ${name}`);
        if (process.env.NY_STAT) console.log(Object.entries(f.modules).map(([m, v]) => [v.renderedLength, m] as const).sort((a, b) => b[0] - a[0]).slice(0, 45).map((v) => v.join(' ')).join('\n'));
        if (f.isEntry) js += f.code;
        delete bundle[name];
      }
    }
    for (const f of Object.values(bundle)) {
      if (f.type !== 'asset' || !f.fileName.endsWith('.html')) continue;
      f.source = String(f.source)
        .replace(/<script type="module"[^>]*><\/script>/, '')
        .replace(/<link rel="(stylesheet|modulepreload)"[^>]*>/g, '')
        .replace('</head>', () => `<style>${css}</style></head>`)
        .replace('</body>', () => `<script type="module">const __VITE_PRELOAD__ = [];${js.replace(/<\/script/g, '<\\/script')}</script></body>`);
    }
  },
};

export default defineConfig({
  root,
  publicDir: false,
  envDir: fileURLToPath(new URL('.', import.meta.url)),
  cacheDir: fileURLToPath(new URL('../.vite-harness-cache', import.meta.url)),
  plugins: [noFirebase, slim, preact(), single],
  css: { postcss: { plugins: [legacyCssScope()] } },
  resolve: {
    alias: [
      { find: /^@\/data\/firestore-sdk$/, replacement: src('dev/newyear-stubs/firestore-sdk.ts') },
      { find: /^@\/features\/profile\/data\/viewer$/, replacement: src('dev/xmas-stubs/viewer.ts') },
      { find: /^@\/features\/admin-users\/data\/viewer-ready$/, replacement: src('dev/xmas-stubs/viewer-ready.ts') },
      { find: '@', replacement: src('').replace(/[\\/]$/, '') },
    ],
  },
  build: {
    outDir: process.env.NY_OUT!,
    emptyOutDir: false,
    target: ['chrome87', 'safari14'],
    assetsInlineLimit: 1e8,
    cssCodeSplit: false,
    modulePreload: false,
    rolldownOptions: { input: `${root}/dev-harness/newyear-deco.html`, output: { codeSplitting: false } },
  },
});
