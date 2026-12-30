// npm run build 的打包步驟：先打包新版，再依 release-stage.json 決定要不要併入現行版（見 release-stage.mjs）。
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveStage, runRelease } from './release-stage.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// 開關不對就不用等打包。
resolveStage(root);
execFileSync(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'build'], { cwd: root, stdio: 'inherit' });
runRelease(root);
