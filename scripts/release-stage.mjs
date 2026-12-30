/**
 * release-stage.mjs — 兩段式上線：先放新檔、首頁不動（hold），確認到齊後再切換（switch）。
 *
 * 開關在 release-stage.json：
 * - direct：一次換完（急修用；也是平常的預設）。
 * - hold：輸出＝線上現行版全部檔案＋新版 assets/ 裡現行版沒有的檔（程式、樣式、圖片）。首頁、背景程式、version.json 都是現行版。
 * - switch：輸出＝新版＋現行版 assets/ 裡新版沒有的檔（留給還開著的舊分頁）。
 *
 * 現行版的檔案不從網站下載（_headers、_worker.js 等本來就抓不到），改用同一個提交、同一個建置編號重建，
 * 再和上線前記下的雜湊比對，差一個位元組就讓建置失敗，線上維持原樣。
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const STAGE_FILE = 'release-stage.json';
const CONFIG_FILE = 'public/runtime-config.json';
/** Pages 免費方案單次部署上限 20,000 檔、單檔 25 MiB；平常約 700 檔，遠低於上限就先停下來看。 */
export const MAX_FILES = 5_000;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
const HASHED = /^assets\/[^/]+-[A-Za-z0-9_-]{8}\.(?:js|css)$/;

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
export const isHashedFile = (file) => HASHED.test(file);
/** 兩版可以並存的檔：assets/ 裡除了網頁以外的全部，含打包出來的圖片。 */
export const isAsset = (file) => file.startsWith('assets/') && !file.endsWith('.html');
export const markerName = (sha) => `assets/release-hold-${sha.slice(0, 7)}.json`;

export function listFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)).replace(/\\/g, '/'))
    .sort((a, b) => (a < b ? -1 : 1));
}

/** Map<檔名, 雜湊> → 一個總雜湊。 */
export function digestOf(hashes) {
  const lines = [...hashes].sort(([a], [b]) => (a < b ? -1 : 1)).map(([file, hash]) => `${file}\0${hash}\n`);
  return sha256(lines.join(''));
}

export const hashDir = (dir) => new Map(listFiles(dir).map((file) => [file, sha256(readFileSync(path.join(dir, file)))]));

export function parseStage(text) {
  const data = JSON.parse(text);
  const keys = Object.keys(data).sort().join();
  if (data.stage === 'direct' && keys === 'stage') return data;
  if (
    (data.stage === 'hold' || data.stage === 'switch') &&
    keys === 'build,digest,files,prev,stage' &&
    /^[0-9a-f]{40}$/.test(data.prev) &&
    /^\d{12}$/.test(data.build) &&
    /^[0-9a-f]{64}$/.test(data.digest) &&
    Number.isInteger(data.files) &&
    data.files > 0
  ) {
    return data;
  }
  throw new Error(`${STAGE_FILE} 格式不對`);
}

const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const has = (root, ref) => {
  try {
    git(root, 'cat-file', '-e', `${ref}^{commit}`);
    return true;
  } catch {
    return false;
  }
};

/** 平台的副本可能只有最後一個提交，缺的補抓。 */
function ensureHistory(root, prev) {
  // 切換時要看到放檔提交的前一個，所以是兩層。
  if (!has(root, 'HEAD^^')) git(root, 'fetch', '--quiet', '--deepen=2');
  if (!has(root, prev)) git(root, 'fetch', '--quiet', '--depth=1', 'origin', prev);
}

/** 決定這次怎麼輸出；開關和提交對不上就丟錯。 */
export function resolveStage(root) {
  const text = readFileSync(path.join(root, STAGE_FILE), 'utf8');
  const stage = parseStage(text);
  if (stage.stage === 'direct') return stage;
  ensureHistory(root, stage.prev);
  const changed = git(root, 'diff', '--name-only', 'HEAD^', 'HEAD').split('\n').filter(Boolean);
  if (!changed.includes(STAGE_FILE)) {
    // 切換完成之後的一般提交：照一次換完處理，不會動到還沒切換的東西。
    if (stage.stage === 'switch') return { stage: 'direct' };
    throw new Error('正在放新檔，中間插進了別的提交：先切換，或把開關改回 direct');
  }
  if (stage.stage === 'switch') {
    if (changed.length !== 1) throw new Error(`切換的提交只能改 ${STAGE_FILE}：${changed.join('、')}`);
    const before = parseStage(git(root, 'show', `HEAD^:${STAGE_FILE}`));
    if (JSON.stringify({ ...before, stage: 'switch' }) !== JSON.stringify(stage) || before.stage !== 'hold') {
      throw new Error('切換的前一個提交不是同一次放檔');
    }
    if (!git(root, 'diff', '--name-only', 'HEAD^^', 'HEAD^').split('\n').includes(STAGE_FILE)) {
      throw new Error('切換的前一個提交不是放檔的提交');
    }
  } else if (git(root, 'show', `${stage.prev}:${CONFIG_FILE}`) !== readFileSync(path.join(root, CONFIG_FILE), 'utf8')) {
    // 緊急開關：放檔時不可把線上的值換成別的。要改就用 direct。
    throw new Error(`${CONFIG_FILE} 和現行版不同，不能分兩段上線`);
  }
  return stage;
}

