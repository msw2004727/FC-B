import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  liff: {
    init: vi.fn(async () => undefined),
    isLoggedIn: vi.fn(() => false),
    isInClient: vi.fn(() => true),
    isApiAvailable: vi.fn(() => false),
    openWindow: vi.fn(),
    shareTargetPicker: vi.fn(async () => ({ status: 'success' as const })),
    login: vi.fn(),
    logout: vi.fn(),
    getAccessToken: vi.fn(() => 'token'),
    getProfile: vi.fn(async () => ({ displayName: 'n', pictureUrl: null })),
  },
}));

vi.mock('@line/liff', () => ({ default: h.liff }));

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('VITE_LIFF_ID', 'test-liff-id');
  h.liff.init.mockReset().mockResolvedValue(undefined);
  h.liff.isLoggedIn.mockReset().mockReturnValue(false);
  h.liff.isInClient.mockReset().mockReturnValue(true);
  h.liff.isApiAvailable.mockReset().mockReturnValue(false);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('ensureLiffInit', () => {
  it('成功只 init 一次，同一支 Promise；失敗不留著，下次可再 init', async () => {
    const mod = await import('./liff-init');
    const first = mod.ensureLiffInit();
    const second = mod.ensureLiffInit();
    expect(second).toBe(first);
    await first;
    await mod.ensureLiffInit();
    expect(h.liff.init).toHaveBeenCalledTimes(1);
    expect(h.liff.init).toHaveBeenCalledWith({ liffId: 'test-liff-id' });

    mod._resetLiffInitForTest();
    h.liff.init.mockRejectedValueOnce(new Error('invalid code'));
    await expect(mod.ensureLiffInit()).rejects.toThrow('invalid code');
    h.liff.init.mockResolvedValue(undefined);
    await mod.ensureLiffInit();
    expect(h.liff.init).toHaveBeenCalledTimes(3);
  });

  it('初始化成功後，既有 canUseShareTargetPicker 對同一支 singleton 成立', async () => {
    h.liff.isLoggedIn.mockReturnValue(true);
    h.liff.isApiAvailable.mockImplementation((api?: string) => api === 'shareTargetPicker');
    const mod = await import('./liff-init');
    const sdk = await mod.ensureLiffInit();
    const share = await import('@/features/events/data/event-share');
    expect(await share.loadShareLiff()).toBe(sdk);
    expect(share.canUseShareTargetPicker(sdk)).toBe(true);
    expect(h.liff.init).toHaveBeenCalledTimes(1);
  });
});

describe('R2 丁案：Mini App 依開頁頻道選 LIFF ID', () => {
  const MINI_APP_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) Line/26.16.1 LIFF';
  const CHROME_UA = 'Mozilla/5.0 (iPhone) Safari/604.1';
  const win = window as Window & { __fcbLiffCh?: unknown };
  let uaSpy: { mockRestore: () => void } | null = null;

  function setUa(ua: string): void {
    uaSpy = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
  }

  function clearChannel(): void {
    delete win.__fcbLiffCh;
    sessionStorage.clear();
  }

  beforeEach(clearChannel);

  afterEach(() => {
    uaSpy?.mockRestore();
    uaSpy = null;
    clearChannel();
  });

  async function initArg(): Promise<unknown> {
    const mod = await import('./liff-init');
    await mod.ensureLiffInit();
    expect(h.liff.init).toHaveBeenCalledTimes(1);
    return (h.liff.init.mock.calls[0] as unknown[] | undefined)?.[0];
  }

  it('T10 Mini App；本頁 global=2009525299 → Review LIFF ID', async () => {
    setUa(MINI_APP_UA);
    win.__fcbLiffCh = '2009525299';
    expect(await initArg()).toEqual({ liffId: '2009525299-ETJO2cZp' });
  });

  it('T11 Mini App；本頁 global=2009525298 → Developing LIFF ID', async () => {
    setUa(MINI_APP_UA);
    win.__fcbLiffCh = '2009525298';
    expect(await initArg()).toEqual({ liffId: '2009525298-q6GkZrky' });
  });

  it('T12 Mini App；本頁 global=2009525300（Published）→ 建置變數', async () => {
    setUa(MINI_APP_UA);
    win.__fcbLiffCh = '2009525300';
    expect(await initArg()).toEqual({ liffId: 'test-liff-id' });
  });

  it('T13 Mini App；本頁 global 為空字串、session 留著 2009525299 → 建置變數（本頁優先）', async () => {
    setUa(MINI_APP_UA);
    win.__fcbLiffCh = '';
    sessionStorage.setItem('fcb:liff-ch', '2009525299');
    expect(await initArg()).toEqual({ liffId: 'test-liff-id' });
  });

  it('T14 Mini App；global 未定義、session=2009525299 → Review LIFF ID（重新整理後靠 session）', async () => {
    setUa(MINI_APP_UA);
    sessionStorage.setItem('fcb:liff-ch', '2009525299');
    expect(await initArg()).toEqual({ liffId: '2009525299-ETJO2cZp' });
  });

  it('T15 一般瀏覽器；global 與 session 都是 2009525299 → 建置變數', async () => {
    setUa(CHROME_UA);
    win.__fcbLiffCh = '2009525299';
    sessionStorage.setItem('fcb:liff-ch', '2009525299');
    expect(await initArg()).toEqual({ liffId: 'test-liff-id' });
  });

  it.each(['2009084941', '__proto__', '2009525299 ', 'toString', 'constructor', 'hasOwnProperty'])(
    'T16 Mini App；值為 %j → 建置變數（global 與 session 都試）',
    async (value) => {
      const mod = await import('./liff-init');
      setUa(MINI_APP_UA);
      win.__fcbLiffCh = value;
      expect(mod.resolveLiffId('test-liff-id')).toBe('test-liff-id');
      delete win.__fcbLiffCh;
      sessionStorage.setItem('fcb:liff-ch', value);
      expect(mod.resolveLiffId('test-liff-id')).toBe('test-liff-id');
    },
  );

  it('T17 Mini App；sessionStorage.getItem 丟錯 → 建置變數，不拋出', async () => {
    setUa(MINI_APP_UA);
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    try {
      const mod = await import('./liff-init');
      expect(() => mod.resolveLiffId('test-liff-id')).not.toThrow();
      expect(mod.resolveLiffId('test-liff-id')).toBe('test-liff-id');
      await mod.ensureLiffInit();
      expect(h.liff.init).toHaveBeenCalledWith({ liffId: 'test-liff-id' });
      expect(getItem).toHaveBeenCalled();
    } finally {
      getItem.mockRestore();
    }
  });

  it('T18 第一次 init 失敗後 global 改變，第二次用新判斷；成功後再呼叫不重新判斷', async () => {
    setUa(MINI_APP_UA);
    win.__fcbLiffCh = '2009525300';
    const mod = await import('./liff-init');
    h.liff.init.mockRejectedValueOnce(new Error('Invalid LIFF ID'));
    await expect(mod.ensureLiffInit()).rejects.toThrow('Invalid LIFF ID');
    expect(h.liff.init).toHaveBeenNthCalledWith(1, { liffId: 'test-liff-id' });

    win.__fcbLiffCh = '2009525299';
    await mod.ensureLiffInit();
    expect(h.liff.init).toHaveBeenNthCalledWith(2, { liffId: '2009525299-ETJO2cZp' });

    win.__fcbLiffCh = '2009525298';
    await mod.ensureLiffInit();
    expect(h.liff.init).toHaveBeenCalledTimes(2);
  });
});

