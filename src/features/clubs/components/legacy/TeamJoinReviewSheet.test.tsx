// 加入申請審核清單（club-unify plan §10.5、§10.8 二／三，站長 12-07 預覽：Q2 拒絕確認鈕紅底）。
// 修正前應失敗的理由：修正前沒有成員頁審核清單；審核只在收件匣，拒絕確認用一般 appConfirm（確認鈕不是紅色、文案寫死）。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toast } from '@/ui/Toast';
import { makeSubgroupT } from '../../subgroups-i18n';
import { TeamJoinReviewSheet, type JoinReviewItem, type TeamJoinReviewSheetProps } from './TeamJoinReviewSheet';

function flatten(obj: Record<string, unknown>, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') flatten(v as Record<string, unknown>, key, out);
    else out[key] = String(v);
  }
  return out;
}
const t = makeSubgroupT(flatten(JSON.parse(readFileSync(resolve(__dirname, '../../locales-lazy/zh-TW.json'), 'utf8')) as Record<string, unknown>));

const ITEMS: JoinReviewItem[] = [
  { applicantUid: 'Ua', name: '申請人甲', requestedAtMs: Date.UTC(2026, 11, 1, 2) },
  { applicantUid: 'Ub', name: '申請人乙', requestedAtMs: Date.UTC(2026, 11, 2, 2) },
];

