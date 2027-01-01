import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/preact';

import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.mock('@/data/firestore-sdk', async () => {
  const { sdk } = await import('../notif-test-utils');

  return {
    loadFirestoreSdk: async () => sdk,
  };
});

vi.mock('@/data/firebase', () => ({
  getFirebase: async () => ({ db: {} }),
}));

vi.mock('@/data/callables', () => ({
  callFn: vi.fn(),
}));

const state = vi.hoisted(() => ({
  viewer: null as unknown,
  lastUid: null as string | null,
}));

vi.mock('@/data/auth', () => ({
  getLastKnownAuthUid: () => state.lastUid,
}));

vi.mock('@/core/back-guard', () => ({
  useGoBack: () => vi.fn(),
}));

vi.mock('@/ui/Toast', () => ({
  toast: { show: vi.fn() },
}));

vi.mock('@/features/profile/data/viewer', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/features/profile/data/viewer')>();

  return {
    createMinimalViewer: actual.createMinimalViewer,
    useViewer: () => state.viewer,
  };
});

import { callFn } from '@/data/callables';
import { setLocale } from '@/i18n/i18n';
import {
  createMinimalViewer,
  type ViewerView,
} from '@/features/profile/data/viewer';

import { createPermissionChecker } from '@/features/profile/data/permissions';
import { toast } from '@/ui/Toast';

import {
  ALL_FALSE,
  OTHER_APIS,
  resetNotifStore,
  sdk,
  store,
} from '../notif-test-utils';

import AdminNotifPage from './AdminNotifPage';

const callable = vi.mocked(callFn);
const toastShow = vi.mocked(toast.show);

function viewer(
  role: string,
  opts: {
    rolePermissions?: Record<string, readonly string[]>;
    userGrants?: string[];
  } = {},
): ViewerView {
  return {
    uid: `U-${role}`,
    displayName: role,
    pictureUrl: null,
    role,
    roleLevel: 0,
    teamIds: new Set<string>(),
    capabilities: [],
    hasPermission: createPermissionChecker({
      role,
      rolePermissions: opts.rolePermissions ?? null,
      userGrants: opts.userGrants ?? null,
    }),
  } as ViewerView;
}

const expectedRows = [
  ['activity', 'signup', '報名成功、取消報名', 'none'],
  ['activity', 'waitlist', '候補遞補、改為候補', 'none'],
  ['activity', 'cancelled', '活動取消', 'fixed'],
  ['activity', 'changed', '活動資訊異動', 'fixed'],
  [
    'activity',
    'relisted',
    '活動重新上架',
    'type_event_relisted',
  ],
  ['activity', 'comment', '活動留言', 'fixed'],
  ['activity', 'digest', '每日新活動', 'none'],
  ['social', 'private', '一對一、群組私訊', 'none'],
  ['social', 'friend', '好友申請、關注', 'none'],
  [
    'social',
    'club',
    '俱樂部申請、審核、職位',
    'category_system',
  ],
  ['social', 'tournament', '賽事', 'none'],
  ['admin', 'targeted', '個人、俱樂部、層級發信', 'fixed'],
  ['admin', 'everyone', '全體發信', 'none'],
] as const;

beforeAll(async () => {
  await setLocale('zh-TW');
});

beforeEach(() => {
  resetNotifStore({
    notificationToggles: { ...ALL_FALSE },
  });

  state.lastUid = null;
  state.viewer = null;

  callable.mockReset();

  callable.mockResolvedValue({
    app: true,
    inbox: true,
    pm: true,
    ios: 'on',
  } as never);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function openAs(v: ViewerView): Promise<ReturnType<typeof render>> {
  state.viewer = v;
  const utils = render(<AdminNotifPage />);

  await waitFor(() => {
    expect(
      utils.container.querySelector('.ui-page-spinner'),
    ).toBeNull();
  });

  return utils;
}

function toggle(key: string): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>(
    `[data-notif-toggle-key="${key}"]`,
  );

  if (!input) throw new Error(`missing toggle ${key}`);

  return input;
}

function saveButton(): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>(
    '#notif-settings-save-btn',
  );

  if (!button) throw new Error('missing save button');

  return button;
}

function row(key: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(
    `[data-notif-row="${key}"]`,
  );

  if (!element) throw new Error(`missing row ${key}`);

  return element;
}

