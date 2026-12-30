// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { assertRuntimeConfigShape, replaceMinBuild } from './force-update.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RUNTIME_CONFIG_PATH = join(ROOT, 'public/runtime-config.json');
const base = JSON.parse(readFileSync(RUNTIME_CONFIG_PATH, 'utf8'));

describe.each(['usage', 'ads'])('runtime-config 的 %s 欄位', (key) => {
  it('off、staging、on 都通過', () => {
    for (const value of ['off', 'staging', 'on']) {
      expect(() => assertRuntimeConfigShape({ ...base, [key]: value })).not.toThrow();
    }
  });

  it('缺少這個欄位通過', () => {
    const copy = { ...base };
    delete copy[key];
    expect(() => assertRuntimeConfigShape(copy)).not.toThrow();
  });

  it('true、空字串、ON、null 都丟錯', () => {
    for (const value of [true, '', 'ON', null]) {
      expect(() => assertRuntimeConfigShape({ ...base, [key]: value })).toThrow();
    }
  });

  it('replaceMinBuild 不動這個欄位', () => {
    const sample = `${JSON.stringify({ ...base, [key]: 'staging' }, null, 2)}\n`;
    const out = JSON.parse(replaceMinBuild(sample, 202612221200));
    expect(out).toEqual({ ...base, [key]: 'staging', minBuild: 202612221200 });
  });

});

it('public/runtime-config.json 的 usage 為 on（12-24 正式打開）', () => {
  expect(base.usage).toBe('on');
});

it('public/runtime-config.json 的 ads 為 on（12-29 隱私權政策更新後打開）', () => {
  expect(base.ads).toBe('on');
});
