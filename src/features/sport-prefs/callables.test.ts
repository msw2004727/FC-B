import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  saveSportPrefs,
  registerSportPrefsMock,
  clearSportPrefsMocks,
  SportPrefsCallError,
} from './callables';

describe('sport-prefs/callables', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_CALLABLE_MODE', 'mock');
    clearSportPrefsMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    clearSportPrefsMocks();
  });

  it('只送白名單鍵，多餘鍵不會進 mock 收到的 data', async () => {
    let received: Record<string, unknown> | null = null;
    registerSportPrefsMock((data) => {
      received = data;
      return { favSports: ['football'], newEventNotify: true };
    });
    const req = {
      addSports: ['football'],
      removeSport: 'basketball',
      newEventNotify: true,
      promptSeen: true as const,
      // 白名單之外的鍵（以物件轉型傳入）
      extra: 'should-not-leak',
    };
    const result = await saveSportPrefs(req as unknown as Parameters<typeof saveSportPrefs>[0]);
    expect(received).toEqual({
      addSports: ['football'],
      removeSport: 'basketball',
      newEventNotify: true,
      promptSeen: true,
    });
    expect(received).not.toHaveProperty('extra');
    expect(result).toEqual({ favSports: ['football'], newEventNotify: true });
  });

  it('undefined 欄位不會進請求物件', async () => {
    let received: Record<string, unknown> | null = null;
    registerSportPrefsMock((data) => {
      received = data;
      return { favSports: [], newEventNotify: true };
    });
    await saveSportPrefs({ addSports: ['football'] });
    expect(received).toEqual({ addSports: ['football'] });
  });

  const fullApp = {
    signup: true,
    activity: false,
    system: true,
    pm: false,
  };

  const legacyApp = {
    signup: true,
    activity: false,
    system: true,
  };

  const base = { favSports: ['football'], newEventNotify: true };

  it.each(['signup', 'activity', 'system', 'pm'] as const)(
    'App %s 只送指定鍵，保留 false 並回傳完整設定',
    async (key) => {
      const handler = vi.fn(() => ({ ...base, appNotify: fullApp }));
      registerSportPrefsMock(handler);

      const result = await saveSportPrefs({
        appNotify: { [key]: false },
      });

      expect(handler).toHaveBeenCalledTimes(1);
      expect(handler.mock.calls[0]).toStrictEqual([
        { appNotify: { [key]: false } },
      ]);
      expect(result).toStrictEqual({ ...base, appNotify: fullApp });
    },
  );

  it('App 子物件也只送白名單中的鍵', async () => {
    const handler = vi.fn(() => ({ ...base, appNotify: fullApp }));
    registerSportPrefsMock(handler);

    const appNotify = { pm: true, extra: '不可送出' };
    await saveSportPrefs({ appNotify });

    expect(handler.mock.calls[0]).toStrictEqual([
      { appNotify: { pm: true } },
    ]);
  });

  it.each([
    {},
    { signup: true, pm: false },
    { activity: 'false' },
    { system: null },
    { unknown: true },
    [],
    null,
  ])('App 請求不是單一布林鍵時不送出 %#', async (value) => {
    const handler = vi.fn(() => ({ ...base, appNotify: fullApp }));
    registerSportPrefsMock(handler);

    await expect(saveSportPrefs({
      appNotify: value as never,
    })).rejects.toMatchObject({ code: 'invalid-argument' });

    expect(handler).not.toHaveBeenCalled();
  });

  it.each(['signup', 'activity', 'system'] as const)(
    '舊版回應缺 pm，更新 %s 仍成功',
    async (key) => {
      registerSportPrefsMock(() => ({ ...base, appNotify: legacyApp }));

      const result = await saveSportPrefs({ appNotify: { [key]: true } });

      expect(result).toStrictEqual({ ...base, appNotify: legacyApp });
      expect(result.appNotify).not.toHaveProperty('pm');
    },
  );

  it('送出 pm，舊版回應缺 pm 時必須失敗', async () => {
    registerSportPrefsMock(() => ({ ...base, appNotify: legacyApp }));

    await expect(saveSportPrefs({
      appNotify: { pm: false },
    })).rejects.toMatchObject({ code: 'internal' });
  });

  it('沒有送 App 設定時，舊版回應缺 appNotify 仍成功', async () => {
    const handler = vi.fn(() => base);
    registerSportPrefsMock(handler);

    const result = await saveSportPrefs({ newEventNotify: false });

    expect(handler.mock.calls[0]).toStrictEqual([
      { newEventNotify: false },
    ]);
    expect(result).toStrictEqual(base);
    expect(result).not.toHaveProperty('appNotify');
  });

  it('有送 App 設定時，回應缺 appNotify 必須失敗', async () => {
    registerSportPrefsMock(() => base);

    await expect(saveSportPrefs({
      appNotify: { signup: false },
    })).rejects.toMatchObject({ code: 'internal' });
  });

  it.each([
    null,
    [],
    true,
    'yes',
    {},
    { activity: true, system: true, pm: false },
    { signup: true, system: true, pm: false },
    { signup: true, activity: true, pm: false },
    { ...fullApp, signup: 0 },
    { ...fullApp, activity: 'false' },
    { ...fullApp, system: null },
    { ...fullApp, pm: 'true' },
    { ...fullApp, pm: undefined },
  ])('App 回應格式錯誤必須失敗 %#', async (appNotify) => {
    registerSportPrefsMock(() => ({ ...base, appNotify }));

    await expect(saveSportPrefs({
      appNotify: { system: true },
    })).rejects.toMatchObject({ code: 'internal' });
  });

  it('回應型別不對 → internal', async () => {
    registerSportPrefsMock(() => ({ favSports: 'no', newEventNotify: true }));
    await expect(saveSportPrefs({})).rejects.toMatchObject({ code: 'internal' });
    await expect(saveSportPrefs({})).rejects.toBeInstanceOf(SportPrefsCallError);

    registerSportPrefsMock(() => ({ favSports: [1, 2], newEventNotify: true }));
    await expect(saveSportPrefs({})).rejects.toMatchObject({ code: 'internal' });

    registerSportPrefsMock(() => ({ favSports: [], newEventNotify: 'yes' }));
    await expect(saveSportPrefs({})).rejects.toMatchObject({ code: 'internal' });

    registerSportPrefsMock(() => null);
    await expect(saveSportPrefs({})).rejects.toMatchObject({ code: 'internal' });

    registerSportPrefsMock(() => 'whatever');
    await expect(saveSportPrefs({})).rejects.toMatchObject({ code: 'internal' });
  });

  it('mock 模式呼叫註冊的處理器', async () => {
    const handler = vi.fn(() => ({ favSports: [], newEventNotify: true }));
    registerSportPrefsMock(handler);
    const res = await saveSportPrefs({ addSports: ['football'] });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(res).toEqual({ favSports: [], newEventNotify: true });
  });

  it('mock 模式沒註冊 → internal', async () => {
    clearSportPrefsMocks();
    await expect(saveSportPrefs({})).rejects.toMatchObject({ code: 'internal' });
  });
});
