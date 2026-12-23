// 通知範本「全部儲存」：成功才打勾並關窗；失敗不打勾、可以再按。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { _setDictLoaderForTest, setLocale } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';

import { loadEditableTemplates, saveTemplates } from '../data/notif-templates-admin';
import { TemplateEditorModal } from './TemplateEditorModal';

vi.mock('@/ui/Toast', () => ({ toast: { show: vi.fn() } }));
vi.mock('../data/notif-templates-admin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/notif-templates-admin')>()),
  loadEditableTemplates: vi.fn(),
  saveTemplates: vi.fn(),
}));

beforeAll(async () => {
  _setDictLoaderForTest(null);
  await setLocale('zh-TW');
});

beforeEach(() => {
  vi.mocked(loadEditableTemplates).mockResolvedValue([{ key: 'welcome', title: '歡迎', body: '你好', missing: false }]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

const saveButton = (): HTMLButtonElement => document.querySelector<HTMLButtonElement>('.primary-btn.full-width')!;

describe('TemplateEditorModal 全部儲存', () => {
  it('失敗：進度環收回、從頭到尾不打勾、視窗保留；再按一次成功才打勾並關窗', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let reject: (err: Error) => void = () => undefined;
    vi.mocked(saveTemplates)
      .mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }))
      .mockImplementationOnce(() => new Promise((resolve) => { setTimeout(() => resolve(undefined as never), 30); }));
    const onClose = vi.fn();
    render(<TemplateEditorModal onClose={onClose} />);
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    let checked = false;
    const watcher = new MutationObserver(() => { checked ||= document.querySelector('.signup-ring-check') !== null; });
    watcher.observe(document.body, { childList: true, subtree: true });

    fireEvent.click(saveButton());
    await waitFor(() => expect(saveButton().querySelector('.signup-ring-svg')).not.toBeNull());
    fireEvent.click(saveButton());
    expect(saveTemplates).toHaveBeenCalledTimes(1);
    await act(async () => { reject(new Error('boom')); });
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    await waitFor(() => expect(saveButton().textContent).not.toBe(''));
    expect(checked).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(toast.show).toHaveBeenLastCalledWith(expect.objectContaining({ tone: 'error' }));

    fireEvent.click(saveButton());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    watcher.disconnect();
    expect(checked).toBe(true);
    expect(saveTemplates).toHaveBeenCalledTimes(2);
    expect(toast.show).toHaveBeenLastCalledWith(expect.objectContaining({ tone: 'success' }));
  });
});
