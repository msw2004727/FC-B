// 測試 sendBulkAdd 的分批送出、payload、結果合併、失敗中止與 bulkHasSkip。
import { describe, expect, it, vi } from 'vitest';
import type { CpBulkAddRosterInput, CpBulkAddRosterResult } from './cp-callables';
import { BULK_MAX, bulkHasSkip, sendBulkAdd, type BulkGroups } from './bulk-roster';

function emptyGroups(): BulkGroups {
  return { added: [], needsProxy: [], inOther: [], notMember: [], full: [] };
}

describe('sendBulkAdd', () => {
  it('manual-pick 超過 BULK_MAX 時依序分批呼叫，每批 payload 正確', async () => {
    const uids = Array.from({ length: BULK_MAX * 2 + 1 }, (_, i) => `u${i}`);
    const bulkAdd = vi.fn(async (_input: CpBulkAddRosterInput) => ({ added: [], skipped: [] } as unknown as CpBulkAddRosterResult));

    await sendBulkAdd(bulkAdd, { cid: 'cup', enId: 'en_a', uids, source: 'manual-pick' });

    expect(bulkAdd).toHaveBeenCalledTimes(3);
    expect(bulkAdd.mock.calls[0]?.[0]).toEqual({
      cid: 'cup',
      enId: 'en_a',
      uids: uids.slice(0, BULK_MAX),
      source: 'manual-pick',
      privacyAck: true,
    });
    expect(bulkAdd.mock.calls[1]?.[0]).toEqual({
      cid: 'cup',
      enId: 'en_a',
      uids: uids.slice(BULK_MAX, BULK_MAX * 2),
      source: 'manual-pick',
      privacyAck: true,
    });
    expect(bulkAdd.mock.calls[2]?.[0]).toEqual({
      cid: 'cup',
      enId: 'en_a',
      uids: uids.slice(BULK_MAX * 2),
      source: 'manual-pick',
      privacyAck: true,
    });
  });

  it('多批結果依 mergeBulkGroups 合併', async () => {
    const uids = Array.from({ length: BULK_MAX + 1 }, (_, i) => `u${i}`);
    const bulkAdd = vi.fn(async (input: CpBulkAddRosterInput): Promise<CpBulkAddRosterResult> => {
      if (input.uids.length === BULK_MAX) {
        return {
          added: [{ uid: 'u0' }, { uid: 'u1' }],
          skipped: [
            { uid: 'u2', reason: 'NEEDS_PROXY' },
            { uid: 'u3', reason: 'NOT_MEMBER' },
          ],
        } as unknown as CpBulkAddRosterResult;
      }
      return {
        added: [{ uid: 'u100' }],
        skipped: [],
      } as unknown as CpBulkAddRosterResult;
    });

    const groups = await sendBulkAdd(bulkAdd, { cid: 'cup', enId: 'en_a', uids, source: 'manual-pick' });

    expect(groups).toEqual({
      added: ['u0', 'u1', 'u100'],
      needsProxy: ['u2'],
      inOther: [],
      notMember: ['u3'],
      full: [],
    });
  });

  it('某批失敗時往外拋，後續批次不再呼叫', async () => {
    const uids = Array.from({ length: BULK_MAX + 1 }, (_, i) => `u${i}`);
    let call = 0;
    const bulkAdd = vi.fn(async (): Promise<CpBulkAddRosterResult> => {
      call += 1;
      if (call === 2) throw new Error('boom');
      return { added: [], skipped: [] } as unknown as CpBulkAddRosterResult;
    });

    await expect(
      sendBulkAdd(bulkAdd, { cid: 'cup', enId: 'en_a', uids, source: 'manual-pick' }),
    ).rejects.toThrow('boom');

    expect(bulkAdd).toHaveBeenCalledTimes(2);
  });

  it('isAlive 回 false 時停在半途並回 null', async () => {
    const uids = Array.from({ length: BULK_MAX + 1 }, (_, i) => `u${i}`);
    const bulkAdd = vi.fn(async () => ({ added: [], skipped: [] } as unknown as CpBulkAddRosterResult));
    const isAlive = vi.fn(() => false);

    const groups = await sendBulkAdd(bulkAdd, { cid: 'cup', enId: 'en_a', uids, source: 'manual-pick' }, isAlive);

    expect(groups).toBeNull();
    expect(bulkAdd).toHaveBeenCalledTimes(1);
  });
});

describe('bulkHasSkip', () => {
  it('只有 added 或全空時為 false', () => {
    const empty = emptyGroups();
    expect(bulkHasSkip(empty)).toBe(false);
    expect(bulkHasSkip({ ...empty, added: ['u1'] })).toBe(false);
  });

  it('needsProxy、inOther、notMember、full 任一有人就為 true', () => {
    const empty = emptyGroups();
    for (const key of ['needsProxy', 'inOther', 'notMember', 'full'] as const) {
      expect(bulkHasSkip({ ...empty, [key]: ['u1'] })).toBe(true);
    }
  });
});
