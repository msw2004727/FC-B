// 預貼籤位（FC-B 資料層）與取消核准／取消拒絕的 Callable payload 測試。
// 只驗純函式與 callAction 送出的鍵；不打真的 Functions。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearCpMocks,
  cpEntryAssignSlot,
  cpEntryRevertReview,
  registerCpMock,
} from './cp-callables';
import { preSlotsOf } from './cp-repo';

describe('preSlotsOf', () => {
  it('非物件、陣列、null 回 {}', () => {
    expect(preSlotsOf(null)).toEqual({});
    expect(preSlotsOf(undefined)).toEqual({});
    expect(preSlotsOf(42)).toEqual({});
    expect(preSlotsOf('x')).toEqual({});
    expect(preSlotsOf([])).toEqual({});
    expect(preSlotsOf([['1', 'en_a']])).toEqual({});
  });

  it('丟掉格式不合的鍵與不合法的值', () => {
    expect(preSlotsOf({
      '0': 'en_a',
      '01': 'en_b',
      '17': 'en_c',
      'a': 'en_d',
      '1.5': 'en_e',
      '1': 42,
      '2': '',
      '3': 'bad/id',
      '4': 'en_ok',
    })).toEqual({ '4': 'en_ok' });
  });

  it('同一 enId 只留籤位號最小者', () => {
    expect(preSlotsOf({ '5': 'en_x', '2': 'en_x', '7': 'en_y' })).toEqual({ '2': 'en_x', '7': 'en_y' });
  });

  it('合法輸入原樣保留（含 10、16）', () => {
    expect(preSlotsOf({ '1': 'en_a', '10': 'en_b', '16': 'en_c' }))
      .toEqual({ '1': 'en_a', '10': 'en_b', '16': 'en_c' });
  });
});

describe('cpEntry assignSlot / revertReview payload', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_CALLABLE_MODE', 'mock');
    clearCpMocks();
  });

  afterEach(() => {
    clearCpMocks();
    vi.unstubAllEnvs();
  });

  it('assignSlot 只送契約列的鍵；slot 為 null 也會送出', async () => {
    let seen: Record<string, unknown> | null = null;
    registerCpMock('cpEntry', 'assignSlot', (data) => {
      seen = data;
      return { dvId: 'dv_1', preSlots: { '5': 'en_1' }, ver: 3 };
    });

    await cpEntryAssignSlot({ cid: 'cid_1', dvId: 'dv_1', enId: 'en_1', slot: 5, ver: 2 });
    expect(seen).toEqual({ action: 'assignSlot', cid: 'cid_1', dvId: 'dv_1', enId: 'en_1', slot: 5, ver: 2 });

    seen = null;
    await cpEntryAssignSlot({ cid: 'cid_1', dvId: 'dv_1', enId: 'en_1', slot: null, ver: 3 });
    expect(seen).toEqual({ action: 'assignSlot', cid: 'cid_1', dvId: 'dv_1', enId: 'en_1', slot: null, ver: 3 });
  });

  it('revertReview 只送 cid 與 enId', async () => {
    let seen: Record<string, unknown> | null = null;
    registerCpMock('cpEntry', 'revertReview', (data) => {
      seen = data;
      return { cid: 'cid_1', enId: 'en_1', dvId: 'dv_1', status: 'pending', from: 'approved' };
    });

    await cpEntryRevertReview({ cid: 'cid_1', enId: 'en_1' });
    expect(seen).toEqual({ action: 'revertReview', cid: 'cid_1', enId: 'en_1' });
  });
});
