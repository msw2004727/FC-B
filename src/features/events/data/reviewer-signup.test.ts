import { afterEach, describe, expect, it } from 'vitest';
import { noteReviewerAuthUid, rememberReviewerUid } from '@/data/reviewer-mode';
import { isReviewerDemoSignup } from './reviewer-signup';

afterEach(() => {
  localStorage.clear();
  noteReviewerAuthUid(null);
});

describe('審查帳號報名切換點（3b，顧問 §3.1742）', () => {
  it('審查帳號 → 示範回應；一般使用者與訪客 → 照常報名', () => {
    noteReviewerAuthUid('U-user');
    expect(isReviewerDemoSignup()).toBe(false);
    rememberReviewerUid('U-r');
    noteReviewerAuthUid('U-r');
    expect(isReviewerDemoSignup()).toBe(true);
    noteReviewerAuthUid(null);
    expect(isReviewerDemoSignup()).toBe(false);
  });
});
