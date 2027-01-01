import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.mock('@/data/callables', () => ({
  callFn: vi.fn(),
}));

import { callFn } from '@/data/callables';
import {
  ALL_FALSE,
  OTHER_APIS,
  resetNotifStore,
  sdk,
  store,
} from '../notif-test-utils';

import {
  buildNotifPatch,
  canEnterNotifSettings,
  canToggleNotifSettings,
  loadNotifToggles,
  loadPushStatus,
  NOTIF_SWITCH_KEYS,
  NOTIF_TOGGLE_ALLOWED_KEYS,
  NotifWriteError,
  resolveNotifSwitches,
  resolveNotifToggles,
  saveNotifToggles,
  validateNotifToggles,
  type NotifSwitches,
} from './notif-toggles';

const deps = {
  getFirebase: async () => ({ db: {} as never }),
  loadSdk: async () => sdk as never,
};

const callable = vi.mocked(callFn);

function actor(codes: string[], uid: string | null = 'U1') {
  return {
    uid,
    hasPermission: (code: string) => codes.includes(code),
  };
}

const editor = actor(['admin.notif.toggle']);

beforeEach(() => {
  resetNotifStore();
  callable.mockReset();
});

describe('可顯示及可寫入的鍵', () => {
  it('畫面只有兩顆開關', () => {
    expect([...NOTIF_SWITCH_KEYS]).toStrictEqual([
      'type_event_relisted',
      'category_system',
    ]);
  });

  it('資料層只允許寫入三個必要鍵', () => {
    expect([...NOTIF_TOGGLE_ALLOWED_KEYS]).toStrictEqual([
      'category_activity',
      'category_system',
      'type_event_relisted',
    ]);

    for (const key of [
      'category_tournament',
      'type_signup_success',
      'type_cancel_signup',
      'type_waitlist_demoted',
      'type_role_upgrade',
      'type_welcome',
      'unknown',
    ]) {
      expect(validateNotifToggles({ [key]: true })).toBe(false);
    }
  });

  it('禁止非布林值及非物件', () => {
    expect(validateNotifToggles(null)).toBe(false);
    expect(validateNotifToggles([])).toBe(false);
    expect(validateNotifToggles('x')).toBe(false);
    expect(validateNotifToggles({
      category_system: 'false',
    })).toBe(false);

    expect(validateNotifToggles({
      category_system: false,
    })).toBe(true);
  });
});

describe('畫面值', () => {
  it.each([
    [true, true, true],
    [true, false, false],
    [false, true, false],
    [false, false, false],
  ] as const)(
    '活動總開關 %s、重新上架 %s，顯示 %s',
    (activity, relisted, expected) => {
      const snapshot = resolveNotifToggles({
        category_activity: activity,
        type_event_relisted: relisted,
        category_system: false,
      });

      expect(resolveNotifSwitches(snapshot)).toStrictEqual({
        type_event_relisted: expected,
        category_system: false,
      });
    },
  );

  it('未設定及非 false 的值都視為開啟', () => {
    for (const raw of [
      undefined,
      null,
      [],
      'x',
      {},
      {
        category_activity: 'false',
        category_system: 0,
        type_event_relisted: null,
      },
    ]) {
      expect(
        resolveNotifSwitches(resolveNotifToggles(raw)),
      ).toStrictEqual({
        type_event_relisted: true,
        category_system: true,
      });
    }
  });

  it('活動總開關已開時不限制重新上架', () => {
    const snapshot = resolveNotifToggles({
      category_activity: true,
      type_event_relisted: false,
    });

    expect(snapshot.canEnableActivity).toBe(true);

    expect(buildNotifPatch(snapshot, {
      type_event_relisted: true,
      category_system: true,
    })).toStrictEqual({
      type_event_relisted: true,
    });
  });

  it.each([
    'type_signup_success',
    'type_cancel_signup',
    'type_waitlist_demoted',
  ])('活動總開關已關，%s 開啟時禁止連帶放行', (key) => {
    const snapshot = resolveNotifToggles({
      ...ALL_FALSE,
      [key]: true,
    });

    expect(snapshot.canEnableActivity).toBe(false);

    expect(() => buildNotifPatch(snapshot, {
      type_event_relisted: true,
      category_system: false,
    })).toThrow(NotifWriteError);
  });

  it('其他活動類型缺值時不擅自打開活動總開關', () => {
    const snapshot = resolveNotifToggles({
      category_activity: false,
      type_event_relisted: true,
    });

    expect(snapshot.canEnableActivity).toBe(false);

    expect(() => buildNotifPatch(snapshot, {
      type_event_relisted: true,
      category_system: true,
    })).toThrow(NotifWriteError);
  });

  it('活動受到保護時仍可單獨修改俱樂部', () => {
    const snapshot = resolveNotifToggles({
      category_activity: false,
      category_system: false,
    });

    expect(buildNotifPatch(snapshot, {
      type_event_relisted: false,
      category_system: true,
    })).toStrictEqual({
      category_system: true,
    });
  });
});

