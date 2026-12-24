// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { assertRuntimeConfigShape, replaceMinBuild } from './force-update.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RUNTIME_CONFIG_PATH = join(ROOT, 'public/runtime-config.json');
const base = JSON.parse(readFileSync(RUNTIME_CONFIG_PATH, 'utf8'));

describe('runtime-config 的 usage 欄位', () => {
  it('off、staging、on 都通過', () => {
    for (const usage of ['off', 'staging', 'on']) {
      expect(() => assertRuntimeConfigShape({ ...base, usage })).not.toThrow();
    }
  });

  it('缺少 usage 通過', () => {
    const copy = { ...base };
    delete copy.usage;
    expect(() => assertRuntimeConfigShape(copy)).not.toThrow();
  });

  it('true、空字串、ON、null 都丟錯', () => {
    for (const usage of [true, '', 'ON', null]) {
      expect(() => assertRuntimeConfigShape({ ...base, usage })).toThrow();
    }
  });

  it('replaceMinBuild 不動 usage', () => {
    const sample = `${JSON.stringify({ ...base, usage: 'staging' }, null, 2)}\n`;
    const out = JSON.parse(replaceMinBuild(sample, 202612221200));
    expect(out).toEqual({ ...base, usage: 'staging', minBuild: 202612221200 });
  });

  it('public/runtime-config.json 的 usage 為 on（12-24 正式打開）', () => {
    const runtime = JSON.parse(readFileSync(RUNTIME_CONFIG_PATH, 'utf8'));
    expect(runtime.usage).toBe('on');
  });
});
