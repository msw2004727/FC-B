import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureFeatureLocale, setLocale } from '@/i18n/i18n';

const h = vi.hoisted(() => ({
  callFn: vi.fn(),
  confirm: vi.fn(),
  toast: vi.fn(),
  viewer: { uid: null as string | null, authPending: false },
}));

vi.mock('@/data/callables', () => ({ callFn: h.callFn }));
vi.mock('@/data/reviewer-mode', () => ({
  isReviewerMode: () => false,
  isReviewerExpectedDenial: () => false,
  showReviewerDemo: async () => undefined,
}));
vi.mock('@/data/auth', () => ({ signIn: async () => undefined }));
vi.mock('@/features/profile/data/viewer', () => ({ useViewer: () => h.viewer }));
vi.mock('@/ui/AppConfirm', () => ({ appConfirm: (...args: unknown[]) => h.confirm(...args) }));
vi.mock('@/ui/Toast', () => ({ toast: { show: (...args: unknown[]) => h.toast(...args) } }));

import AccountDeletionPage from './pages/AccountDeletionPage';
import { LOOKUP_STORE_KEY } from './lookup';

const DAY = 86_400_000;
const CODE = 'K7QM3XRP9TDH';
const SUBMITTED = {
  caseId: 'DR-1215-7KQ3',
  status: 'submitted',
  canWithdraw: true,
  submittedAt: Date.now(),
  withdrawableUntil: Date.now() + 7 * DAY,
  dueAt: Date.now() + 30 * DAY,
  holdReason: null,
};

