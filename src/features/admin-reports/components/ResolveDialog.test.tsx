// C8a-3 標記結果對話框：四選一、使用者對象停用「已移除內容」、伺服器錯誤碼提示、已被他人處理停用確定、備註選填 0／200。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ReportTargetRow } from '@/data/contract/callables';

import { ReportCallError } from '../data/reports-data';
import { NOTE_MAX, ResolveDialog, resolveErrorText } from './ResolveDialog';

const TID = 'e'.repeat(40);

function row(type: ReportTargetRow['targetType']): ReportTargetRow {
  return {
    reportTargetId: TID, targetType: type, ids: {}, reportedUid: 'u-x', status: 'open', count: 2, cycle: 1,
    lastReason: 'spam', firstReportAtMs: 1, lastReportAtMs: 2, outcome: null, resolvedAtMs: null, note: null,
    display: { reportedName: '對象', reportedAvatar: null, title: null, excerpt: null, contentDeleted: false, cancelled: false },
    targetGone: false,
  } as ReportTargetRow;
}

function radio(label: string): HTMLInputElement {
  return screen.getByLabelText(label) as HTMLInputElement;
}
function confirmBtn(): HTMLButtonElement {
  return document.querySelector('[data-act="confirm"]') as HTMLButtonElement;
}

afterEach(() => cleanup());

describe('ResolveDialog', () => {
  it('使用者對象「已移除內容」停用；留言對象可選；沒選不能確定', () => {
    render(<ResolveDialog row={row('user')} onClose={vi.fn()} onDone={vi.fn()} submit={vi.fn()} />);
    expect(radio('已移除內容').disabled).toBe(true);
    expect(radio('已停權').disabled).toBe(false);
    expect(confirmBtn().disabled).toBe(true);
    expect(screen.getByText('移除內容、停權要先到對應頁面做')).toBeTruthy();
    cleanup();
    render(<ResolveDialog row={row('comment')} onClose={vi.fn()} onDone={vi.fn()} submit={vi.fn()} />);
    expect(radio('已移除內容').disabled).toBe(false);
  });

  it('送出帶結果與備註，成功後回報結果', async () => {
    const submit = vi.fn().mockResolvedValue(undefined);
    const onDone = vi.fn();
    render(<ResolveDialog row={row('user')} onClose={vi.fn()} onDone={onDone} submit={submit} />);
    fireEvent.click(radio('已警告'));
    fireEvent.input(screen.getByPlaceholderText('只有管理員看得到'), { target: { value: '已私訊提醒' } });
    fireEvent.click(confirmBtn());
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('warned', '已私訊提醒'));
    expect(submit).toHaveBeenCalledWith(TID, 'warned', '已私訊提醒');
  });

  it('結果不符：依結果與類型提示，可改選再送', async () => {
    const submit = vi.fn().mockRejectedValue(new ReportCallError('REPORT_OUTCOME_MISMATCH'));
    render(<ResolveDialog row={row('user')} onClose={vi.fn()} onDone={vi.fn()} submit={submit} />);
    fireEvent.click(radio('已停權'));
    fireEvent.click(confirmBtn());
    await screen.findByText('對方還沒停權，請先停權');
    expect(confirmBtn().disabled).toBe(false);
    fireEvent.click(radio('不成立'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('已被其他管理員處理：提示、停用確定與選項，關閉時通知頁面重讀', async () => {
    const submit = vi.fn().mockRejectedValue(new ReportCallError('REPORT_ALREADY_RESOLVED'));
    const onDone = vi.fn();
    const onClose = vi.fn();
    render(<ResolveDialog row={row('event')} onClose={onClose} onDone={onDone} submit={submit} />);
    fireEvent.click(radio('不成立'));
    fireEvent.click(confirmBtn());
    await screen.findByText('其他管理員已處理這筆檢舉');
    expect(confirmBtn().disabled).toBe(true);
    expect(radio('已警告').disabled).toBe(true);
    fireEvent.click(screen.getByText('取消'));
    expect(onDone).toHaveBeenCalledWith(null, '');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('錯誤碼對照', () => {
    expect(resolveErrorText('REPORT_OUTCOME_MISMATCH', 'content_removed', row('event'))).toBe('活動還在，請先取消活動');
    expect(resolveErrorText('REPORT_OUTCOME_MISMATCH', 'content_removed', row('comment'))).toBe('內容還在，請先刪除');
    expect(resolveErrorText('REPORT_OUTCOME_MISMATCH', 'restricted', row('reply'))).toBe('對方還沒停權，請先停權');
    expect(resolveErrorText('REPORT_FORBIDDEN', 'warned', row('user'))).toBe('沒有權限');
    expect(resolveErrorText('REPORT_TARGET_NOT_FOUND', 'warned', row('user'))).toBe('找不到這筆檢舉');
    expect(resolveErrorText('REPORT_FAILED', 'warned', row('user'))).toBe('送出失敗，請重試');
  });

  it('備註上限 200、選填', () => {
    render(<ResolveDialog row={row('user')} onClose={vi.fn()} onDone={vi.fn()} submit={vi.fn()} />);
    const ta = screen.getByPlaceholderText('只有管理員看得到') as HTMLTextAreaElement;
    expect(NOTE_MAX).toBe(200);
    fireEvent.click(radio('不成立'));
    expect(confirmBtn().disabled).toBe(false);
    fireEvent.input(ta, { target: { value: '字'.repeat(200) } });
    expect(confirmBtn().disabled).toBe(false);
    fireEvent.input(ta, { target: { value: '字'.repeat(201) } });
    expect(confirmBtn().disabled).toBe(true);
    expect(ta.getAttribute('aria-invalid')).toBe('true');
  });

  it('Esc 與取消關閉（未送出）', () => {
    const onClose = vi.fn();
    render(<ResolveDialog row={row('user')} onClose={onClose} onDone={vi.fn()} submit={vi.fn()} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