function cell(key: string, channel: 'app' | 'line'): HTMLElement {
  const element = row(key).querySelector<HTMLElement>(
    `[data-channel="${channel}"]`,
  );

  if (!element) {
    throw new Error(`missing cell ${key} ${channel}`);
  }

  return element;
}

function statusText(channel: 'app' | 'ios'): string {
  const element = document.querySelector(
    `[data-notif-status="${channel}"] .notif-status-value`,
  );

  if (!element) throw new Error(`missing status ${channel}`);

  return element.textContent?.trim() ?? '';
}

function allInputs(): HTMLInputElement[] {
  return Array.from(
    document.querySelectorAll<HTMLInputElement>(
      '[data-notif-toggle-key]',
    ),
  );
}

describe('入口及修改權限', () => {
  it.each(['user', 'coach', 'captain', 'admin'])(
    '%s 沒有入口碼時不顯示內容，也不讀取任何設定',
    async (role) => {
      await openAs(viewer(role));

      expect(screen.getByText('權限不足')).toBeTruthy();
      expect(allInputs()).toHaveLength(0);
      expect(document.querySelector('[data-notif-row]')).toBeNull();
      expect(document.getElementById('notif-settings-save-btn')).toBeNull();
      expect(sdk.getDoc).not.toHaveBeenCalled();
      expect(callable).not.toHaveBeenCalled();
    },
  );

  it('super_admin 可以操作兩顆開關', async () => {
    await openAs(viewer('super_admin'));

    expect(screen.getByRole('heading', {
      name: '推播通知設定',
    })).toBeTruthy();

    expect(allInputs()).toHaveLength(2);
    expect(toggle('type_event_relisted').disabled).toBe(false);
    expect(toggle('category_system').disabled).toBe(false);
    expect(saveButton().textContent).toBe('儲存');
    expect(saveButton().disabled).toBe(true);
  });

  it('只有入口碼時兩顆開關都不可操作，也沒有儲存鈕', async () => {
    await openAs(viewer('admin', {
      rolePermissions: {
        admin: ['admin.notif.entry'],
      },
    }));

    expect(allInputs()).toHaveLength(2);

    for (const input of allInputs()) {
      expect(input.disabled).toBe(true);

      input.checked = true;
      fireEvent.change(input);

      expect(input.checked).toBe(false);
    }

    expect(document.getElementById('notif-settings-save-btn')).toBeNull();
    expect(sdk.setDoc).not.toHaveBeenCalled();
  });

  it('一般會員取得兩個權限碼後可以儲存', async () => {
    await openAs(viewer('user', {
      userGrants: [
        'admin.notif.entry',
        'admin.notif.toggle',
      ],
    }));

    expect(toggle('category_system').disabled).toBe(false);

    fireEvent.click(toggle('category_system'));

    await waitFor(() => {
      expect(saveButton().disabled).toBe(false);
    });

    fireEvent.click(saveButton());

    await waitFor(() => {
      expect(sdk.setDoc).toHaveBeenCalledTimes(1);
    });
  });

  it('最小 viewer 不先顯示權限不足，也不提前讀取', () => {
    state.viewer = createMinimalViewer('U-super');

    render(<AdminNotifPage />);

    expect(
      document.querySelector('.ui-page-spinner[role="status"]'),
    ).not.toBeNull();

    expect(screen.queryByText('權限不足')).toBeNull();
    expect(sdk.getDoc).not.toHaveBeenCalled();
    expect(callable).not.toHaveBeenCalled();
  });

  it('viewer 到位後重新判斷權限', async () => {
    state.viewer = createMinimalViewer('U-super');
    const view = render(<AdminNotifPage />);

    expect(document.querySelector('.ui-page-spinner')).not.toBeNull();

    state.viewer = viewer('user');
    view.rerender(<AdminNotifPage />);

    expect(screen.getByText('權限不足')).toBeTruthy();
    expect(sdk.getDoc).not.toHaveBeenCalled();

    state.viewer = viewer('super_admin');
    view.rerender(<AdminNotifPage />);

    await waitFor(() => {
      expect(allInputs()).toHaveLength(2);
    });

    expect(screen.queryByText('權限不足')).toBeNull();
  });
});

