import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@/i18n/i18n';
import { isAccountDeletionBlockedError } from '@/data/auth';
import DeletionBlockedOverlay from './components/BlockedOverlay';
import { mountDeletionBlocked } from './blocked-mount';

afterEach(() => {
  cleanup();
});

describe('登入被擋（ACCOUNT_DELETION_IN_PROGRESS）', () => {
  it('只認 createCustomToken 回的這個訊息', () => {
    expect(isAccountDeletionBlockedError({ code: 'functions/permission-denied', message: 'ACCOUNT_DELETION_IN_PROGRESS' })).toBe(true);
    expect(isAccountDeletionBlockedError({ code: 'functions/permission-denied', message: 'REVIEWER_DENIED' })).toBe(false);
    expect(isAccountDeletionBlockedError(null)).toBe(false);
  });

  it('整頁說明載入功能字典後顯示；按回首頁關閉', async () => {
    await setLocale('zh-TW');
    const onClose = vi.fn();
    render(<DeletionBlockedOverlay onClose={onClose} />);
    await waitFor(() => {
      expect(document.body.textContent).toContain('帳號刪除處理中');
    });
    expect(document.body.querySelector('.ad-blocked-layer')?.getAttribute('role')).toBe('dialog');
    const home = [...document.body.querySelectorAll('button')].find((b) => b.textContent?.includes('回首頁'));
    await act(async () => {
      fireEvent.click(home as HTMLButtonElement);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('auth.ts 動態載入的掛載函式：只掛一個，回首頁後卸載（顧問 §3.1881 F2）', async () => {
    await setLocale('zh-TW');
    mountDeletionBlocked();
    mountDeletionBlocked();
    expect(document.querySelectorAll('#account-deletion-blocked')).toHaveLength(1);
    await waitFor(() => {
      expect(document.body.textContent).toContain('帳號刪除處理中');
    });
    const home = [...document.body.querySelectorAll('#account-deletion-blocked button')].find((b) => b.textContent?.includes('回首頁'));
    await act(async () => {
      fireEvent.click(home as HTMLButtonElement);
    });
    expect(document.querySelector('#account-deletion-blocked')).toBeNull();
    mountDeletionBlocked();
    expect(document.querySelectorAll('#account-deletion-blocked')).toHaveLength(1);
    await waitFor(() => {
      expect(document.querySelector('#account-deletion-blocked button')).not.toBeNull();
    });
    await act(async () => {
      fireEvent.click(document.querySelector('#account-deletion-blocked button') as HTMLButtonElement);
    });
    expect(document.querySelector('#account-deletion-blocked')).toBeNull();
  });
});

describe('被擋畫面的查進度入口', () => {
  it('有連到刪除帳號頁的一行；按了關掉蓋版', async () => {
    await setLocale('zh-TW');
    const onClose = vi.fn();
    render(<DeletionBlockedOverlay onClose={onClose} />);
    await waitFor(() => expect(document.body.textContent).toContain('可以用查詢碼查進度'));
    const link = document.querySelector('.ad-blocked a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/account/delete');
    link.addEventListener('click', (e) => e.preventDefault());
    await act(async () => { fireEvent.click(link); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
