import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { expect, it } from 'vitest';

// 網頁登入只能從 auth.ts 的 signIn() 走，iOS App 才能統一分流；別處直接呼叫會在 App 內跳去 Safari。
const SRC = resolve(__dirname, '..');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

it('liff.login 只出現在 data/auth.ts', () => {
  const callers = sources(SRC)
    .filter((file) => readFileSync(file, 'utf8').split(/\r?\n/)
      .some((line) => !/^\s*(\/\/|\*|\/\*)/.test(line) && /\.login\s*\(|\bliff\s*\??\.\s*login\b/i.test(line)))
    .map((file) => relative(SRC, file).replace(/\\/g, '/'));
  expect(callers).toEqual(['data/auth.ts']);
});
