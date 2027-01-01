// 推播通知設定測試用的 Firestore SDK 替身：只記錄呼叫、不連線。
import { vi } from 'vitest';

export interface NotifStore {
  /** undefined＝文件不存在。 */
  featureFlags: Record<string, unknown> | undefined;
  /** 讀取要丟的錯（每次讀取取一個；用完即恢復正常）。 */
  readErrors: unknown[];
  /** 讀取暫停：設成 Promise 時 getDoc 會等它。 */
  readGate: Promise<void> | null;
  writeError: unknown;
}

export const store: NotifStore = { featureFlags: undefined, readErrors: [], readGate: null, writeError: null };

export function resetNotifStore(featureFlags?: Record<string, unknown>): void {
  store.featureFlags = featureFlags;
  store.readErrors = [];
  store.readGate = null;
  store.writeError = null;
  vi.clearAllMocks();
}

export const sdk = {
  doc: vi.fn((_db: unknown, collection: string, id: string) => ({ path: `${collection}/${id}` })),
  getDoc: vi.fn(async (ref: { path: string }) => {
    if (store.readGate) await store.readGate;
    if (store.readErrors.length > 0) throw store.readErrors.shift();
    const data = ref.path === 'siteConfig/featureFlags' ? store.featureFlags : undefined;
    return { exists: () => data !== undefined, data: () => data };
  }),
  setDoc: vi.fn(async (
    ref: { path: string },
    data: unknown,
    opts?: unknown,
  ) => {
    if (store.writeError) throw store.writeError;

    if (ref.path !== 'siteConfig/featureFlags') {
      throw new Error('unexpected document');
    }

    const payload = data as Record<string, unknown>;
    const options = opts as { merge?: boolean } | undefined;

    if (options?.merge !== true) {
      store.featureFlags = { ...payload };
      return;
    }

    const current = store.featureFlags ?? {};
    const original = current.notificationToggles;
    const patch = payload.notificationToggles;

    const originalMap =
      original && typeof original === 'object' && !Array.isArray(original)
        ? original as Record<string, unknown>
        : {};

    const patchMap =
      patch && typeof patch === 'object' && !Array.isArray(patch)
        ? patch as Record<string, unknown>
        : {};

    store.featureFlags = {
      ...current,
      ...payload,
      ...(Object.prototype.hasOwnProperty.call(payload, 'notificationToggles')
        ? {
            notificationToggles: Object.keys(patchMap).length > 0
              ? { ...originalMap, ...patchMap }
              : {},
          }
        : {}),
    };
  }),
  updateDoc: vi.fn(async () => {}),
  deleteDoc: vi.fn(async () => {}),
  addDoc: vi.fn(async () => {}),
  getDocs: vi.fn(async () => ({ docs: [] })),
  writeBatch: vi.fn(),
  runTransaction: vi.fn(),
};

/** 除了 doc／getDoc／setDoc 以外的 API 都不該被呼叫。 */
export const OTHER_APIS = ['updateDoc', 'deleteDoc', 'addDoc', 'getDocs', 'writeBatch', 'runTransaction'] as const;

export const ALL_FALSE = {
  category_activity: false,
  category_system: false,
  category_tournament: false,
  type_signup_success: false,
  type_cancel_signup: false,
  type_waitlist_demoted: false,
  type_event_relisted: false,
  type_role_upgrade: false,
  type_welcome: false,
} as const;
