// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  STAGE_FILE, assertLimits, assertSameAsLive, compose, digestOf, hashDir, isHashedFile, listFiles, markerName, parseStage, resolveStage, runRelease,
} from './release-stage.mjs';

const BUILD = '202612302303';
const OLD = 'assets/old-aaaaaaaa.js';
const SAME = 'assets/same-bbbbbbbb.js';
const NEW = 'assets/new-cccccccc.js';
const PREV = {
  'index.html': 'prev', 'sw.js': 'prev', 'version.json': '{"version":"1"}', 'runtime-config.json': '{}', _headers: 'prev', '_worker.js': 'prev',
  'assets/404.html': 'prev', [OLD]: 'old', [SAME]: 'same',
};
const NEXT = {
  'index.html': 'next', 'sw.js': 'next', 'version.json': '{"version":"2"}', 'runtime-config.json': '{}', _headers: 'next', '_worker.js': 'next',
  'assets/404.html': 'next', 'only-next.html': 'next', [SAME]: 'same', [NEW]: 'new',
};

let root;
const at = (file) => path.join(root, file);
const put = (files, dir = '.') => {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(at(path.join(dir, file))), { recursive: true });
    writeFileSync(at(path.join(dir, file)), text);
  }
};
const read = (file) => readFileSync(at(file), 'utf8');
const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], { cwd: root, encoding: 'utf8' }).trim();
const commit = (files) => {
  put(files);
  git('add', '-A', '--', ...Object.keys(files));
  git('commit', '-q', '-m', 'x');
  return git('rev-parse', 'HEAD');
};
const stageText = (data) => ({ [STAGE_FILE]: JSON.stringify(data) });

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'release-stage-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('合成輸出', () => {
  beforeEach(() => {
    put(PREV, 'prev');
    put(NEXT, 'dist');
  });

  it('放檔：現行版每個檔都原封不動，只多出新版的帶雜湊檔與標記', () => {
    const before = hashDir(at('prev'));
    compose('hold', at('dist'), at('prev'), 'f'.repeat(40));
    const after = hashDir(at('dist'));
    for (const [file, hash] of before) expect(after.get(file)).toBe(hash);
    const marker = markerName('f'.repeat(40));
    expect([...after.keys()].filter((file) => !before.has(file))).toEqual([NEW, marker]);
    expect(JSON.parse(read(`dist/${marker}`))).toEqual({ stage: 'hold', version: '2', sha: 'f'.repeat(40), files: [NEW] });
  });

  it('切換：其他檔全是新版，現行版的帶雜湊檔留著，沒有標記', () => {
    const next = hashDir(at('dist'));
    compose('switch', at('dist'), at('prev'), 'f'.repeat(40));
    const after = hashDir(at('dist'));
    for (const [file, hash] of next) expect(after.get(file)).toBe(hash);
    expect([...after.keys()].filter((file) => !next.has(file))).toEqual([OLD]);
  });

  it('再下一次放檔只帶上一版自己的檔，上上版的清掉', () => {
    compose('switch', at('dist'), at('prev'), 'f'.repeat(40));
    put(NEXT, 'rebuilt');
    put({ ...NEXT, 'assets/third-dddddddd.js': 'third' }, 'third');
    compose('hold', at('third'), at('rebuilt'), 'e'.repeat(40));
    expect(listFiles(at('third'))).not.toContain(OLD);
    expect(listFiles(at('third'))).toContain(NEW);
  });

  it('同名帶雜湊檔內容不同：停止', () => {
    put({ [SAME]: 'changed' }, 'prev');
    for (const kind of ['hold', 'switch']) expect(() => compose(kind, at('dist'), at('prev'), 'f'.repeat(40))).toThrow('同名檔內容不同');
  });

  it('檔案數與單檔大小上限', () => {
    const count = listFiles(at('dist')).length;
    expect(() => assertLimits(at('dist'), { maxFiles: count })).not.toThrow();
    expect(() => assertLimits(at('dist'), { maxFiles: count - 1 })).toThrow('檔案數');
    expect(() => assertLimits(at('dist'), { maxBytes: 3 })).toThrow('單檔過大');
  });
});

it('比對現行版：少一檔、多一檔、內容差一個字都停止', () => {
  put(PREV, 'prev');
  const hashes = hashDir(at('prev'));
  const live = { files: hashes.size, digest: digestOf(hashes) };
  expect(() => assertSameAsLive(hashDir(at('prev')), live)).not.toThrow();
  put({ '_worker.js': 'prev!' }, 'prev');
  expect(() => assertSameAsLive(hashDir(at('prev')), live)).toThrow('和線上不同');
  put({ '_worker.js': 'prev', 'extra.txt': '' }, 'prev');
  expect(() => assertSameAsLive(hashDir(at('prev')), live)).toThrow('和線上不同');
  rmSync(at('prev/extra.txt'));
  rmSync(at('prev/_headers'));
  expect(() => assertSameAsLive(hashDir(at('prev')), live)).toThrow('和線上不同');
});

