import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/preact';

const t = (k: string, p?: Record<string, string | number>): string =>
  p && typeof p.name === 'string' ? `${k}:${p.name}` : k;

vi.mock('../moderation-i18n', () => ({
  useModerationT: () => t,
  getModerationT: async () => t,
}));

const sendReportMock = vi.fn();
vi.mock('../data/report-api', async () => {
  const actual = await vi.importActual<typeof import('../data/report-api')>('../data/report-api');
  return {
    ...actual,
    sendReport: (target: unknown, reason: unknown, detail: unknown) =>
      sendReportMock(target, reason, detail),
  };
});

const toastShowMock = vi.fn();
vi.mock('@/ui/Toast', () => ({
  toast: { show: (...args: unknown[]) => toastShowMock(...args) },
}));

import { ReportSheet } from './ReportSheet';
import { ReportError } from '../data/report-api';

describe('ReportSheet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => cleanup());

  it('event 目標顯示 fake 開頭 6 項', () => {
    const { getAllByRole, getByRole } = render(
      <ReportSheet target={{ targetType: 'event', eventId: 'E1' }} onClose={() => undefined} />,
    );
    const radios = getAllByRole('radio');
    expect(radios).toHaveLength(6);
    expect(radios[0]).toBe(getByRole('radio', { name: /reason\.fake/ }));
  });

  it('comment 目標顯示 harassment 開頭', () => {
    const { getAllByRole, getByRole } = render(
      <ReportSheet target={{ targetType: 'comment', eventId: 'E1', commentId: 'C1' }} onClose={() => undefined} />,
    );
    const radios = getAllByRole('radio');
    expect(radios).toHaveLength(6);
    expect(radios[0]).toBe(getByRole('radio', { name: /reason\.harassment/ }));
  });

  it('選 other 且說明空白時送出鈕 disabled', () => {
    const { getByRole } = render(
      <ReportSheet target={{ targetType: 'comment', eventId: 'E1', commentId: 'C1' }} onClose={() => undefined} />,
    );
    const other = getByRole('radio', { name: /reason\.other/ });
    fireEvent.click(other);
    const submit = getByRole('button', { name: 'submit' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
  });

  it('送出 ok → onClose 與成功 toast', async () => {
    sendReportMock.mockResolvedValue('ok');
    const onClose = vi.fn();
    const { getByRole } = render(
      <ReportSheet target={{ targetType: 'comment', eventId: 'E1', commentId: 'C1' }} onClose={onClose} />,
    );
    const submit = getByRole('button', { name: 'submit' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(toastShowMock).toHaveBeenCalledWith({ message: 'received', tone: 'success' });
  });

  it('demo → 不呼叫 onClose', async () => {
    sendReportMock.mockResolvedValue('demo');
    const onClose = vi.fn();
    const { getByRole } = render(
      <ReportSheet target={{ targetType: 'comment', eventId: 'E1', commentId: 'C1' }} onClose={onClose} />,
    );
    fireEvent.click(getByRole('button', { name: 'submit' }));
    await new Promise((r) => setTimeout(r, 0));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('ReportError(REPORT_RATE_LIMITED) → toast err.rate 不關', async () => {
    sendReportMock.mockRejectedValue(new ReportError('REPORT_RATE_LIMITED'));
    const onClose = vi.fn();
    const { getByRole } = render(
      <ReportSheet target={{ targetType: 'comment', eventId: 'E1', commentId: 'C1' }} onClose={onClose} />,
    );
    fireEvent.click(getByRole('button', { name: 'submit' }));
    await waitFor(() =>
      expect(toastShowMock).toHaveBeenCalledWith({ message: 'err.rate', tone: 'error' }),
    );
    expect(onClose).not.toHaveBeenCalled();
  });
});
