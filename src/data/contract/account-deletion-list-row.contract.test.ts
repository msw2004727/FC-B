import { describe, expect, it } from 'vitest';

import type { AccountDeletionListRow } from './callables';

// 後端 LIST_ROW_KEYS 照抄：FC functions/account-deletion-admin.js :92-96（work/android-total cb5ef3616；3a-integ d7ea11766 同行號）。
// FC repo 不在本 repo 的測試環境裡讀不到，所以寫死；後端增減欄位時這裡與 callables.ts 要一起改（顧問 §3.1920）。
const BACKEND_LIST_ROW_KEYS = [
  'caseId',
  'state',
  'manualFrom',
  'execCursor',
  'requestedAt',
  'cancelBlockedReason',
  'hasValidSnapshot',
  'cancellable',
  'deadlineAt',
  'dayN',
  'confirmationExpired',
  'manualStep',
  'displayName',
  'lockUncertain',
  'restoreStuck',
] as const;

type BackendKey = (typeof BACKEND_LIST_ROW_KEYS)[number];
type RowKey = keyof AccountDeletionListRow;

// 型別層雙向比對（tsc 會檢查）：後端有、前端沒有，或前端多出後端沒有的欄位，都會編譯失敗
type Exact<A, B> = [Exclude<A, B>] extends [never] ? ([Exclude<B, A>] extends [never] ? true : false) : false;
const keysMatch: Exact<BackendKey, RowKey> = true;

// 執行期比對：每個前端欄位都要列在這張表（漏列會編譯失敗），再與後端清單比數量與名稱
const FRONT_KEYS: Record<RowKey, true> = {
  caseId: true,
  state: true,
  manualFrom: true,
  execCursor: true,
  requestedAt: true,
  cancelBlockedReason: true,
  hasValidSnapshot: true,
  cancellable: true,
  deadlineAt: true,
  dayN: true,
  confirmationExpired: true,
  manualStep: true,
  displayName: true,
  lockUncertain: true,
  restoreStuck: true,
};

describe('AccountDeletionListRow 與後端 LIST_ROW_KEYS', () => {
  it('欄位數量與名稱一致（15 欄）', () => {
    expect(keysMatch).toBe(true);
    expect(BACKEND_LIST_ROW_KEYS).toHaveLength(15);
    expect(new Set(BACKEND_LIST_ROW_KEYS).size).toBe(15);
    expect(Object.keys(FRONT_KEYS).sort()).toEqual([...BACKEND_LIST_ROW_KEYS].sort());
  });
});
