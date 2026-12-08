// 入隊審核紅點數字與申請時間格式（club-unify §10.8 五、§10.14）。
import { describe, expect, it } from 'vitest';
import { formatRequestedAt, formatReviewBadge } from './join-review-model';

describe('formatReviewBadge', () => {
  it('0 與無效值不顯示，1～99 照數字，超過 99 顯示 99+', () => {
    expect(formatReviewBadge(0)).toBe('');
    expect(formatReviewBadge(-1)).toBe('');
    expect(formatReviewBadge(Number.NaN)).toBe('');
    expect(formatReviewBadge(7)).toBe('7');
    expect(formatReviewBadge(99)).toBe('99');
    expect(formatReviewBadge(100)).toBe('99+');
  });
});

describe('formatRequestedAt（台北牆鐘）', () => {
  const now = Date.UTC(2026, 11, 8, 4, 0);
  it('同一年：MM/DD HH:mm；跨年：YYYY/MM/DD；無效時間回空字串', () => {
    expect(formatRequestedAt(Date.UTC(2026, 11, 7, 16, 5), now)).toBe('12/08 00:05');
    expect(formatRequestedAt(Date.UTC(2025, 4, 1, 2, 0), now)).toBe('2025/05/01');
    expect(formatRequestedAt(0, now)).toBe('');
  });
});
