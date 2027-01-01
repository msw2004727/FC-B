import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  doc: vi.fn(),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  query: vi.fn(),
  where: vi.fn(),
  limit: vi.fn(),
}));
vi.mock('@/data/firebase', () => ({
  getFirebase: vi.fn().mockResolvedValue({ db: {} }),
}));
vi.mock('@/data/callables', () => ({ callFn: vi.fn() }));
vi.mock('@/data/inbox-delivery', () => ({
  deliverInboxMessage: vi.fn(),
  buildInboxDeliveryDedupeKey: vi.fn(),
}));

import { getDoc, getDocs } from 'firebase/firestore';

import { callFn } from '@/data/callables';
import { deliverInboxMessage } from '@/data/inbox-delivery';

import {
  getEventChangeNotificationDedupeKey,
  getEventScheduleChanges,
  hasEventChangeNotificationDiff,
  hashEventChangeNotifyString,
  loadEventNotifyRecipientUids,
  notifyEventChanged,
  EVENT_CHANGE_NOTIFY_FIELDS,
} from './event-change-notify';

beforeEach(() => {
  vi.mocked(callFn).mockReset();
  vi.mocked(deliverInboxMessage).mockReset();
  vi.mocked(getDocs).mockReset();
  vi.mocked(getDoc).mockReset();
});

// ── diff ─────────────────────────────────────────

describe('hasEventChangeNotificationDiff', () => {
  it('改標題 → 有差異', () => {
    expect(
      hasEventChangeNotificationDiff({ title: 'A', location: 'L' }, { title: 'B' }),
    ).toBe(true);
  });

  it('改無關欄位 → 沒差異', () => {
    expect(
      hasEventChangeNotificationDiff(
        { title: 'A', location: 'L', image: 'old' },
        { image: 'new' },
      ),
    ).toBe(false);
  });

  it('existing 為 null → 視為有差異', () => {
    expect(hasEventChangeNotificationDiff(null, { title: 'A' })).toBe(true);
  });

  it('update 不影響既有欄位值時不判定差異（含 Date 正規化）', () => {
    const before = { title: 'T', regOpenTime: new Date('2026-05-01T00:00:00Z') };
    const after = { regOpenTime: new Date('2026-05-01T00:00:00Z') };
    expect(hasEventChangeNotificationDiff(before, after)).toBe(false);
  });
});

// ── 演算法 golden ────────────────────────────────

describe('hashEventChangeNotifyString', () => {
  it('A 演算法手算 golden', () => {
    // hash('test')：116 → 3697 → 114722 → 3556498；base36 = '2487m'
    expect(hashEventChangeNotifyString('test')).toBe('2487m');
    // hash('a')：97；base36 = '2p'
    expect(hashEventChangeNotifyString('a')).toBe('2p');
    // hash('')：0；base36 = '0'
    expect(hashEventChangeNotifyString('')).toBe('0');
  });
});

describe('getEventChangeNotificationDedupeKey', () => {
  it('去重鍵與 A 真實程式逐字相同（golden 由 A 的 _getEventChangeNotificationDedupeKey 實算）', () => {
    // 2026-10-19：A 的欄位清單共 33 個（含收費、私密、地圖等）；golden 用 A 原始碼在 node 實算。
    expect(EVENT_CHANGE_NOTIFY_FIELDS).toHaveLength(33);
    expect(getEventChangeNotificationDedupeKey('e-1', 'u-1', { title: 'test', image: 'ignored' }))
      .toBe('event_changed:e-1:u-1:1d8j68i');
  });

  it('eventId／uid 前後空白會 trim', () => {
    const key1 = getEventChangeNotificationDedupeKey(' e-1 ', ' u-1 ', { title: 't' });
    const key2 = getEventChangeNotificationDedupeKey('e-1', 'u-1', { title: 't' });
    expect(key1).toBe(key2);
  });

  it('title 不同 → hash 不同', () => {
    const a = getEventChangeNotificationDedupeKey('e-1', 'u-1', { title: 'A' });
    const b = getEventChangeNotificationDedupeKey('e-1', 'u-1', { title: 'B' });
    expect(a).not.toBe(b);
  });
});

