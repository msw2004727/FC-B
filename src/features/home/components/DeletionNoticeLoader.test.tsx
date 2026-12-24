import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@/i18n/i18n';

const h = vi.hoisted(() => ({ callFn: vi.fn() }));
vi.mock('@/data/callables', () => ({ callFn: h.callFn }));

import { DeletionNoticeLoader } from './DeletionNoticeLoader';

const DAY = 86_400_000;
const KEY = 'fcb:deletion-lookup';
const seed = (): void =>
  localStorage.setItem(KEY, JSON.stringify({ code: 'K7QM3XRP9TDH', caseId: 'a', dueAt: Date.now() + 20 * DAY, submittedAt: Date.now() - 8 * DAY }));
const done = { status: 'completed', completedAt: new Date(2027, 0, 12).getTime() };
/** 延後時間過完，再讓動態 import 與查詢跑完。 */
async function settle(): Promise<void> {
  await act(async () => { await new Promise((r) => setTimeout(r, 1900)); });
}

beforeEach(async () => {
  h.callFn.mockReset();
  h.callFn.mockResolvedValue(done);
  localStorage.clear();
  await setLocale('zh-TW');
});
afterEach(cleanup);

describe('首頁的刪除完成卡片', () => {
  it('首頁畫完後才查；已完成就顯示；按知道了清掉紀錄', async () => {
    seed();
    render(<DeletionNoticeLoader signedIn={false} />);
    expect(h.callFn).not.toHaveBeenCalled();
    await waitFor(() => expect(document.body.textContent).toContain('帳號已刪除完成'), { timeout: 8000 });
    expect(document.body.textContent).toContain('完成日期 1/12');
    const ok = [...document.querySelectorAll('button')].find((b) => b.textContent === '知道了')!;
    await act(async () => { fireEvent.click(ok); });
    expect(document.body.textContent).not.toContain('帳號已刪除完成');
    expect(localStorage.getItem(KEY)).toBeNull();
  }, 15_000);

  it('已登入（含還在還原登入）：不查、不顯示', async () => {
    seed();
    render(<DeletionNoticeLoader signedIn />);
    await settle();
    expect(h.callFn).not.toHaveBeenCalled();
    expect(document.body.textContent).toBe('');
  });

  it('顯示中換成登入狀態：卡片收掉', async () => {
    seed();
    const ui = render(<DeletionNoticeLoader signedIn={false} />);
    await waitFor(() => expect(document.body.textContent).toContain('帳號已刪除完成'), { timeout: 8000 });
    ui.rerender(<DeletionNoticeLoader signedIn />);
    expect(document.body.textContent).toBe('');
  }, 15_000);

  it('沒有本機紀錄：不查', async () => {
    render(<DeletionNoticeLoader signedIn={false} />);
    await settle();
    expect(h.callFn).not.toHaveBeenCalled();
  });
});