describe('Mini App 預先初始化', () => {
  it('一般瀏覽器與 LINE 內建瀏覽器不排程、不 init', async () => {
    vi.useFakeTimers();
    const { startMiniAppLiffPreinit } = await import('./liff-preinit');
    const chrome = startMiniAppLiffPreinit('Mozilla/5.0 Chrome/130.0');
    const iab = startMiniAppLiffPreinit('Mozilla/5.0 Mobile Safari Line/14.18.0');
    await vi.runAllTimersAsync();
    expect(h.liff.init).not.toHaveBeenCalled();
    chrome();
    iab();
  });

  it('Mini App 用 requestIdleCallback；取消後不 init', async () => {
    const ric = vi.fn((_cb: () => void) => 7);
    const cic = vi.fn();
    vi.stubGlobal('requestIdleCallback', ric);
    vi.stubGlobal('cancelIdleCallback', cic);
    const { startMiniAppLiffPreinit } = await import('./liff-preinit');
    const cancel = startMiniAppLiffPreinit('Mozilla/5.0 Line/14.18.0 LIFF');
    expect(ric).toHaveBeenCalledOnce();
    cancel();
    expect(cic).toHaveBeenCalledWith(7);
    expect(h.liff.init).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('沒有 requestIdleCallback 時 setTimeout 後 init；失敗吞掉', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestIdleCallback', undefined);
    h.liff.init.mockRejectedValueOnce(new Error('boom'));
    const { startMiniAppLiffPreinit } = await import('./liff-preinit');
    const cancel = startMiniAppLiffPreinit('Mozilla/5.0 Line/14.18.0 LIFF');
    await vi.runAllTimersAsync();
    expect(h.liff.init).toHaveBeenCalledTimes(1);
    cancel();
    vi.unstubAllGlobals();
  });
});

describe('LIFF 不進首頁靜態鏈', () => {
  it('liff-init 只動態載入 @line/liff；liff-preinit 改靜態 import liff-init', () => {
    const initSrc = readFileSync(join(process.cwd(), 'src/data/liff-init.ts'), 'utf8');
    const preSrc = readFileSync(join(process.cwd(), 'src/data/liff-preinit.ts'), 'utf8');
    expect(initSrc).toContain("await import('@line/liff')");
    expect(initSrc).not.toMatch(/from\s+['"]@line\/liff['"]/);
    expect(preSrc).toMatch(/import\s*\{[^}]*ensureLiffInit[^}]*\}\s*from\s*['"]\.\/liff-init['"]/);
    expect(preSrc).not.toContain("import('./liff-init')");
    expect(preSrc).not.toContain('import("./liff-init")');
  });
});