/** 用同一個提交與建置編號重建現行版。放在專案資料夾裡，套件沿用外層的 node_modules。 */
export function rebuildPrevious(root, { prev, build }) {
  const work = path.join(root, '.release-prev');
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work);
  const tar = path.join(work, 'src.tar');
  git(root, 'archive', '--format=tar', '-o', tar, prev);
  execFileSync('tar', ['-xf', 'src.tar'], { cwd: work, stdio: 'inherit' });
  rmSync(tar);
  const env = { ...process.env, CF_PAGES_COMMIT_SHA: prev, FCB_BUILD_ID: build };
  // 前一版的建置設定不准平台上指定編號；這裡是照線上的編號重建，不是寫死新版的。
  delete env.CF_PAGES;
  let modules = path.join(root, 'node_modules');
  if (readFileSync(path.join(work, 'package-lock.json'), 'utf8') !== readFileSync(path.join(root, 'package-lock.json'), 'utf8')) {
    execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: work, env, stdio: 'inherit', shell: process.platform === 'win32' });
    modules = path.join(work, 'node_modules');
  }
  execFileSync(process.execPath, [path.join(modules, 'vite/bin/vite.js'), 'build', '--logLevel', 'warn'], { cwd: work, env, stdio: 'inherit' });
  return path.join(work, 'dist');
}

export function assertSameAsLive(hashes, { files, digest }) {
  if (hashes.size !== files || digestOf(hashes) !== digest) {
    throw new Error(`重建的現行版和線上不同（${hashes.size} 檔，應為 ${files} 檔），停止建置`);
  }
}

/** 把兩版合成要部署的資料夾。next 是新版 dist，會被改成結果。 */
export function compose(kind, next, previous, nextSha) {
  const nextHash = hashDir(next);
  const prevHash = hashDir(previous);
  for (const [file, hash] of nextHash) {
    if (isHashedFile(file) && prevHash.has(file) && prevHash.get(file) !== hash) throw new Error(`同名檔內容不同：${file}`);
  }
  if (kind === 'switch') {
    for (const file of prevHash.keys()) {
      if (isAsset(file) && !nextHash.has(file)) cpSync(path.join(previous, file), path.join(next, file));
    }
  } else {
    const added = [...nextHash.keys()].filter((file) => isAsset(file) && !prevHash.has(file));
    const version = JSON.parse(readFileSync(path.join(next, 'version.json'), 'utf8')).version;
    const keep = new Map(added.map((file) => [file, readFileSync(path.join(next, file))]));
    rmSync(next, { recursive: true });
    cpSync(previous, next, { recursive: true });
    for (const [file, data] of keep) {
      mkdirSync(path.dirname(path.join(next, file)), { recursive: true });
      writeFileSync(path.join(next, file), data);
    }
    // 推後檢查靠這個檔分辨「正在放檔」與「部署失敗」；檔名帶提交碼，不會和別次混在一起。
    writeFileSync(path.join(next, markerName(nextSha)), `${JSON.stringify({ stage: 'hold', version, sha: nextSha, files: added })}\n`);
  }
  assertLimits(next);
}

export function assertLimits(dir, { maxFiles = MAX_FILES, maxBytes = MAX_FILE_BYTES } = {}) {
  const files = listFiles(dir);
  if (files.length > maxFiles) throw new Error(`檔案數 ${files.length} 超過 ${maxFiles}`);
  const big = files.find((file) => readFileSync(path.join(dir, file)).length > maxBytes);
  if (big) throw new Error(`單檔過大：${big}`);
}

const TYPES = {
  js: 'javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  webp: 'image/webp', gif: 'image/gif', ico: 'image/', woff2: 'font/woff2', woff: 'font/woff', wasm: 'application/wasm',
};

/**
 * 推送前一刻的檢查：準備好之後線上或遠端若已經換過，就不能推，否則會把別人剛上的版本退回去。
 * parent＝要推的提交的前一個；tip＝遠端分支最新提交；get(檔名) → { status, type, text }。
 */
export async function assertReadyToPush({ stage, parent, tip, get }) {
  const version = await get('version.json');
  if (version.status !== 200) throw new Error(`讀不到線上的 version.json（${version.status}）`);
  const live = JSON.parse(version.text);
  if (live.sha !== stage.prev.slice(0, 7) || live.build !== stage.build) throw new Error(`線上已不是準備時的版本（現在是 ${live.version}，${live.sha}）`);
  if (stage.stage === 'hold') {
    if (tip !== stage.prev) throw new Error('遠端分支最新提交不是線上那一版');
    return 0;
  }
  if (tip !== parent) throw new Error('遠端分支最新提交不是這次放檔');
  const name = markerName(parent);
  const found = await get(name);
  if (found.status !== 200 || !found.type.includes(TYPES.json)) throw new Error(`線上沒有放檔標記 ${name}`);
  const marker = JSON.parse(found.text);
  if (marker.stage !== 'hold' || marker.sha !== parent || !Array.isArray(marker.files)) throw new Error('放檔標記的內容不對');
  const bad = [];
  const queue = [...marker.files];
  await Promise.all(
    Array.from({ length: 16 }, async () => {
      for (let file = queue.pop(); file; file = queue.pop()) {
        const { status, type } = await get(file);
        const expected = TYPES[file.split('.').pop()];
        if (status !== 200 || !expected || !type.includes(expected)) bad.push(`${file}（${status} ${type}）`);
      }
    }),
  );
  if (bad.length > 0) throw new Error(`新檔還沒到齊，不能切換：${bad.join('、')}`);
  return marker.files.length;
}

export function runRelease(root, { rebuild = rebuildPrevious } = {}) {
  const stage = resolveStage(root);
  console.log(`上線方式：${stage.stage}`);
  if (stage.stage === 'direct') return;
  try {
    const previous = rebuild(root, stage);
    assertSameAsLive(hashDir(previous), stage);
    compose(stage.stage, path.join(root, 'dist'), previous, git(root, 'rev-parse', 'HEAD').trim());
  } catch (error) {
    // 失敗時不留可以被部署的半成品。
    rmSync(path.join(root, 'dist'), { recursive: true, force: true });
    throw error;
  } finally {
    rmSync(path.join(root, '.release-prev'), { recursive: true, force: true });
  }
}