describe('設定載入保護', () => {
  it('讀取完成前沒有表格與儲存鈕', async () => {
    let release!: () => void;

    store.readGate = new Promise<void>((resolve) => {
      release = resolve;
    });

    state.viewer = viewer('super_admin');
    render(<AdminNotifPage />);

    await waitFor(() => {
      expect(sdk.getDoc).toHaveBeenCalledTimes(1);
    });

    const status = screen.getByRole('status');

    expect(status.classList.contains('ui-page-spinner')).toBe(true);
    expect(status.querySelector('.ui-page-spinner__ring')).not.toBeNull();
    expect(status.getAttribute('aria-label')).toBe('載入中…');
    expect(status.textContent).toBe('不要催，已經在努力加載中！');

    expect(document.querySelector('[data-notif-row]')).toBeNull();
    expect(allInputs()).toHaveLength(0);
    expect(document.getElementById('notif-settings-save-btn')).toBeNull();
    expect(sdk.setDoc).not.toHaveBeenCalled();

    release();

    await waitFor(() => {
      expect(allInputs()).toHaveLength(2);
    });
  });

  it('設定讀取失敗不顯示表格，不能儲存，可重新載入', async () => {
    store.readErrors.push(new Error('unavailable'));

    vi.spyOn(console, 'error').mockImplementation(() => {});

    await openAs(viewer('super_admin'));

    expect(screen.getByRole('alert').textContent).toContain('載入失敗');
    expect(document.querySelector('[data-notif-row]')).toBeNull();
    expect(allInputs()).toHaveLength(0);
    expect(document.getElementById('notif-settings-save-btn')).toBeNull();
    expect(sdk.setDoc).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', {
      name: '重新載入',
    }));

    await waitFor(() => {
      expect(allInputs()).toHaveLength(2);
    });

    expect(sdk.getDoc).toHaveBeenCalledTimes(2);
    expect(saveButton().disabled).toBe(true);
    expect(sdk.setDoc).not.toHaveBeenCalled();
  });

  it('文件不存在時兩顆開關預設開啟', async () => {
    resetNotifStore(undefined);

    await openAs(viewer('super_admin'));

    expect(allInputs()).toHaveLength(2);
    expect(toggle('type_event_relisted').checked).toBe(true);
    expect(toggle('category_system').checked).toBe(true);
  });

  it('九個鍵都是 false 時兩顆都關閉且可操作', async () => {
    await openAs(viewer('super_admin'));

    expect(allInputs()).toHaveLength(2);

    for (const input of allInputs()) {
      expect(input.checked).toBe(false);
      expect(input.disabled).toBe(false);
    }
  });

  it.each([
    [true, true, true],
    [true, false, false],
    [false, true, false],
    [false, false, false],
  ] as const)(
    '畫面合併活動總開關 %s 與重新上架 %s',
    async (activity, relisted, expected) => {
      resetNotifStore({
        notificationToggles: {
          ...ALL_FALSE,
          category_activity: activity,
          type_event_relisted: relisted,
          category_system: true,
        },
      });

      await openAs(viewer('super_admin'));

      expect(toggle('type_event_relisted').checked).toBe(expected);
      expect(toggle('category_system').checked).toBe(true);
    },
  );

  it('可能連動其他活動類型時鎖住重新上架，俱樂部可操作', async () => {
    resetNotifStore({
      notificationToggles: {
        ...ALL_FALSE,
        type_signup_success: true,
      },
    });

    await openAs(viewer('super_admin'));

    const activity = toggle('type_event_relisted');

    expect(activity.disabled).toBe(true);

    activity.checked = true;
    fireEvent.change(activity);

    expect(activity.checked).toBe(false);
    expect(toggle('category_system').disabled).toBe(false);

    fireEvent.click(toggle('category_system'));

    await waitFor(() => {
      expect(saveButton().disabled).toBe(false);
    });

    fireEvent.click(saveButton());

    await waitFor(() => {
      expect(sdk.setDoc).toHaveBeenCalledTimes(1);
    });

    expect(sdk.setDoc.mock.calls[0]?.[1]).toStrictEqual({
      notificationToggles: {
        category_system: true,
      },
    });
  });
});