describe('讀取設定', () => {
  it('只讀指定文件及欄位', async () => {
    resetNotifStore({
      notificationToggles: { ...ALL_FALSE },
      activityMapLocationPickerEnabled: true,
    });

    const snapshot = await loadNotifToggles(deps);

    expect(sdk.doc).toHaveBeenCalledWith(
      {},
      'siteConfig',
      'featureFlags',
    );

    expect(sdk.getDoc).toHaveBeenCalledTimes(1);

    expect(snapshot).toStrictEqual({
      toggles: {
        category_activity: false,
        category_system: false,
        type_event_relisted: false,
      },
      canEnableActivity: true,
    });
  });

  it('文件不存在或沒有通知欄位時預設開啟', async () => {
    for (const raw of [undefined, { other: 1 }]) {
      resetNotifStore(raw);

      const loaded = await loadNotifToggles(deps);

      expect(resolveNotifSwitches(loaded)).toStrictEqual({
        type_event_relisted: true,
        category_system: true,
      });
    }
  });

  it('讀取失敗原樣丟錯且沒有寫入', async () => {
    store.readErrors.push(new Error('unavailable'));

    await expect(loadNotifToggles(deps))
      .rejects.toThrow('unavailable');

    expect(sdk.setDoc).not.toHaveBeenCalled();
  });
});

describe('狀態 Callable', () => {
  it('呼叫 getPushStatus 並保留三個回傳值', async () => {
    const expected = {
      app: true,
      inbox: false,
      pm: false,
      ios: 'test',
    } as const;

    callable.mockResolvedValueOnce(expected as never);

    await expect(loadPushStatus()).resolves.toStrictEqual(expected);

    expect(callable).toHaveBeenCalledTimes(1);
    expect(callable).toHaveBeenCalledWith('getPushStatus', {});
  });

  it.each([
    { app: true, inbox: false, pm: false },
    { app: true, inbox: false, pm: false, ios: 'unknown' },
    { app: 'true', inbox: false, pm: false, ios: 'on' },
    { app: true, inbox: 1, pm: false, ios: 'off' },
    { app: true, inbox: true, ios: 'off' },
    null,
    undefined,
  ])('回傳格式錯誤不可猜測狀態 %#', async (result) => {
    callable.mockResolvedValueOnce(result as never);

    await expect(loadPushStatus())
      .rejects.toThrow('invalid getPushStatus response');
  });

  it('Callable 失敗原樣丟錯', async () => {
    callable.mockRejectedValueOnce(new Error('offline'));

    await expect(loadPushStatus()).rejects.toThrow('offline');
  });
});

describe('權限', () => {
  it('入口碼與修改碼各自判斷，未登入一律拒絕', () => {
    expect(canEnterNotifSettings(
      actor(['admin.notif.entry']),
    )).toBe(true);

    expect(canEnterNotifSettings(
      actor(['admin.notif.toggle']),
    )).toBe(false);

    expect(canToggleNotifSettings(
      actor(['admin.notif.toggle']),
    )).toBe(true);

    expect(canToggleNotifSettings(
      actor(['admin.notif.entry']),
    )).toBe(false);

    expect(canEnterNotifSettings(
      actor(['admin.notif.entry'], null),
    )).toBe(false);

    expect(canToggleNotifSettings(
      actor(['admin.notif.toggle'], null),
    )).toBe(false);

    expect(canToggleNotifSettings(null)).toBe(false);
  });
});

