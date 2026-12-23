import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import catalog from './usage-catalog.json';

const known = new Set(JSON.stringify(catalog).match(/wr_\w+/g));

describe('tallyWrite：寫入剛好一次，結果與錯誤原樣', () => {
  const keys: string[] = [];
  let mod: typeof import('./tally');

  beforeEach(async () => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.stubEnv('PROD', true);
    vi.stubGlobal('location', { hostname: 'toosterx.com', pathname: '/' });
    const load: Array<() => void> = [];
    vi.stubGlobal('addEventListener', (type: string, fn: () => void) => { if (type === 'load') load.push(fn); });
    keys.length = 0;
    vi.doMock('./tally-rt', () => ({ boot: () => ({ push: (item: unknown[]) => keys.push(String(item[2])) }) }));
    mod = await import('./tally');
    mod.startTally({ roleOf: () => null, firstRun: () => false });
    load.forEach((fn) => fn());
    await vi.advanceTimersByTimeAsync(2_000);
  });

  afterEach(() => {
    vi.doUnmock('./tally-rt');
    vi.resetModules();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('成功：回傳同一個物件，記一次 _ok', async () => {
    const res = { n: 1 };
    const run = vi.fn(async () => res);
    expect(await mod.tallyWrite('event_edit', run)).toBe(res);
    expect(run).toHaveBeenCalledTimes(1);
    expect(keys).toEqual(['wr_event_edit_ok']);
  });

  it('失敗：丟出同一個錯誤，記一次 _err，不重試', async () => {
    const err = new Error('x');
    const run = vi.fn(async () => { throw err; });
    await expect(mod.tallyWrite('event_edit', run)).rejects.toBe(err);
    expect(run).toHaveBeenCalledTimes(1);
    expect(keys).toEqual(['wr_event_edit_err']);
  });

  it('寫入還沒有結果（離線等待）就不計', async () => {
    void mod.tallyWrite('event_edit', () => new Promise(() => {}));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(keys).toEqual([]);
  });

  it('計次本身出錯：寫入結果不受影響', async () => {
    keys.push = () => { throw new Error('quota'); };
    try {
      expect(await mod.tallyWrite('event_edit', async () => 7)).toBe(7);
    } finally {
      delete (keys as { push?: unknown }).push;
    }
  });
});

describe('掛點鍵名', () => {
  function* sources(dir: string): Generator<string> {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) yield* sources(path);
      else if (/\.tsx?$/.test(entry.name) && !/\.test[.-]/.test(entry.name)) yield path;
    }
  }

  it('每個 tallyWrite 都用目錄裡有的字面鍵（打錯字會整筆被丟掉）', () => {
    const used: string[] = [];
    for (const path of sources('src')) {
      if (path.endsWith('tally.ts')) continue;
      const text = readFileSync(path, 'utf8');
      const calls = text.match(/tallyWrite\(/g)?.length ?? 0;
      const names = [...text.matchAll(/tallyWrite\('(\w+)'/g)].map((m) => String(m[1]));
      expect(names.length, path).toBe(calls);
      used.push(...names);
    }
    // 每個鍵都要有真的觸發的案例（tally-write.*.test.ts）。
    const cases = readdirSync('src/core').filter((name) => /^tally-write\..+\.test\.ts$/.test(name))
      .map((name) => readFileSync(join('src/core', name), 'utf8')).join('\n');
    expect(used.filter((name) => !cases.includes(`key: '${name}'`))).toEqual([]);
    expect(used.filter((name) => !known.has(`wr_${name}_ok`) || !known.has(`wr_${name}_err`))).toEqual([]);
  });
});