describe('分組及兩欄內容', () => {
  it('狀態卡、欄名、三張分組卡依序排列', async () => {
    await openAs(viewer('super_admin'));

    const panel = document.querySelector('.notif-panel');

    expect(panel).not.toBeNull();

    const children = Array.from(panel!.children);

    expect(children[0]?.classList.contains('notif-status-card')).toBe(true);
    expect(children[1]?.classList.contains('notif-columns')).toBe(true);

    expect(
      Array.from(document.querySelectorAll('.notif-column'))
        .map((element) => element.textContent?.trim()),
    ).toStrictEqual(['App', 'LINE']);

    expect(
      document.querySelectorAll('.notif-column svg'),
    ).toHaveLength(2);

    expect(
      Array.from(document.querySelectorAll('.notif-sec'))
        .map((element) => element.textContent),
    ).toStrictEqual(['活動', '社群', '後台']);

    expect(
      document.querySelectorAll('.notif-group > .notif-card'),
    ).toHaveLength(3);

    expect(
      Array.from(document.querySelectorAll('[data-notif-row]'))
        .map((element) => element.getAttribute('data-notif-row')),
    ).toStrictEqual(expectedRows.map((item) => item[1]));

    expect(document.querySelectorAll('[data-channel="app"]'))
      .toHaveLength(13);

    expect(document.querySelectorAll('[data-channel="line"]'))
      .toHaveLength(13);

    expect(allInputs()).toHaveLength(2);

    expect(
      screen.queryByText('只影響 LINE 推播，站內信照常送出'),
    ).toBeNull();
  });

  it.each(expectedRows)(
    '%s / %s 的列名與兩個發送欄位正確',
    async (group, key, label, lineType) => {
      await openAs(viewer('super_admin'));

      const current = row(key);

      expect(
        current.closest('[data-notif-group]')
          ?.getAttribute('data-notif-group'),
      ).toBe(group);

      expect(
        current.querySelector('.notif-label')?.textContent,
      ).toBe(label);

      const app = cell(key, 'app');
      const line = cell(key, 'line');

      expect(app.textContent?.trim()).toBe('會送');
      expect(app.classList.contains('notif-fixed')).toBe(true);
      expect(app.querySelector('input, button')).toBeNull();

      if (lineType === 'fixed') {
        expect(line.textContent?.trim()).toBe('會送');
        expect(line.classList.contains('notif-fixed')).toBe(true);
        expect(line.querySelector('input, button')).toBeNull();
      } else if (lineType === 'none') {
        expect(
          line.querySelector('[aria-hidden="true"]')?.textContent,
        ).toBe('—');

        expect(
          line.querySelector('.notif-sr-only')?.textContent?.trim(),
        ).toBe('不發送');

        expect(line.querySelector('input, button')).toBeNull();
      } else {
        expect(line.querySelector('input')).toBe(toggle(lineType));

        expect(toggle(lineType).getAttribute('aria-label'))
          .toBe(`${label} LINE`);

        expect(
          line.querySelector('.toggle-switch .toggle-slider'),
        ).not.toBeNull();

        expect(line.querySelector('.notif-fixed')).toBeNull();
        expect(line.querySelector('.notif-none')).toBeNull();
      }
    },
  );
});