it('只有帶雜湊的程式檔算可以並存的檔', () => {
  expect([OLD, 'assets/a-_-b12345.css', 'assets/viewer--rQIaCSM.js'].every(isHashedFile)).toBe(true);
  expect(['assets/404.html', 'assets/og/event-12345678.js', 'sw.js', 'workbox-8f272903.js', 'assets/logo-black.webp'].some(isHashedFile)).toBe(false);
});

it('開關檔格式：多欄、少欄、錯值都不收', () => {
  const held = { stage: 'hold', prev: 'a'.repeat(40), build: BUILD, files: 3, digest: 'b'.repeat(64) };
  expect(parseStage(JSON.stringify(held))).toEqual(held);
  expect(parseStage('{"stage":"direct"}')).toEqual({ stage: 'direct' });
  for (const bad of [{ stage: 'direct', files: 1 }, { stage: 'hold' }, { ...held, prev: 'abc' }, { ...held, digest: '' }, { ...held, build: '1' }, { ...held, files: 0 }, { ...held, stage: 'x' }, { ...held, more: 1 }]) {
    expect(() => parseStage(JSON.stringify(bad))).toThrow('格式不對');
  }
});

describe('開關與提交要對得上', () => {
  let held;
  beforeEach(() => {
    git('init', '-q');
    const prev = commit({ 'public/runtime-config.json': '{"minBuild":1}\n', 'src.js': '1', ...stageText({ stage: 'direct' }) });
    commit({ 'src.js': '2' });
    put(PREV, 'prev');
    const hashes = hashDir(at('prev'));
    held = { stage: 'hold', prev, build: BUILD, files: hashes.size, digest: digestOf(hashes) };
  });
  const hold = () => commit(stageText(held));

  it('放檔 → 切換，照順序各自成立', () => {
    hold();
    expect(resolveStage(root).stage).toBe('hold');
    commit(stageText({ ...held, stage: 'switch' }));
    expect(resolveStage(root).stage).toBe('switch');
  });

  it('平台只拿到最後一個提交時，放檔與切換都能自己補抓', () => {
    hold();
    for (const stage of ['hold', 'switch']) {
      if (stage === 'switch') commit(stageText({ ...held, stage }));
      const shallow = at(`shallow-${stage}`);
      git('clone', '-q', '--depth=1', pathToFileURL(root).href, shallow);
      expect(execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: shallow, encoding: 'utf8' }).trim()).toBe('1');
      expect(resolveStage(shallow).stage).toBe(stage);
    }
  });

  it('放檔後忘了切換、又推了別的提交：停止', () => {
    hold();
    commit({ 'src.js': '3' });
    expect(() => resolveStage(root)).toThrow('插進了別的提交');
  });

  it('放檔與切換之間插進別的提交：停止', () => {
    hold();
    commit({ 'src.js': '3' });
    commit(stageText({ ...held, stage: 'switch' }));
    expect(() => resolveStage(root)).toThrow('不是放檔的提交');
  });

  it('切換的提交夾帶別的改動：停止', () => {
    hold();
    commit({ 'src.js': '3', ...stageText({ ...held, stage: 'switch' }) });
    expect(() => resolveStage(root)).toThrow('只能改');
  });

  it('沒有放檔就切換、或切換的對象不是同一次：停止', () => {
    commit(stageText({ ...held, stage: 'switch' }));
    expect(() => resolveStage(root)).toThrow();
    hold();
    commit(stageText({ ...held, stage: 'switch', digest: 'c'.repeat(64) }));
    expect(() => resolveStage(root)).toThrow('不是同一次放檔');
  });

  it('急修：放檔期間改回 direct 可以直接上；切換完成後的一般提交照一次換完處理', () => {
    hold();
    commit({ 'src.js': '3', ...stageText({ stage: 'direct' }) });
    expect(resolveStage(root)).toEqual({ stage: 'direct' });
    hold();
    commit(stageText({ ...held, stage: 'switch' }));
    commit({ 'src.js': '4' });
    expect(resolveStage(root)).toEqual({ stage: 'direct' });
  });

  it('遠端設定（強制更新、離線開關）和現行版不同時不能放檔', () => {
    commit({ 'public/runtime-config.json': '{"minBuild":2}\n' });
    hold();
    expect(() => resolveStage(root)).toThrow('不能分兩段上線');
  });

  it('重建結果不符：丟錯，而且不留下可以部署的 dist', () => {
    hold();
    put(NEXT, 'dist');
    put({ 'index.html': 'other' }, 'prev');
    expect(() => runRelease(root, { rebuild: () => at('prev') })).toThrow('和線上不同');
    expect(existsSync(at('dist'))).toBe(false);
  });

  it('重建結果相符：輸出是現行版首頁', () => {
    hold();
    put(NEXT, 'dist');
    runRelease(root, { rebuild: () => at('prev') });
    expect(read('dist/index.html')).toBe('prev');
    expect(read(`dist/${NEW}`)).toBe('new');
  });
});
