/**
 * 上線前在本機寫 release-stage.json。只讀線上檔案，不部署、不提交。
 *   node scripts/release-prepare.mjs hold <線上網址>   重建線上那一版、逐檔比對、寫下雜湊
 *   node scripts/release-prepare.mjs switch|direct
 *   node scripts/release-prepare.mjs check <線上網址> <分支>   推送前一刻跑，用 && 接 git push
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STAGE_FILE, assertReadyToPush, digestOf, hashDir, parseStage, rebuildPrevious, resolveStage } from './release-stage.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
/** 平台設定檔不對外提供，只能用重建的那份。 */
const PRIVATE = ['_headers', '_redirects', '_routes.json', '_worker.js'];
const [kind, site, branch] = process.argv.slice(2);
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const save = (data) => writeFileSync(path.join(root, STAGE_FILE), `${JSON.stringify(data, null, 2)}\n`);

if (kind === 'direct') save({ stage: 'direct' });
else if (kind === 'switch') {
  const held = parseStage(readFileSync(path.join(root, STAGE_FILE), 'utf8'));
  if (held.stage !== 'hold') throw new Error('目前不是放檔狀態，不能切換');
  save({ ...held, stage: 'switch' });
} else if (kind === 'check' && site && branch) {
  if (git('status', '--porcelain', '--untracked-files=no')) throw new Error('還有沒提交的改動');
  const stage = resolveStage(root);
  if (stage.stage === 'direct') throw new Error('這次不是分兩段上線');
  const count = await assertReadyToPush({
    stage,
    parent: git('rev-parse', 'HEAD^'),
    tip: git('ls-remote', 'origin', `refs/heads/${branch}`).split(/\s/)[0],
    get: async (file) => {
      const response = await fetch(`${site}/${file}`, { cache: 'no-store', signal: AbortSignal.timeout(30_000) });
      return { status: response.status, type: response.headers.get('content-type') ?? '', text: await response.text() };
    },
  });
  console.log(stage.stage === 'hold' ? '可以推送放檔' : `可以推送切換：${count} 個新檔都在`);
} else if (kind === 'hold' && site) {
  const get = async (file) => {
    const url = file === 'index.html' ? '' : file.replace(/\.html$/, '').split('/').map(encodeURIComponent).join('/');
    const response = await fetch(`${site}/${url}`, { signal: AbortSignal.timeout(30_000) });
    if (response.status !== 200) throw new Error(`線上抓不到 ${file}（${response.status}）`);
    return Buffer.from(await response.arrayBuffer());
  };
  const live = JSON.parse(await get('version.json'));
  const prev = execFileSync('git', ['rev-parse', `${live.sha}^{commit}`], { cwd: root, encoding: 'utf8' }).trim();
  execFileSync('git', ['merge-base', '--is-ancestor', prev, 'HEAD'], { cwd: root });
  const hashes = hashDir(rebuildPrevious(root, { prev, build: live.build }));
  const different = [];
  const queue = [...hashes.keys()].filter((file) => !PRIVATE.includes(file));
  await Promise.all(
    Array.from({ length: 16 }, async () => {
      for (let file = queue.pop(); file; file = queue.pop()) {
        const hash = createHash('sha256').update(await get(file)).digest('hex');
        if (hash !== hashes.get(file)) different.push(file);
        hashes.set(file, hash);
      }
    }),
  );
  rmSync(path.join(root, '.release-prev'), { recursive: true, force: true });
  // Windows 重建的 sw.js 預存清單排序和平台不同，記線上那份；其他檔有差就不能用這個方法上線。
  const unexpected = different.filter((file) => file !== 'sw.js');
  if (unexpected.length > 0) throw new Error(`重建的檔案和線上不同：${unexpected.join('、')}`);
  save({ stage: 'hold', prev, build: live.build, files: hashes.size, digest: digestOf(hashes) });
  console.log(`已寫入 ${STAGE_FILE}：現行版 ${live.version}（${prev.slice(0, 7)}），${hashes.size} 檔相符`);
} else throw new Error('用法：hold <線上網址>｜switch｜direct｜check <線上網址> <分支>');