const text = (): string => document.body.textContent ?? '';
const button = (label: string): HTMLButtonElement => {
  const el = [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
  if (!el) throw new Error(`找不到按鈕「${label}」`);
  return el;
};
const field = (): HTMLInputElement => document.body.querySelector('.ad-lookup input') as HTMLInputElement;
const box = (): HTMLElement | null => document.body.querySelector('.ad-result');

async function query(value: string): Promise<void> {
  await act(async () => { fireEvent.input(field(), { target: { value } }); });
  await act(async () => { fireEvent.click(button('查詢結果')); });
}

beforeEach(async () => {
  h.callFn.mockReset();
  h.confirm.mockReset();
  h.toast.mockReset();
  h.viewer = { uid: null, authPending: false };
  localStorage.clear();
  await setLocale('zh-TW');
  await ensureFeatureLocale('account-deletion');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('未登入的查詢區', () => {
  it('在「請先登入」下方', () => {
    render(<AccountDeletionPage />);
    expect(text()).toContain('請先登入');
    expect(text()).toContain('已經送出申請？');
    expect(field().value).toBe('');
    expect(box()).toBeNull();
  });

  it.each([
    [{ status: 'completed', completedAt: new Date(2027, 0, 12).getTime() }, 'completed', ['帳號已刪除完成', '完成日期 1/12', '進行中賽事的資料，賽事結束後自動處理']],
    [{ status: 'pending', dueAt: new Date(2099, 0, 14).getTime() }, 'pending', ['還在處理', '預計 1/14 前完成']],
    [{ status: 'pending', dueAt: new Date(2000, 0, 14).getTime() }, 'overdue', ['還在處理', '已超過預計日期，請私訊 @toosterx', 'msw741121@toosterx.com']],
    [{ status: 'not_found' }, 'notFound', ['查不到這組查詢碼', '請檢查有沒有打錯。', '撤回的申請，或完成超過 90 天']],
  ])('結果框 %#', async (response, kind, words) => {
    h.callFn.mockResolvedValue(response);
    render(<AccountDeletionPage />);
    await query('k7qm-3xrp 9tdh');
    expect(h.callFn).toHaveBeenCalledWith('accountDeletionStatusLookup', { code: CODE });
    expect(box()?.classList.contains(`ad-result--${kind}`)).toBe(true);
    expect(box()?.getAttribute('role')).toBe('status');
    for (const word of words) expect(box()?.textContent).toContain(word);
  });

  it('太頻繁與連線失敗用同一種結果框', async () => {
    render(<AccountDeletionPage />);
    h.callFn.mockRejectedValueOnce({ details: { code: 'RATE_LIMITED' } });
    await query(CODE);
    expect(box()?.textContent).toBe('請稍後再試');
    h.callFn.mockRejectedValueOnce(new Error('offline'));
    await query(CODE);
    expect(box()?.textContent).toBe('暫時無法連線，請再試一次');
  });

  it.each(['abc', 'DR-1215-7KQ3'])('格式不對不呼叫後端：%s', async (value) => {
    render(<AccountDeletionPage />);
    await query(value);
    expect(h.callFn).not.toHaveBeenCalled();
    expect(box()?.textContent).toContain('查不到這組查詢碼');
  });

  it('空白按下去不呼叫、游標回欄位', async () => {
    render(<AccountDeletionPage />);
    await query('  ');
    expect(h.callFn).not.toHaveBeenCalled();
    expect(box()).toBeNull();
    expect(document.activeElement).toBe(field());
  });

  it('查詢中不重複送；Enter 也能查', async () => {
    let done: (v: unknown) => void = () => undefined;
    h.callFn.mockImplementation(() => new Promise((r) => { done = r; }));
    render(<AccountDeletionPage />);
    await query(CODE);
    expect(button('查詢結果').getAttribute('aria-busy')).toBe('true');
    await act(async () => { fireEvent.keyDown(field(), { key: 'Enter' }); });
    expect(h.callFn).toHaveBeenCalledTimes(1);
    await act(async () => { done({ status: 'not_found' }); });
    await act(async () => { fireEvent.keyDown(field(), { key: 'Enter' }); });
    expect(h.callFn).toHaveBeenCalledTimes(2);
  });

  it('本機儲存不能用時仍可手動查', async () => {
    const blocked = () => { throw new Error('denied'); };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked, key: () => null, length: 0 });
    h.callFn.mockResolvedValue({ status: 'not_found' });
    render(<AccountDeletionPage />);
    await query(CODE);
    expect(box()?.textContent).toContain('查不到這組查詢碼');
  });

  it('查的是本機那組且查無紀錄：清掉；打錯別組不清', async () => {
    localStorage.setItem(LOOKUP_STORE_KEY, JSON.stringify({ code: CODE, caseId: 'a', dueAt: Date.now() + DAY, submittedAt: Date.now() }));
    h.callFn.mockResolvedValue({ status: 'not_found' });
    render(<AccountDeletionPage />);
    await query('K7QM-3XRP-9TDK');
    expect(localStorage.getItem(LOOKUP_STORE_KEY)).not.toBeNull();
    await query(CODE);
    expect(localStorage.getItem(LOOKUP_STORE_KEY)).toBeNull();
  });
});

describe('狀態頁的查詢碼', () => {
  async function renderStatus(view: Record<string, unknown>): Promise<void> {
    h.viewer = { uid: 'U-test', authPending: false };
    h.callFn.mockResolvedValue(view);
    render(<AccountDeletionPage />);
    await waitFor(() => expect(text()).toContain('DR-1215-7KQ3'));
  }

  it('顯示分組的查詢碼與提醒，並記在本機；不出現查詢區', async () => {
    await renderStatus({ ...SUBMITTED, statusCode: CODE });
    expect(document.querySelector('.ad-code-v')?.textContent).toBe('K7QM-3XRP-9TDH');
    expect(text()).toContain('完成後用查詢碼看結果，請截圖或複製');
    expect(text()).not.toContain('已經送出申請？');
    expect(JSON.parse(localStorage.getItem(LOOKUP_STORE_KEY)!)).toMatchObject({ code: CODE, caseId: 'DR-1215-7KQ3' });
  });

  it('後端沒回 statusCode：整列不出現，其他照常', async () => {
    await renderStatus(SUBMITTED);
    expect(document.querySelector('.ad-code')).toBeNull();
    expect(text()).toContain('撤回申請');
    expect(localStorage.getItem(LOOKUP_STORE_KEY)).toBeNull();
  });

  it('送出成功後記在本機', async () => {
    h.viewer = { uid: 'U-test', authPending: false };
    h.callFn.mockResolvedValueOnce({ ...SUBMITTED, status: 'none', caseId: null });
    h.callFn.mockResolvedValueOnce({ created: true, case: { ...SUBMITTED, statusCode: CODE } });
    render(<AccountDeletionPage />);
    await waitFor(() => expect(text()).toContain('送出刪除申請'));
    await act(async () => { fireEvent.click(document.querySelector('input[type="checkbox"]')!); });
    await act(async () => { fireEvent.click(button('送出刪除申請')); });
    await waitFor(() => expect(document.querySelector('.ad-code')).not.toBeNull());
    expect(JSON.parse(localStorage.getItem(LOOKUP_STORE_KEY)!).code).toBe(CODE);
  });

  it('撤回後清掉本機紀錄、查詢碼列消失', async () => {
    await renderStatus({ ...SUBMITTED, statusCode: CODE });
    h.confirm.mockResolvedValue(true);
    h.callFn.mockResolvedValueOnce({ withdrawn: true, case: { ...SUBMITTED, status: 'withdrawn', canWithdraw: false } });
    await act(async () => { fireEvent.click(button('撤回申請')); });
    await waitFor(() => expect(text()).toContain('刪除申請已撤回'));
    expect(localStorage.getItem(LOOKUP_STORE_KEY)).toBeNull();
    expect(document.querySelector('.ad-code')).toBeNull();
  });

  it('複製成功與失敗的提示', async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('no'));
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    await renderStatus({ ...SUBMITTED, statusCode: CODE });
    await act(async () => { fireEvent.click(button('複製')); });
    expect(writeText).toHaveBeenCalledWith('K7QM-3XRP-9TDH');
    expect(h.toast).toHaveBeenLastCalledWith({ message: '已複製', tone: 'success' });
    await act(async () => { fireEvent.click(button('複製')); });
    expect(h.toast).toHaveBeenLastCalledWith({ message: '複製失敗，請截圖', tone: 'error' });
  });

  it('沒有剪貼簿功能也有失敗提示', async () => {
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: undefined }));
    await renderStatus({ ...SUBMITTED, statusCode: CODE });
    await act(async () => { fireEvent.click(button('複製')); });
    expect(h.toast).toHaveBeenLastCalledWith({ message: '複製失敗，請截圖', tone: 'error' });
  });

  it('LINE 通知那句：預設照舊，後端回 lineNotice:false 才不顯示', async () => {
    await renderStatus(SUBMITTED);
    expect(text()).toContain('LINE 官方帳號也會通知你');
    cleanup();
    await renderStatus({ ...SUBMITTED, lineNotice: false });
    expect(text()).not.toContain('LINE 官方帳號也會通知你');
  });
});
