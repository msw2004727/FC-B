import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.doUnmock('./create-event-sheets');
  vi.resetModules();
});

describe('create-event-sheets-loader', () => {
  it('載好前 get 是 null；載好後同步取得兩個彈窗，且只建立一次', async () => {
    const loader = await import('./create-event-sheets-loader');
    expect(loader.getCreateEventSheets()).toBeNull();
    const first = loader.loadCreateEventSheets();
    expect(loader.loadCreateEventSheets()).toBe(first);
    const sheets = await first;
    expect(typeof sheets.CreateEventTypeSheet).toBe('function');
    expect(typeof sheets.IntensityPickSheet).toBe('function');
    expect(loader.getCreateEventSheets()).toBe(sheets);
  });

  it('載入失敗要拒絕並清掉快取，下次重新嘗試（L-08）', async () => {
    vi.doMock('./create-event-sheets', () => { throw new Error('chunk load failed'); });
    const loader = await import('./create-event-sheets-loader');
    const first = loader.loadCreateEventSheets();
    await expect(first).rejects.toThrow();
    expect(loader.getCreateEventSheets()).toBeNull();
    const second = loader.loadCreateEventSheets();
    expect(second).not.toBe(first);
    await expect(second).rejects.toThrow();
  });
});