// ── 收件人 ───────────────────────────────────────

describe('loadEventNotifyRecipientUids', () => {
  it('排除 cancelled／removed，並去重', async () => {
    vi.mocked(getDocs).mockResolvedValueOnce({
      docs: [
        { data: () => ({ userId: 'U1', status: 'confirmed' }) },
        { data: () => ({ userId: 'U2', status: 'cancelled' }) },
        { data: () => ({ userId: 'U3', status: 'removed' }) },
        { data: () => ({ userId: 'U1', status: 'confirmed' }) },
        { data: () => ({ userId: 'U4' }) },
        { data: () => ({ userId: '' }) },
      ],
    } as never);

    const uids = await loadEventNotifyRecipientUids('e-1');
    expect([...uids].sort()).toEqual(['U1', 'U4']);
  });
});

// ── notifyEventChanged ──────────────────────────

describe('notifyEventChanged', () => {
  it('一人失敗其餘照送，回傳成功送達人數', async () => {
    vi.mocked(getDocs)
      .mockResolvedValue({ docs: [] } as never); // 無自訂範本
    vi.mocked(getDoc).mockResolvedValue({ exists: () => false } as never);
    vi.mocked(deliverInboxMessage)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ dedupeKey: 'k-ok' } as never);
    vi.mocked(callFn).mockResolvedValue({} as never);

    const count = await notifyEventChanged({
      eventId: 'e-1',
      relationEventId: 'e-1',
      title: '測試活動',
      date: '2026/05/09',
      location: '台北',
      recipientUids: ['U1', 'U2'],
      eventData: { title: '測試活動' },
      senderUid: 'U-sender',
    });

    expect(count).toBe(1);
    expect(deliverInboxMessage).toHaveBeenCalledTimes(2);
    const [first, second] = vi.mocked(deliverInboxMessage).mock.calls;
    expect(first![0].category).toBe('activity');
    expect(first![0].categoryName).toBe('活動');
    expect(second![0].category).toBe('activity');
    // dedupeKey 走 getEventChangeNotificationDedupeKey（比對字串開頭即可）
    const extra = first![0].extra as { dedupeKey: string };
    expect(extra.dedupeKey.startsWith('event_changed:e-1:U1:')).toBe(true);
    expect(first![0].source).toBe('template:event_changed');
    expect(first![0].relationKeys).toEqual({ eventId: 'e-1' });
    expect(second![0].relationKeys).toEqual({ eventId: 'e-1' });
    const lineCalls = vi.mocked(callFn).mock.calls.filter(
      (c) => c[0] === 'enqueuePrivilegedLineNotification',
    );
    expect(lineCalls).toHaveLength(1);
    expect(lineCalls[0]![1]).toEqual({
      uid: 'U2',
      category: 'activity',
      title: '活動變更通知',
      body: '您報名的活動資訊有所變更，請留意：\n\n活動名稱：測試活動\n活動時間：2026/05/09\n活動地點：台北\n\n如因變更需要取消報名，請至活動頁面操作。',
      source: 'template:event_changed',
      dedupeKey: 'k-ok',
      eventId: 'e-1',
    });
  });

  it('eventId 空白不帶鍵；前後空白會 trim 後再送', async () => {
    vi.mocked(getDocs).mockResolvedValue({ docs: [] } as never);
    vi.mocked(deliverInboxMessage).mockResolvedValue({ dedupeKey: 'k-blank' } as never);
    vi.mocked(callFn).mockResolvedValue({} as never);

    await notifyEventChanged({
      eventId: '   ',
      title: 'T',
      date: 'D',
      location: 'L',
      recipientUids: ['U1'],
      eventData: { title: 'T' },
      senderUid: 'U-sender',
    });
    expect(vi.mocked(deliverInboxMessage).mock.calls[0]![0]).not.toHaveProperty('relationKeys');
    expect(vi.mocked(deliverInboxMessage).mock.calls[0]![0].source).toBe('template:event_changed');
    const blankLine = vi.mocked(callFn).mock.calls.find(
      (c) => c[0] === 'enqueuePrivilegedLineNotification',
    )![1] as Record<string, unknown>;
    expect(blankLine).not.toHaveProperty('eventId');
    expect(Object.keys(blankLine).sort()).toEqual(
      ['body', 'category', 'dedupeKey', 'source', 'title', 'uid'],
    );

    vi.mocked(deliverInboxMessage).mockClear();
    vi.mocked(callFn).mockClear();
    await notifyEventChanged({
      eventId: ' e-2 ',
      relationEventId: ' e-2 ',
      title: 'T',
      date: 'D',
      location: 'L',
      recipientUids: ['U1'],
      eventData: { title: 'T' },
      senderUid: 'U-sender',
    });
    expect(vi.mocked(deliverInboxMessage).mock.calls[0]![0].relationKeys).toEqual({ eventId: 'e-2' });
    expect((vi.mocked(callFn).mock.calls.find(
      (c) => c[0] === 'enqueuePrivilegedLineNotification',
    )![1] as { eventId: string }).eventId).toBe('e-2');
  });

  it('sendTemplateNotification 整批失敗仍回 0，不拋出', async () => {
    vi.mocked(getDocs).mockRejectedValue(new Error('read boom'));
    vi.mocked(getDoc).mockRejectedValue(new Error('toggles boom'));
    vi.mocked(deliverInboxMessage).mockRejectedValue(new Error('boom'));

    const count = await notifyEventChanged({
      eventId: 'e-1',
      title: 'T',
      date: 'D',
      location: 'L',
      recipientUids: ['U1', 'U2'],
      eventData: { title: 'T' },
      senderUid: 'U-sender',
    });

    expect(count).toBe(0);
  });

  it('缺資料欄位 id 時不帶 eventId 鍵，dedupeKey 照舊', async () => {
    vi.mocked(getDocs).mockResolvedValue({ docs: [] } as never);
    vi.mocked(getDoc).mockResolvedValue({ exists: () => false } as never);
    vi.mocked(deliverInboxMessage).mockResolvedValueOnce({ dedupeKey: 'k-no-id' } as never);
    vi.mocked(callFn).mockResolvedValueOnce({} as never);

    await notifyEventChanged({
      eventId: 'e-1',
      title: 'T',
      date: 'D',
      location: 'L',
      recipientUids: ['U1'],
      eventData: { title: 'T' },
      senderUid: 'U-sender',
    });

    const inboxCall = vi.mocked(deliverInboxMessage).mock.calls[0]![0];
    expect(inboxCall).not.toHaveProperty('relationKeys');
    const extra = inboxCall.extra as { dedupeKey: string };
    expect(extra.dedupeKey).toBe(getEventChangeNotificationDedupeKey('e-1', 'U1', { title: 'T' }));
    const lineCall = vi.mocked(callFn).mock.calls.find(
      (c) => c[0] === 'enqueuePrivilegedLineNotification',
    )![1] as Record<string, unknown>;
    expect(lineCall).not.toHaveProperty('eventId');
  });

  it('有資料欄位 id 時帶 eventId 鍵', async () => {
    vi.mocked(getDocs).mockResolvedValue({ docs: [] } as never);
    vi.mocked(getDoc).mockResolvedValue({ exists: () => false } as never);
    vi.mocked(deliverInboxMessage).mockResolvedValueOnce({ dedupeKey: 'k-with-id' } as never);
    vi.mocked(callFn).mockResolvedValueOnce({} as never);

    await notifyEventChanged({
      eventId: 'e-1',
      relationEventId: 'e-1',
      title: 'T',
      date: 'D',
      location: 'L',
      recipientUids: ['U1'],
      eventData: { title: 'T' },
      senderUid: 'U-sender',
    });

    const inboxCall = vi.mocked(deliverInboxMessage).mock.calls[0]![0];
    expect(inboxCall.relationKeys).toEqual({ eventId: 'e-1' });
    const lineCall = vi.mocked(callFn).mock.calls.find(
      (c) => c[0] === 'enqueuePrivilegedLineNotification',
    )![1] as Record<string, unknown>;
    expect(lineCall.eventId).toBe('e-1');
  });
});

