// 說明版本與畫面文字依同一時刻切換（台灣時間 2027-01-15 00:00），送出的版本＝畫面顯示的版本。
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureFeatureLocale, setLocale } from '@/i18n/i18n';

const h = vi.hoisted(() => ({ callFn: vi.fn() }));
vi.mock('@/data/callables', () => ({ callFn: h.callFn }));
vi.mock('@/data/reviewer-mode', () => ({
  isReviewerMode: () => false,
  isReviewerExpectedDenial: () => false,
  showReviewerDemo: vi.fn(),
}));
vi.mock('@/data/auth', () => ({ signIn: vi.fn() }));
vi.mock('@/features/profile/data/viewer', () => ({ useViewer: () => ({ uid: 'U-test', authPending: false }) }));
vi.mock('@/ui/AppConfirm', () => ({ appConfirm: vi.fn() }));
vi.mock('@/ui/Toast', () => ({ toast: { show: vi.fn() } }));

import { DeletionStatusView } from './components/DeletionScreens';
import { COMMENT_CLEAR_FROM_MS, noticeVersionAt } from './notice';
import AccountDeletionPage from './pages/AccountDeletionPage';

const BEFORE = COMMENT_CLEAR_FROM_MS - 1;
const NONE = { caseId: null, status: 'none', canWithdraw: false, submittedAt: null, withdrawableUntil: null, dueAt: null, holdReason: null };
const SUBMITTED = {
  caseId: 'ABCD2345',
  status: 'submitted' as const,
  canWithdraw: true,
  submittedAt: COMMENT_CLEAR_FROM_MS - 86_400_000,
  withdrawableUntil: COMMENT_CLEAR_FROM_MS + 6 * 86_400_000,
  dueAt: COMMENT_CLEAR_FROM_MS + 29 * 86_400_000,
  holdReason: null,
};

const SOON = '1/15 起開始處理的申請，\n留言與回覆的內容會清空。';
const DEL_LINE = '留言與回覆的內容，會清空';
const KEEP_LINE = '留言與回覆，作者改為「已刪除的使用者」';
const REPLIES_LINE = '別人回覆你的內容，照常顯示';
const AFTER_NOTE = '開始處理後，留言與回覆的內容會清空。';

const texts = (sel: string): string[] => [...document.body.querySelectorAll(sel)].map((n) => n.textContent ?? '');

function expectApplyBefore(): void {
  expect(texts('.ad-note')).toEqual([SOON]);
  expect(texts('li')).toContain(KEEP_LINE);
  expect(texts('li')).not.toContain(DEL_LINE);
  expect(texts('li')).not.toContain(REPLIES_LINE);
}
function expectApplyAfter(): void {
  expect(texts('.ad-note')).toEqual([]);
  expect(texts('.ad-block--del li')).toContain(DEL_LINE);
  expect(texts('li')).not.toContain(KEEP_LINE);
  expect(texts('li')).toContain(REPLIES_LINE);
}

async function submit(): Promise<void> {
  await act(async () => {
    fireEvent.click(document.body.querySelector('input[type="checkbox"]') as HTMLInputElement);
  });
}
async function press(): Promise<void> {
  const btn = [...document.body.querySelectorAll('button')].find((b) => b.textContent?.includes('送出刪除申請'))!;
  await act(async () => {
    fireEvent.click(btn);
  });
}
const sentVersion = (): unknown => h.callFn.mock.calls.find((c) => c[1].action === 'submit')?.[1].noticeVersion;

async function openApply(now: () => number): Promise<void> {
  h.callFn.mockResolvedValueOnce(NONE).mockResolvedValueOnce({ created: true, case: SUBMITTED });
  render(<AccountDeletionPage now={now} />);
  await waitFor(() => expect(document.body.querySelector('input[type="checkbox"]')).toBeTruthy());
}

beforeEach(async () => {
  h.callFn.mockReset();
  localStorage.clear();
  await setLocale('zh-TW');
  await ensureFeatureLocale('account-deletion');
});
afterEach(() => cleanup());

describe('切換時刻', () => {
  it('台灣時間 2027-01-15 00:00', () => {
    expect(COMMENT_CLEAR_FROM_MS).toBe(Date.parse('2027-01-15T00:00:00+08:00'));
  });

  it.each([
    [COMMENT_CLEAR_FROM_MS - 1, 'v1-20261215'],
    [COMMENT_CLEAR_FROM_MS, 'v2-20270115'],
    [COMMENT_CLEAR_FROM_MS + 1, 'v2-20270115'],
  ])('%i → %s', (ms, version) => {
    expect(noticeVersionAt(ms)).toBe(version);
  });
});

describe('申請頁文字與送出版本', () => {
  it('前一毫秒：舊文字，送 v1', async () => {
    await openApply(() => BEFORE);
    expectApplyBefore();
    await submit();
    await press();
    expect(sentVersion()).toBe('v1-20261215');
  });

  it.each([COMMENT_CLEAR_FROM_MS, COMMENT_CLEAR_FROM_MS + 1])('%i：新文字，送 v2', async (ms) => {
    await openApply(() => ms);
    expectApplyAfter();
    await submit();
    await press();
    expect(sentVersion()).toBe('v2-20270115');
  });

  it('頁面開著跨過時刻、畫面還是舊文字時送出：送 v1', async () => {
    let now = BEFORE;
    await openApply(() => now);
    await submit();
    now = COMMENT_CLEAR_FROM_MS;
    expectApplyBefore();
    await press();
    expect(sentVersion()).toBe('v1-20261215');
  });

  it('跨過時刻後畫面重畫成新文字：送 v2', async () => {
    let now = BEFORE;
    await openApply(() => now);
    now = COMMENT_CLEAR_FROM_MS;
    await submit(); // 勾選造成重畫
    expectApplyAfter();
    await press();
    expect(sentVersion()).toBe('v2-20270115');
  });
});

describe('已送出的狀態頁', () => {
  const show = (nowMs: number): void => {
    render(<DeletionStatusView view={SUBMITTED} nowMs={nowMs} onWithdraw={() => {}} onReapply={() => {}} onBack={() => {}} />);
  };
  it('之前與之後的說明', () => {
    show(BEFORE);
    expect(texts('.ad-note')[0]).toBe(SOON);
    cleanup();
    show(COMMENT_CLEAR_FROM_MS);
    expect(texts('.ad-note')[0]).toBe(AFTER_NOTE);
  });
});

describe('七語系', () => {
  const all = import.meta.glob<Record<string, any>>('./locales/*.json', { eager: true, import: 'default' });
  it('每個語系都有新舊兩組句子，且兩句不同', () => {
    expect(Object.keys(all)).toHaveLength(7);
    for (const d of Object.values(all)) {
      for (const s of [d.del.comments, d.others.replies, d.commentsNote, d.note.submitted]) expect(s).toBeTruthy();
      expect(d.note.submitted).not.toBe(d.commentsNote);
      expect(d.commentsNote).toContain('1');
      expect(d.commentsNote).toContain('15');
    }
  });
});