function renderSheet(overrides: Partial<TeamJoinReviewSheetProps> = {}) {
  const props: TeamJoinReviewSheetProps = {
    t,
    status: 'ready',
    items: ITEMS,
    remaining: 0,
    onReview: vi.fn().mockResolvedValue({ kind: 'done' }),
    onOpenProfile: vi.fn(),
    onLoadMore: vi.fn(),
    onRetry: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
  render(<TeamJoinReviewSheet {...props} />);
  return props;
}

function row(uid: string): HTMLElement | null {
  return document.body.querySelector<HTMLElement>(`.tjr-row[data-applicant-uid="${uid}"]`);
}
function buttonIn(el: HTMLElement | null, text: string): HTMLElement {
  const found = Array.from(el?.querySelectorAll<HTMLElement>('button') ?? []).find((b) => b.textContent?.trim() === text);
  if (!found) throw new Error(`button ${text} missing`);
  return found;
}

afterEach(() => {
  toast.clear();
  cleanup();
});

describe('TeamJoinReviewSheet', () => {
  it('拒絕前先跳紅色確認框：取消不送出，確認才呼叫 reject 並移除該列', async () => {
    const props = renderSheet();
    fireEvent.click(buttonIn(row('Ua'), '拒絕'));
    const confirm = await waitFor(() => {
      const el = document.getElementById('tjr-reject-confirm');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(confirm.textContent).toContain('確定拒絕 申請人甲 的申請？');
    expect(confirm.querySelector('.app-confirm-ok')?.textContent).toBe('拒絕');
    fireEvent.click(confirm.querySelector<HTMLElement>('.app-confirm-cancel')!);
    await waitFor(() => expect(document.getElementById('tjr-reject-confirm')).toBeNull());
    expect(props.onReview).not.toHaveBeenCalled();

    fireEvent.click(buttonIn(row('Ua'), '拒絕'));
    await act(async () => {
      fireEvent.click(document.querySelector<HTMLElement>('#tjr-reject-confirm .app-confirm-ok')!);
    });
    await waitFor(() => expect(row('Ua')).toBeNull());
    expect(props.onReview).toHaveBeenCalledWith('Ua', 'reject');
    expect(row('Ub')).toBeTruthy();
  });

  it('紅底確認鈕的樣式規則存在（站長 Q2）', () => {
    const css = readFileSync(resolve(__dirname, '../../team-join-review-sheet.css'), 'utf8');
    expect(css).toMatch(/#tjr-reject-confirm \.app-confirm-ok \{ background: var\(--danger\); color: #fff; \}/);
  });

  it('同意：不需確認，成功後移除該列', async () => {
    const props = renderSheet();
    await act(async () => {
      fireEvent.click(buttonIn(row('Ub'), '同意'));
    });
    await waitFor(() => expect(row('Ub')).toBeNull());
    expect(props.onReview).toHaveBeenCalledWith('Ub', 'approve');
  });

  it('已被別人處理：該列改顯示「已由某某同意／拒絕」，不再有按鈕', async () => {
    renderSheet({ onReview: vi.fn().mockResolvedValue({ kind: 'alreadyReviewed', decision: 'reject', reviewerName: '黃經理' }) });
    await act(async () => {
      fireEvent.click(buttonIn(row('Ub'), '同意'));
    });
    await screen.findByText('已由黃經理拒絕');
    expect(row('Ub')?.querySelectorAll('button.ui-button')).toHaveLength(0);
  });

  it('已是成員：顯示「已是成員」＋「移出清單」，移出只在本機、不再呼叫伺服器', async () => {
    const props = renderSheet({ onReview: vi.fn().mockResolvedValue({ kind: 'alreadyMember' }) });
    await act(async () => {
      fireEvent.click(buttonIn(row('Ua'), '同意'));
    });
    await screen.findByText('已是成員');
    fireEvent.click(buttonIn(row('Ua'), '移出清單'));
    await waitFor(() => expect(row('Ua')).toBeNull());
    expect(props.onReview).toHaveBeenCalledTimes(1);
  });

  it('載入時已比對出是成員：移出清單仍呼叫伺服器結案', async () => {
    const props = renderSheet({ items: [{ ...ITEMS[0]!, initialState: { kind: 'member', settled: false } }] });
    await act(async () => {
      fireEvent.click(buttonIn(row('Ua'), '移出清單'));
    });
    await waitFor(() => expect(row('Ua')).toBeNull());
    expect(props.onReview).toHaveBeenCalledWith('Ua', 'approve');
  });

  it('申請人帳號已不存在：只留「拒絕」，不出「同意」與「看資料」', () => {
    renderSheet({ items: [{ ...ITEMS[0]!, missing: true }] });
    expect(row('Ua')?.textContent).toContain('帳號已不存在');
    expect(() => buttonIn(row('Ua'), '同意')).toThrow();
    expect(() => buttonIn(row('Ua'), '看資料')).toThrow();
    expect(buttonIn(row('Ua'), '拒絕')).toBeTruthy();
  });

  it('退修 r2：只是 users 文件讀不到（noProfile）：同意與拒絕照常，只收掉「看資料」', () => {
    renderSheet({ items: [{ ...ITEMS[0]!, noProfile: true }] });
    expect(row('Ua')?.textContent).not.toContain('帳號已不存在');
    expect(buttonIn(row('Ua'), '同意')).toBeTruthy();
    expect(buttonIn(row('Ua'), '拒絕')).toBeTruthy();
    expect(() => buttonIn(row('Ua'), '看資料')).toThrow();
  });

  it('退修 r2：伺服器回 APPLICANT_NOT_FOUND：該列改成「帳號已不存在」只留拒絕，並顯示伺服器文案', async () => {
    const showSpy = vi.spyOn(toast, 'show');
    renderSheet({ onReview: vi.fn().mockRejectedValue(Object.assign(new Error('x'), { userMessage: '找不到這位申請人', reason: 'APPLICANT_NOT_FOUND' })) });
    await act(async () => {
      fireEvent.click(buttonIn(row('Ub'), '同意'));
    });
    await waitFor(() => expect(row('Ub')?.textContent).toContain('帳號已不存在'));
    expect(() => buttonIn(row('Ub'), '同意')).toThrow();
    expect(buttonIn(row('Ub'), '拒絕')).toBeTruthy();
    expect(showSpy).toHaveBeenCalledWith({ message: '找不到這位申請人', tone: 'error' });
  });

  it('失敗：該列還原、顯示伺服器文案', async () => {
    const showSpy = vi.spyOn(toast, 'show');
    renderSheet({ onReview: vi.fn().mockRejectedValue(Object.assign(new Error('x'), { userMessage: '您沒有審核這筆申請的權限' })) });
    await act(async () => {
      fireEvent.click(buttonIn(row('Ub'), '同意'));
    });
    await waitFor(() => expect(showSpy).toHaveBeenCalledWith({ message: '您沒有審核這筆申請的權限', tone: 'error' }));
    expect(buttonIn(row('Ub'), '同意')).toBeTruthy();
  });

  it('載入中顯示轉圈；讀取失敗可重試；空清單；超過一頁顯示還有幾筆', () => {
    const props = renderSheet({ status: 'loading', items: [] });
    expect(document.body.querySelector('.ui-page-spinner')).toBeTruthy();
    cleanup();
    const failed = renderSheet({ status: 'error', items: [] });
    fireEvent.click(screen.getByText('讀取申請失敗，請稍後再試。').parentElement!.querySelector('button')!);
    expect(failed.onRetry).toHaveBeenCalledTimes(1);
    cleanup();
    renderSheet({ items: [] });
    expect(screen.getByText('目前沒有待審申請')).toBeTruthy();
    cleanup();
    const more = renderSheet({ remaining: 7 });
    expect(screen.getByText('還有 7 筆')).toBeTruthy();
    fireEvent.click(screen.getByText('載入更多'));
    expect(more.onLoadMore).toHaveBeenCalledTimes(1);
    expect(props.onReview).not.toHaveBeenCalled();
  });
});
