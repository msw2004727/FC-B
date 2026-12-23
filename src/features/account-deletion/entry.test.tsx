import { cleanup, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@/i18n/i18n';
import { _resetAccountDeletionEnabledForTest, DeletionEntry } from './entry';

beforeEach(async () => {
  _resetAccountDeletionEnabledForTest();
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ accountDeletion: false }) })));
  await setLocale('zh-TW');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  _resetAccountDeletionEnabledForTest();
});

describe('入口（顧問 §3.1881 F3）', () => {
  // 預期行為：入口只看「總開關或 accountDeletionPending」，不看是不是審查帳號；
  // 審查帳號點進申請頁後不查狀態、不呼叫伺服器（AccountDeletionPage.test.tsx「審查模式」那組測試斷言 0 次）。
  it('總開關關閉、但已有 pending 旗標：入口照樣顯示（審查帳號也一樣，入口不判斷審查模式）', async () => {
    const { container } = render(<DeletionEntry pending onOpen={() => undefined} />);
    await waitFor(() => {
      expect(container.querySelector('.ad-entry button')?.textContent).toContain('刪除帳號');
    });
  });

  it('總開關關閉、沒有 pending 旗標：不顯示', async () => {
    const { container } = render(<DeletionEntry pending={undefined} onOpen={() => undefined} />);
    await new Promise((r) => setTimeout(r, 0));
    expect(container.querySelector('.ad-entry')).toBeNull();
  });
});