// ── 時間、地點改變 ───────────────────────────────

describe('getEventScheduleChanges', () => {
  const before = { title: 'T', date: '2030/01/02 19:00~21:00', location: '甲球場', fee: 100, notes: 'n' };

  it.each([
    ['只改時間', { date: '2030/01/02 20:00~22:00' }, ['time']],
    ['只改地點', { location: '乙球場' }, ['location']],
    ['兩個都改', { date: '2030/01/03 19:00~21:00', location: '乙球場' }, ['time', 'location']],
    ['只改說明、費用、名額、標題', { notes: 'x', fee: 200, max: 30, title: 'U' }, []],
    ['送出同樣的值', { date: '2030/01/02 19:00~21:00', location: ' 甲球場 ' }, []],
  ])('%s', (_name, updates, expected) => {
    expect(getEventScheduleChanges(before, updates)).toEqual(expected);
  });

  it('沒有舊資料時不宣稱有改', () => {
    expect(getEventScheduleChanges(null, { date: 'x' })).toEqual([]);
  });
});

describe('notifyEventChanged 的 App 推播欄位', () => {
  const send = async (scheduleChanges?: ('time' | 'location')[]) => {
    vi.mocked(getDoc).mockResolvedValue({ exists: () => false } as never);
    vi.mocked(getDocs).mockResolvedValue({ docs: [] } as never);
    vi.mocked(deliverInboxMessage).mockResolvedValue({ dedupeKey: 'k' } as never);
    vi.mocked(callFn).mockResolvedValue({} as never);
    await notifyEventChanged({
      eventId: 'e-1',
      relationEventId: 'e-1',
      title: 'T',
      date: 'D',
      location: 'L',
      recipientUids: ['U1'],
      eventData: { title: 'T' },
      senderUid: 'U-sender',
      ...(scheduleChanges ? { scheduleChanges } : {}),
    });
    const call = vi.mocked(callFn).mock.calls.find((c) => c[0] === 'enqueuePrivilegedLineNotification')!;
    return call[1] as unknown as Record<string, unknown>;
  };

  it('有改時間地點時帶 eventChanges', async () => {
    expect((await send(['time', 'location'])).eventChanges).toEqual(['time', 'location']);
    // 收件匣帶同一份，後端才知道已有專用通知
    expect(vi.mocked(deliverInboxMessage).mock.calls.at(-1)?.[0]).toMatchObject({ source: 'template:event_changed', eventChanges: ['time', 'location'] });
  });

  it('沒改或沒帶時不送這個欄位', async () => {
    expect(await send([])).not.toHaveProperty('eventChanges');
    vi.mocked(callFn).mockClear();
    expect(await send()).not.toHaveProperty('eventChanges');
  });
});

describe('去重鍵與已有人數', () => {
  const key = (x: object) => getEventChangeNotificationDedupeKey('e-1', 'U1', { title: 'T', max: 8, ...x });

  it('沒有已有人數（缺欄、0、壞值）時鍵逐字不變', () => {
    expect(key({})).toBe('event_changed:e-1:U1:1bchsj4');
    for (const presetCount of [0, null, -1, 'x']) expect(key({ presetCount })).toBe(key({}));
  });

  it('大於 0 時鍵尾加人數：平台名額剛好不變也分得開', () => {
    expect(key({ presetCount: 16 })).toBe(`${key({})}:p16`);
  });
});