describe('App 與 iPhone 狀態', () => {
  it.each([
    {
      app: true,
      inbox: true,
      pm: true,
      ios: 'on',
      appText: '運作中',
      iosText: '運作中',
      dimmed: [] as string[],
    },
    {
      app: true,
      inbox: true,
      pm: false,
      ios: 'on',
      appText: '運作中',
      iosText: '運作中',
      dimmed: ['private'],
    },
    {
      app: true,
      inbox: false,
      pm: false,
      ios: 'test',
      appText: '只送報名、候補、新活動',
      iosText: '測試中',
      dimmed: [
        'cancelled',
        'changed',
        'relisted',
        'comment',
        'private',
        'friend',
        'club',
        'tournament',
        'targeted',
        'everyone',
      ],
    },
    {
      app: false,
      inbox: true,
      pm: true,
      ios: 'off',
      appText: '暫停',
      iosText: '暫停',
      dimmed: expectedRows.map((item) => item[1]),
    },
    {
      app: false,
      inbox: false,
      pm: false,
      ios: 'on',
      appText: '暫停',
      iosText: '運作中',
      dimmed: expectedRows.map((item) => item[1]),
    },
  ])(
    'App $app、收件匣 $inbox、私訊 $pm、iPhone $ios 的文字及停送的列',
    async ({
      app,
      inbox,
      pm,
      ios,
      appText,
      iosText,
      dimmed,
    }) => {
      callable.mockResolvedValueOnce({
        app,
        inbox,
        pm,
        ios,
      } as never);

      await openAs(viewer('super_admin'));

      await waitFor(() => {
        expect(statusText('app')).toBe(appText);
        expect(statusText('ios')).toBe(iosText);
      });

      expect(callable).toHaveBeenCalledWith('getPushStatus', {});

      expect(
        document.querySelector('[data-notif-status="app"]')
          ?.textContent,
      ).toContain('App 推播');

      expect(
        document.querySelector('[data-notif-status="ios"]')
          ?.textContent,
      ).toContain('iPhone');

      const faded = new Set<string>(dimmed);

      for (const [, key] of expectedRows) {
        expect(cell(key, 'app').classList.contains('notif-none'))
          .toBe(faded.has(key));

      }

      expect(toggle('category_system').disabled).toBe(false);
      expect(toggle('type_event_relisted').disabled).toBe(false);
    },
  );

  it('狀態讀取失敗顯示讀不到，不猜狀態且仍能儲存', async () => {
    callable.mockRejectedValueOnce(new Error('unavailable'));

    await openAs(viewer('super_admin'));

    await waitFor(() => {
      expect(statusText('app')).toBe('讀不到');
      expect(statusText('ios')).toBe('讀不到');
    });

    expect(document.querySelectorAll('[data-notif-row]'))
      .toHaveLength(13);

    expect(document.querySelectorAll('[data-channel="app"].notif-none'))
      .toHaveLength(0);

    fireEvent.click(toggle('category_system'));

    await waitFor(() => {
      expect(saveButton().disabled).toBe(false);
    });

    fireEvent.click(saveButton());

    await waitFor(() => {
      expect(sdk.setDoc).toHaveBeenCalledTimes(1);
    });
  });

  it('狀態格式錯誤顯示讀不到，不誤判為暫停', async () => {
    callable.mockResolvedValueOnce({
      app: false,
      inbox: false,
      pm: false,
      ios: 'invalid',
    } as never);

    await openAs(viewer('super_admin'));

    await waitFor(() => {
      expect(statusText('app')).toBe('讀不到');
      expect(statusText('ios')).toBe('讀不到');
    });

    expect(document.querySelectorAll('[data-channel="app"].notif-none'))
      .toHaveLength(0);
  });

  it('狀態仍在等待時，設定表格可以先出現', async () => {
    let release!: (value: unknown) => void;

    const pending = new Promise<unknown>((resolve) => {
      release = resolve;
    });

    callable.mockReturnValueOnce(
      pending as ReturnType<typeof callFn>,
    );

    await openAs(viewer('super_admin'));

    expect(allInputs()).toHaveLength(2);
    expect(statusText('app')).toBe('…');
    expect(statusText('ios')).toBe('…');

    release({
      app: true,
      inbox: false,
      pm: false,
      ios: 'test',
    });

    await waitFor(() => {
      expect(statusText('app')).toBe('只送報名、候補、新活動');
      expect(statusText('ios')).toBe('測試中');
    });
  });
});