describe('最小寫入', () => {
  it('只改俱樂部時只寫 category_system', async () => {
    const original = {
      ...ALL_FALSE,
      type_welcome: true,
      type_role_upgrade: true,
    };

    resetNotifStore({
      notificationToggles: original,
      other: 'keep',
    });

    const baseline = await loadNotifToggles(deps);

    await saveNotifToggles(
      baseline,
      { type_event_relisted: false, category_system: true },
      editor,
      deps,
    );

    expect(sdk.setDoc).toHaveBeenCalledTimes(1);

    expect(sdk.setDoc.mock.calls[0]).toStrictEqual([
      { path: 'siteConfig/featureFlags' },
      { notificationToggles: { category_system: true } },
      { merge: true },
    ]);

    expect(store.featureFlags).toStrictEqual({
      notificationToggles: {
        ...original,
        category_system: true,
      },
      other: 'keep',
    });

    for (const name of OTHER_APIS) {
      expect(sdk[name]).not.toHaveBeenCalled();
    }
  });

  it('俱樂部關閉只寫 false', async () => {
    const baseline = resolveNotifToggles({
      ...ALL_FALSE,
      category_system: true,
    });

    await saveNotifToggles(
      baseline,
      { type_event_relisted: false, category_system: false },
      editor,
      deps,
    );

    expect(sdk.setDoc.mock.calls[0]?.[1]).toStrictEqual({
      notificationToggles: { category_system: false },
    });
  });

  it.each([
    {
      activity: true,
      relisted: true,
      next: false,
      patch: { type_event_relisted: false },
    },
    {
      activity: true,
      relisted: false,
      next: true,
      patch: { type_event_relisted: true },
    },
    {
      activity: false,
      relisted: true,
      next: true,
      patch: { category_activity: true },
    },
    {
      activity: false,
      relisted: false,
      next: true,
      patch: {
        category_activity: true,
        type_event_relisted: true,
      },
    },
  ])('重新上架只寫必要鍵 %#', async ({
    activity,
    relisted,
    next,
    patch,
  }) => {
    const original = {
      ...ALL_FALSE,
      category_activity: activity,
      type_event_relisted: relisted,
      type_welcome: true,
      category_tournament: true,
    };

    resetNotifStore({
      notificationToggles: original,
      other: 123,
    });

    const baseline = await loadNotifToggles(deps);

    const saved = await saveNotifToggles(
      baseline,
      {
        category_system: false,
        type_event_relisted: next,
      },
      editor,
      deps,
    );

    expect(sdk.setDoc).toHaveBeenCalledTimes(1);

    expect(sdk.setDoc.mock.calls[0]).toStrictEqual([
      { path: 'siteConfig/featureFlags' },
      { notificationToggles: patch },
      { merge: true },
    ]);

    expect(store.featureFlags).toStrictEqual({
      notificationToggles: { ...original, ...patch },
      other: 123,
    });

    expect(resolveNotifSwitches(saved)).toStrictEqual({
      category_system: false,
      type_event_relisted: next,
    });
  });

  it('兩顆一起改時只送同一筆必要欄位', async () => {
    const baseline = resolveNotifToggles(ALL_FALSE);

    await saveNotifToggles(
      baseline,
      {
        category_system: true,
        type_event_relisted: true,
      },
      editor,
      deps,
    );

    expect(sdk.setDoc).toHaveBeenCalledTimes(1);

    expect(sdk.setDoc.mock.calls[0]).toStrictEqual([
      { path: 'siteConfig/featureFlags' },
      {
        notificationToggles: {
          category_activity: true,
          category_system: true,
          type_event_relisted: true,
        },
      },
      { merge: true },
    ]);
  });

  it('沒有改動時不寫入，也不送空 map', async () => {
    const baseline = resolveNotifToggles(ALL_FALSE);

    const saved = await saveNotifToggles(
      baseline,
      resolveNotifSwitches(baseline),
      editor,
      deps,
    );

    expect(saved).toBe(baseline);
    expect(sdk.doc).not.toHaveBeenCalled();
    expect(sdk.setDoc).not.toHaveBeenCalled();
  });

  it('第一次儲存成功後，以新基準比較下一次修改', async () => {
    const baseline = resolveNotifToggles(ALL_FALSE);

    const first = await saveNotifToggles(
      baseline,
      {
        category_system: true,
        type_event_relisted: false,
      },
      editor,
      deps,
    );

    await saveNotifToggles(
      first,
      {
        category_system: true,
        type_event_relisted: true,
      },
      editor,
      deps,
    );

    expect(sdk.setDoc).toHaveBeenCalledTimes(2);

    expect(sdk.setDoc.mock.calls[1]?.[1]).toStrictEqual({
      notificationToggles: {
        category_activity: true,
        type_event_relisted: true,
      },
    });
  });

  it.each([false, true])(
    '兩位管理員讀到相同舊值，修改不同開關不互蓋，反向儲存 %s',
    async (reverse) => {
      const original = {
        ...ALL_FALSE,
        type_welcome: true,
        type_role_upgrade: true,
        category_tournament: true,
      };

      resetNotifStore({
        notificationToggles: original,
        untouched: 'keep',
      });

      const [first, second] = await Promise.all([
        loadNotifToggles(deps),
        loadNotifToggles(deps),
      ]);

      const saveActivity = () => saveNotifToggles(
        first,
        {
          type_event_relisted: true,
          category_system: false,
        },
        actor(['admin.notif.toggle'], 'admin-A'),
        deps,
      );

      const saveClub = () => saveNotifToggles(
        second,
        {
          type_event_relisted: false,
          category_system: true,
        },
        actor(['admin.notif.toggle'], 'admin-B'),
        deps,
      );

      if (reverse) {
        await saveClub();
        await saveActivity();
      } else {
        await saveActivity();
        await saveClub();
      }

      expect(sdk.setDoc).toHaveBeenCalledTimes(2);

      const activityPayload = {
        notificationToggles: {
          category_activity: true,
          type_event_relisted: true,
        },
      };

      const clubPayload = {
        notificationToggles: {
          category_system: true,
        },
      };

      expect(
        sdk.setDoc.mock.calls.map((call) => call[1]),
      ).toStrictEqual(
        reverse
          ? [clubPayload, activityPayload]
          : [activityPayload, clubPayload],
      );

      for (const call of sdk.setDoc.mock.calls) {
        expect(call[2]).toStrictEqual({ merge: true });
      }

      expect(store.featureFlags).toStrictEqual({
        notificationToggles: {
          ...original,
          category_activity: true,
          type_event_relisted: true,
          category_system: true,
        },
        untouched: 'keep',
      });
    },
  );

  it('沒有修改權限不能寫入', async () => {
    await expect(saveNotifToggles(
      resolveNotifToggles(ALL_FALSE),
      { type_event_relisted: false, category_system: true },
      actor(['admin.notif.entry']),
      deps,
    )).rejects.toMatchObject({
      code: 'permission-denied',
    });

    expect(sdk.setDoc).not.toHaveBeenCalled();
  });

  it('不可透過非法畫面值夾帶舊鍵', async () => {
    const invalidValues = [
      {
        category_system: true,
        type_event_relisted: false,
        type_welcome: true,
      },
      {
        category_system: true,
        type_event_relisted: 'false',
      },
      {
        category_system: true,
      },
    ];

    for (const invalid of invalidValues) {
      await expect(saveNotifToggles(
        resolveNotifToggles(ALL_FALSE),
        invalid as unknown as NotifSwitches,
        editor,
        deps,
      )).rejects.toMatchObject({
        code: 'invalid-payload',
      });
    }

    expect(sdk.setDoc).not.toHaveBeenCalled();
  });

  it('資料層同樣禁止不安全的活動總開關寫入', async () => {
    const baseline = resolveNotifToggles({
      ...ALL_FALSE,
      type_cancel_signup: true,
    });

    await expect(saveNotifToggles(
      baseline,
      { category_system: false, type_event_relisted: true },
      editor,
      deps,
    )).rejects.toMatchObject({
      code: 'activity-not-isolated',
    });

    expect(sdk.setDoc).not.toHaveBeenCalled();
  });

  it('寫入失敗原樣丟錯，原始設定不變', async () => {
    resetNotifStore({
      notificationToggles: { ...ALL_FALSE },
    });

    store.writeError = new Error('permission-denied');

    await expect(saveNotifToggles(
      resolveNotifToggles(ALL_FALSE),
      { category_system: true, type_event_relisted: false },
      editor,
      deps,
    )).rejects.toThrow('permission-denied');

    expect(store.featureFlags).toStrictEqual({
      notificationToggles: { ...ALL_FALSE },
    });
  });
});
