import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

type TallyItem = readonly ['k' | 'p' | 'r' | 'e', number, string, unknown[]?, unknown[]?];

describe('core/tally', () => {
  let loadListeners: Array<(e: Event) => void> = [];

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    loadListeners = [];
    vi.stubEnv('PROD', true);
    vi.stubGlobal('location', { hostname: 'toosterx.com', pathname: '/' });
    vi.stubGlobal('addEventListener', (type: string, fn: unknown) => {
      if (type === 'load') loadListeners.push(fn as (e: Event) => void);
    });
  });

  afterEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
    localStorage.clear();
    sessionStorage.clear();
    loadListeners = [];
  });

  function fireLoad(): void {
    const evt = new Event('load');
    for (const fn of loadListeners) fn(evt);
  }

  async function flush(): Promise<void> {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  }

  async function advance(ms: number): Promise<void> {
    await vi.advanceTimersByTimeAsync(ms);
    await flush();
  }

  async function setupActiveSink(events: TallyItem[] = []) {
    const boot = vi.fn(() => ({ push: (item: TallyItem) => events.push(item) }));
    vi.doMock('./tally-rt', () => ({ boot }));
    const mod = await import('./tally');
    mod.startTally({ roleOf: () => null, firstRun: () => false });
    fireLoad();
    await advance(1500);
    return { mod, boot, events };
  }

  /** 已關閉：不再讀請求欄位（關閉後連欄位都不取），run 仍執行一次、結果不變。 */
  async function expectClosed(mod: typeof import('./tally')): Promise<void> {
    let read = 0;
    const req = {
      get action(): string {
        read += 1;
        return 'x';
      },
    };
    const res = { ok: true };
    const run = vi.fn(async () => res);
    expect(await mod.tallyCall('x', req, run)).toBe(res);
    expect(run).toHaveBeenCalledTimes(1);
    expect(read).toBe(0);
  }

  describe('tallyCall — run 剛好執行一次', () => {
    it('成功時 run 執行一次並回傳同一個物件', async () => {
      const { mod } = await setupActiveSink();
      const res = { ok: true };
      const run = vi.fn(async () => res);
      const out = await mod.tallyCall('x', {}, run);
      expect(run).toHaveBeenCalledTimes(1);
      expect(out).toBe(res);
    });

    it('失敗時 run 執行一次並丟出同一個錯誤物件', async () => {
      const { mod } = await setupActiveSink();
      const err = new Error('boom');
      const run = vi.fn(async () => {
        throw err;
      });
      await expect(mod.tallyCall('x', {}, run)).rejects.toBe(err);
      expect(run).toHaveBeenCalledTimes(1);
    });

    it('開關關閉後 run 仍執行一次', async () => {
      vi.stubGlobal('location', { hostname: 'localhost', pathname: '/' });
      const boot = vi.fn(() => ({ push: vi.fn() }));
      vi.doMock('./tally-rt', () => ({ boot }));
      const mod = await import('./tally');
      mod.startTally({ roleOf: () => null, firstRun: () => false });
      const res = { ok: true };
      const run = vi.fn(async () => res);
      const out = await mod.tallyCall('x', {}, run);
      expect(run).toHaveBeenCalledTimes(1);
      expect(out).toBe(res);
    });

    it('佇列已滿 200 筆後 run 仍執行一次', async () => {
      const boot = vi.fn(() => ({ push: vi.fn() }));
      vi.doMock('./tally-rt', () => ({ boot }));
      const mod = await import('./tally');
      mod.startTally({ roleOf: () => null, firstRun: () => false });
      for (let i = 0; i < 200; i++) mod.tally('k' + i);
      const res = { ok: true };
      const run = vi.fn(async () => res);
      const out = await mod.tallyCall('x', {}, run);
      expect(run).toHaveBeenCalledTimes(1);
      expect(out).toBe(res);
    });

    it('收件者 push 丟錯時 run 仍執行一次', async () => {
      const boot = vi.fn(() => ({
        push: () => {
          throw new Error('push fail');
        },
      }));
      vi.doMock('./tally-rt', () => ({ boot }));
      const mod = await import('./tally');
      mod.startTally({ roleOf: () => null, firstRun: () => false });
      fireLoad();
      await advance(1500);
      const res = { ok: true };
      const run = vi.fn(async () => res);
      const out = await mod.tallyCall('x', {}, run);
      expect(run).toHaveBeenCalledTimes(1);
      expect(out).toBe(res);
    });
  });

  describe('tallyCall — 原樣丟出非物件錯誤', () => {
    it('字串、null、undefined 照原樣丟', async () => {
      const { mod } = await setupActiveSink();
      for (const val of ['some-string', null, undefined] as const) {
        const run = vi.fn(async () => {
          throw val;
        });
        let caught: unknown = '__NOT_CAUGHT__';
        try {
          await mod.tallyCall('x', {}, run);
        } catch (e) {
          caught = e;
        }
        expect(caught).toBe(val);
        expect(run).toHaveBeenCalledTimes(1);
      }
    });
  });

  describe('tallyCall — 欄位是會丟錯的 getter', () => {
    it('請求／回應欄位讀取丟錯時結果不變、run 一次', async () => {
      const { mod } = await setupActiveSink();
      const req = {
        get action(): string {
          throw new Error('req boom');
        },
      };
      const res = {
        get ok(): boolean {
          throw new Error('res boom');
        },
        cancelled: true,
      };
      const run = vi.fn(async () => res);
      const out = await mod.tallyCall('x', req, run);
      expect(out).toBe(res);
      expect(run).toHaveBeenCalledTimes(1);
    });

    it('錯誤的 code／details getter 讀取丟錯時丟出同一個錯誤、run 一次', async () => {
      const { mod } = await setupActiveSink();
      const err = {
        get code(): string {
          throw new Error('code boom');
        },
        get details(): unknown {
          throw new Error('details boom');
        },
      };
      const run = vi.fn(async () => {
        throw err;
      });
      await expect(mod.tallyCall('x', {}, run)).rejects.toBe(err);
      expect(run).toHaveBeenCalledTimes(1);
    });
  });

  describe('不外洩', () => {
    it('請求與回應的敏感欄位不出現在事件中，cancelled 陣列變成 true', async () => {
      const events: TallyItem[] = [];
      const { mod } = await setupActiveSink(events);
      const req = { action: 'x', password: '秘密A', uid: 'U秘密B' };
      const res = { ok: true, token: '秘密C', cancelled: ['U秘密D'] };
      await mod.tallyCall('x', req, () => Promise.resolve(res));

      expect(events.length).toBe(1);
      expect(JSON.stringify(events)).not.toContain('秘密');
      const info = events[0]?.[4] as unknown[];
      expect(info[5]).toBe(true);
    });
  });

  describe('錯誤事件的 info', () => {
    it('info 是兩個陣列：[code,reason,details,message]、[details.code,details.reason]', async () => {
      const events: TallyItem[] = [];
      const { mod } = await setupActiveSink(events);
      const err = Object.assign(new Error('boom'), {
        code: 'XC',
        reason: 'why',
        details: { code: 'D', reason: 'R' },
      });
      await expect(mod.tallyCall('x', {}, () => Promise.reject(err))).rejects.toBe(err);

      const info = events[0]?.[4] as [unknown[], unknown[]];
      expect(info).toHaveLength(2);
      expect(info[0]?.[0]).toBe('XC');
      expect(info[0]?.[1]).toBe('why');
      expect(info[0]?.[3]).toBe('boom');
      expect(info[1]?.[0]).toBe('D');
      expect(info[1]?.[1]).toBe('R');
    });

    it('第一組讀取丟錯時第二組位置不變', async () => {
      const events: TallyItem[] = [];
      const { mod } = await setupActiveSink(events);
      const err = {
        get code(): string {
          throw new Error('boom');
        },
        details: { code: 'D', reason: 'R' },
      };
      await expect(mod.tallyCall('x', {}, () => Promise.reject(err))).rejects.toBe(err);

      const info = events[0]?.[4] as [unknown[], unknown[]];
      expect(info[0]).toEqual([]);
      expect(info[1]).toEqual(['D', 'R']);
    });
  });

  describe('佇列', () => {
    it('接手前排隊、接手時整批交給 boot 並在接手後清空、之後事件直接給 sink', async () => {
      let snapshot: TallyItem[] = [];
      let queueRef: TallyItem[] | undefined;
      const suffix: TallyItem[] = [];
      const boot = vi.fn((_deps: unknown, q: TallyItem[]) => {
        snapshot = q.splice(0);
        queueRef = q;
        // boot 結束到換手之間才發生的事件：不能漏。
        void Promise.resolve().then(() => q.push(['k', 0, '換手中']));
        return { push: (item: TallyItem) => suffix.push(item) };
      });
      vi.doMock('./tally-rt', () => ({ boot }));
      const mod = await import('./tally');
      mod.startTally({ roleOf: () => null, firstRun: () => false });

      mod.tally('a');
      mod.tally('b');
      mod.tally('c');
      expect(boot).not.toHaveBeenCalled();
      expect(suffix.length).toBe(0);

      fireLoad();
      await advance(1500);

      expect(boot).toHaveBeenCalledTimes(1);
      expect(snapshot.length).toBe(3);
      expect(queueRef?.length).toBe(0);
      expect(suffix.map((item) => item[2])).toEqual(['換手中']);

      mod.tally('d');
      expect(suffix.length).toBe(2);
    });

    it('最多 200 筆', async () => {
      const snapshotHolder: { items: TallyItem[] } = { items: [] };
      const boot = vi.fn((_deps: unknown, q: TallyItem[]) => {
        snapshotHolder.items = [...q];
        return { push: vi.fn() };
      });
      vi.doMock('./tally-rt', () => ({ boot }));
      const mod = await import('./tally');
      mod.startTally({ roleOf: () => null, firstRun: () => false });

      for (let i = 0; i < 250; i++) mod.tally('k' + i);
      fireLoad();
      await advance(1500);

      expect(snapshotHolder.items.length).toBe(200);
    });
  });

  describe('關閉', () => {
    it.each(['localhost', 'fc-b.pages.dev', 'evil-toosterx.com'])(
      '非正式網域 %s 之後不再收、佇列清空',
      async (host) => {
        vi.stubGlobal('location', { hostname: host, pathname: '/' });
        const boot = vi.fn(() => ({ push: vi.fn() }));
        vi.doMock('./tally-rt', () => ({ boot }));
        const mod = await import('./tally');
        mod.startTally({ roleOf: () => null, firstRun: () => false });

        fireLoad();
        await advance(1500);
        expect(boot).not.toHaveBeenCalled();

        await expectClosed(mod);
      },
    );

    it('boot 被拒絕後不再收、佇列清空、無未處理 rejection', async () => {
      let queueRef: TallyItem[] | undefined;
      const boot = vi.fn((_deps: unknown, q: TallyItem[]) => {
        queueRef = q;
        return Promise.reject(new Error('boot fail'));
      });
      vi.doMock('./tally-rt', () => ({ boot }));
      const mod = await import('./tally');
      mod.startTally({ roleOf: () => null, firstRun: () => false });

      mod.tally('a');
      mod.tally('b');
      fireLoad();
      await advance(1500);

      expect(boot).toHaveBeenCalledTimes(1);
      expect(queueRef).toEqual([]);
      await expectClosed(mod);
    });

    it('延後檔載入失敗後不再收、佇列清空、無未處理 rejection', async () => {
      vi.doMock('./tally-rt', () => {
        throw new Error('import fail');
      });
      const mod = await import('./tally');
      mod.startTally({ roleOf: () => null, firstRun: () => false });

      mod.tally('a');
      fireLoad();
      await advance(1500);

      await expectClosed(mod);
    });

    it('延後檔載入後拿不到 boot（守門攔下時的空值）就關閉', async () => {
      vi.doMock('./tally-rt', () => ({}));
      const mod = await import('./tally');
      mod.startTally({ roleOf: () => null, firstRun: () => false });

      fireLoad();
      await advance(1500);

      await expectClosed(mod);
    });
  });

  describe('iPhone App 內完全不計', () => {
    const IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 ToosterXiOS/1.0';

    async function startInApp(ua: string) {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
      localStorage.setItem('fcb:usage', '{"d":"2026-12-25"}');
      localStorage.setItem('keep', '1');
      sessionStorage.setItem('fcb:flow', '{"t":1}');
      const boot = vi.fn(() => null);
      vi.doMock('./tally-rt', () => ({ boot }));
      const mod = await import('./tally');
      mod.startTally({ roleOf: () => null, firstRun: () => false });
      return { mod, boot };
    }

    it('不下載延後檔，提早下載也不會；舊紀錄清掉、其他資料不動', async () => {
      const { mod, boot } = await startInApp(IOS_UA);
      mod.hurryTally();
      fireLoad();
      await advance(60_000);
      expect(boot).not.toHaveBeenCalled();
      expect(localStorage.getItem('fcb:usage')).toBeNull();
      expect(sessionStorage.getItem('fcb:flow')).toBeNull();
      expect(localStorage.getItem('keep')).toBe('1');
    });

    it('文字被擋也不計：佇列與送出都是空的', async () => {
      const { mod, boot } = await startInApp(IOS_UA);
      const beacon = vi.fn(() => true);
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true });
      mod.tally('tb_comment');
      await mod.tallyCall('sendPrivateMessage', {}, async () => { throw { code: 'functions/failed-precondition', details: { code: 'CONTENT_BLOCKED' } }; }).catch(() => undefined);
      fireLoad();
      await advance(60_000);
      expect([boot, beacon, fetchMock].map((fn) => fn.mock.calls.length)).toEqual([0, 0, 0]);
    });

    it('報名、取消與直接寫入的回傳值和錯誤都是原本那一個，且各執行一次', async () => {
      const { mod } = await startInApp(IOS_UA);
      await expectClosed(mod);
      const err = { code: 'functions/resource-exhausted', details: { code: 'EVENT_FULL' } };
      for (const name of ['registerForEvent', 'cancelRegistration']) {
        const res = { status: 'waitlisted' };
        const ok = vi.fn(async () => res);
        const bad = vi.fn(async () => { throw err; });
        expect(await mod.tallyCall(name, { eventId: 'e1' }, ok)).toBe(res);
        await expect(mod.tallyCall(name, { eventId: 'e1' }, bad)).rejects.toBe(err);
        expect(await mod.tallyWrite('comment', ok)).toBe(res);
        await expect(mod.tallyWrite('comment', bad)).rejects.toBe(err);
        expect(ok).toHaveBeenCalledTimes(2);
        expect(bad).toHaveBeenCalledTimes(2);
      }
    });

    it('一般 iPhone 瀏覽器照常計，紀錄不清', async () => {
      const { boot } = await startInApp(IOS_UA.replace(' ToosterXiOS/1.0', ' Safari/604.1'));
      fireLoad();
      await advance(1500);
      expect(boot).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem('fcb:usage')).not.toBeNull();
    });
  });

  describe('載入時機', () => {
    it('load 後 1500 毫秒才載入', async () => {
      const boot = vi.fn(() => ({ push: vi.fn() }));
      vi.doMock('./tally-rt', () => ({ boot }));
      const mod = await import('./tally');
      mod.startTally({ roleOf: () => null, firstRun: () => false });

      fireLoad();
      await advance(1499);
      expect(boot).not.toHaveBeenCalled();

      await advance(1);
      expect(boot).toHaveBeenCalledTimes(1);
    });

    it('有路由在載入時每 500 毫秒再看，路由結束後才載入', async () => {
      const boot = vi.fn(() => ({ push: vi.fn() }));
      vi.doMock('./tally-rt', () => ({ boot }));

      const routeMod = await import('./route-load-pending');
      const endRoute = routeMod.beginRouteLoad();

      const mod = await import('./tally');
      mod.startTally({ roleOf: () => null, firstRun: () => false });

      fireLoad();
      await advance(1500);
      expect(boot).not.toHaveBeenCalled();

      await advance(500);
      expect(boot).not.toHaveBeenCalled();

      await advance(500);
      expect(boot).not.toHaveBeenCalled();

      endRoute();
      await advance(500);
      expect(boot).toHaveBeenCalledTimes(1);
    });

    it('boot 只被呼叫一次', async () => {
      const boot = vi.fn(() => ({ push: vi.fn() }));
      vi.doMock('./tally-rt', () => ({ boot }));
      const mod = await import('./tally');
      mod.startTally({ roleOf: () => null, firstRun: () => false });

      fireLoad();
      await advance(1500);
      await advance(5000);
      expect(boot).toHaveBeenCalledTimes(1);
    });
  });

  describe('hurryTally', () => {
    it('不等 load 與 1.5 秒就下載，之後 load 不再重複', async () => {
      const boot = vi.fn(() => ({ push: () => undefined }));
      vi.doMock('./tally-rt', () => ({ boot }));
      const mod = await import('./tally');
      mod.startTally({ roleOf: () => null, firstRun: () => false });
      mod.hurryTally();
      mod.hurryTally();
      await advance(0);
      expect(boot).toHaveBeenCalledTimes(1);
      fireLoad();
      await advance(3_000);
      expect(boot).toHaveBeenCalledTimes(1);
    });

    it('有路由在載入時先不下載', async () => {
      const boot = vi.fn(() => ({ push: () => undefined }));
      vi.doMock('./tally-rt', () => ({ boot }));
      const { beginRouteLoad } = await import('./route-load-pending');
      const done = beginRouteLoad();
      const mod = await import('./tally');
      mod.startTally({ roleOf: () => null, firstRun: () => false });
      mod.hurryTally();
      await advance(0);
      expect(boot).not.toHaveBeenCalled();
      done();
      await advance(500);
      expect(boot).toHaveBeenCalledTimes(1);
    });

    it('排程丟錯時不丟出；開機前、非正式網域呼叫沒有作用', async () => {
      vi.doMock('./route-load-pending', () => ({
        isRouteLoadPending: () => {
          throw new Error('boom');
        },
      }));
      const mod = await import('./tally');
      expect(() => mod.hurryTally()).not.toThrow();
      mod.startTally({ roleOf: () => null, firstRun: () => false });
      expect(() => mod.hurryTally()).not.toThrow();
      vi.doUnmock('./route-load-pending');
    });
  });

  describe('tallyPage', () => {
    it('find 丟錯時不丟出也不計', async () => {
      const events: TallyItem[] = [];
      const { mod } = await setupActiveSink(events);
      expect(() =>
        mod.tallyPage(() => {
          throw new Error('bad url');
        }),
      ).not.toThrow();
      expect(events.length).toBe(0);
    });
  });
});