describe('儲存', () => {
  it('尚未修改時禁止儲存，來回切換後也不寫入', async () => {
    await openAs(viewer('super_admin'));

    expect(saveButton().disabled).toBe(true);

    fireEvent.click(saveButton());
    expect(sdk.setDoc).not.toHaveBeenCalled();

    fireEvent.click(toggle('category_system'));

    await waitFor(() => {
      expect(saveButton().disabled).toBe(false);
    });

    fireEvent.click(toggle('category_system'));

    await waitFor(() => {
      expect(saveButton().disabled).toBe(true);
    });

    fireEvent.click(saveButton());

    expect(sdk.setDoc).not.toHaveBeenCalled();
  });

  it('只改俱樂部，保留所有其他鍵及文件欄位', async () => {
    const original = {
      ...ALL_FALSE,
      type_role_upgrade: true,
      type_welcome: true,
      category_tournament: true,
    };

    resetNotifStore({
      notificationToggles: original,
      other: 'keep',
    });

    await openAs(viewer('super_admin'));

    fireEvent.click(toggle('category_system'));

    await waitFor(() => {
      expect(toggle('category_system').checked).toBe(true);
      expect(saveButton().disabled).toBe(false);
    });

    fireEvent.click(saveButton());

    await waitFor(() => {
      expect(sdk.setDoc).toHaveBeenCalledTimes(1);
    });

    expect(sdk.setDoc.mock.calls[0]).toStrictEqual([
      { path: 'siteConfig/featureFlags' },
      {
        notificationToggles: {
          category_system: true,
        },
      },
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

    await waitFor(() => {
      expect(toastShow).toHaveBeenCalledWith({
        message: '推播通知設定已儲存',
        tone: 'success',
      });
    });

    expect(saveButton().disabled).toBe(true);
  });

  it('重新上架由全關開啟，只送兩個必要鍵', async () => {
    await openAs(viewer('super_admin'));

    fireEvent.click(toggle('type_event_relisted'));

    await waitFor(() => {
      expect(saveButton().disabled).toBe(false);
    });

    fireEvent.click(saveButton());

    await waitFor(() => {
      expect(sdk.setDoc).toHaveBeenCalledTimes(1);
    });

    expect(sdk.setDoc.mock.calls[0]).toStrictEqual([
      { path: 'siteConfig/featureFlags' },
      {
        notificationToggles: {
          category_activity: true,
          type_event_relisted: true,
        },
      },
      { merge: true },
    ]);

    expect(store.featureFlags).toStrictEqual({
      notificationToggles: {
        ...ALL_FALSE,
        category_activity: true,
        type_event_relisted: true,
      },
    });
  });

  it('重新上架關閉保留活動總開關', async () => {
    resetNotifStore({
      notificationToggles: {
        ...ALL_FALSE,
        category_activity: true,
        type_event_relisted: true,
      },
    });

    await openAs(viewer('super_admin'));

    fireEvent.click(toggle('type_event_relisted'));

    await waitFor(() => {
      expect(saveButton().disabled).toBe(false);
    });

    fireEvent.click(saveButton());

    await waitFor(() => {
      expect(sdk.setDoc).toHaveBeenCalledTimes(1);
    });

    expect(sdk.setDoc.mock.calls[0]?.[1]).toStrictEqual({
      notificationToggles: {
        type_event_relisted: false,
      },
    });

    expect(store.featureFlags).toStrictEqual({
      notificationToggles: {
        ...ALL_FALSE,
        category_activity: true,
        type_event_relisted: false,
      },
    });
  });

  it('儲存後更新基準，下一次不重送前次修改', async () => {
    await openAs(viewer('super_admin'));

    fireEvent.click(toggle('category_system'));

    await waitFor(() => {
      expect(saveButton().disabled).toBe(false);
    });

    fireEvent.click(saveButton());

    await waitFor(() => {
      expect(toastShow).toHaveBeenCalledWith({
        message: '推播通知設定已儲存',
        tone: 'success',
      });

      expect(toggle('type_event_relisted').disabled).toBe(false);
      expect(saveButton().disabled).toBe(true);
    });

    fireEvent.click(toggle('type_event_relisted'));

    await waitFor(() => {
      expect(saveButton().disabled).toBe(false);
    });

    fireEvent.click(saveButton());

    await waitFor(() => {
      expect(sdk.setDoc).toHaveBeenCalledTimes(2);
    });

    expect(sdk.setDoc.mock.calls[1]?.[1]).toStrictEqual({
      notificationToggles: {
        category_activity: true,
        type_event_relisted: true,
      },
    });
  });

  it('儲存失敗保留畫面值，允許重試', async () => {
    store.writeError = new Error('permission-denied');

    vi.spyOn(console, 'error').mockImplementation(() => {});

    await openAs(viewer('super_admin'));

    fireEvent.click(toggle('category_system'));

    await waitFor(() => {
      expect(saveButton().disabled).toBe(false);
    });

    fireEvent.click(saveButton());

    await waitFor(() => {
      expect(toastShow).toHaveBeenCalledWith({
        message: '儲存失敗，請稍後再試',
        tone: 'error',
      });

      expect(saveButton().disabled).toBe(false);
    });

    expect(toggle('category_system').checked).toBe(true);

    expect(store.featureFlags).toStrictEqual({
      notificationToggles: { ...ALL_FALSE },
    });

    store.writeError = null;

    fireEvent.click(saveButton());

    await waitFor(() => {
      expect(sdk.setDoc).toHaveBeenCalledTimes(2);
    });

    expect(store.featureFlags).toStrictEqual({
      notificationToggles: {
        ...ALL_FALSE,
        category_system: true,
      },
    });
  });
});
