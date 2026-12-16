import { afterEach, describe, expect, it } from 'vitest';
import {
  isReviewerExpectedDenial,
  isReviewerMode,
  noteReviewerAuthUid,
  readReviewerUid,
  rememberReviewerUid,
  REVIEWER_DEMO_EVENT_ID,
  REVIEWER_DEMO_EVENT_PATH,
} from './reviewer-mode';

afterEach(() => {
  localStorage.clear();
  noteReviewerAuthUid(null);
});

describe('審查模式判斷', () => {
  it('記下的 uid ＝ 目前登入者才是審查模式', () => {
    rememberReviewerUid('U-r');
    noteReviewerAuthUid('U-r');
    expect(isReviewerMode()).toBe(true);
    noteReviewerAuthUid('U-other');
    expect(isReviewerMode()).toBe(false);
    noteReviewerAuthUid(null);
    expect(isReviewerMode()).toBe(false);
  });

  it('沒記下 uid 就不是；清掉後也不是', () => {
    noteReviewerAuthUid('U-r');
    expect(isReviewerMode()).toBe(false);
    rememberReviewerUid('U-r');
    rememberReviewerUid(null);
    expect(readReviewerUid()).toBeNull();
    expect(isReviewerMode()).toBe(false);
  });

  it('標記放在 toosterx:auth 前綴下（登出清本機時一併清掉）', () => {
    rememberReviewerUid('U-r');
    expect(Object.keys(localStorage).some((key) => key.startsWith('toosterx:auth') && localStorage.getItem(key) === 'U-r')).toBe(true);
  });

  it('示範活動 id 與路徑固定（與 FC functions/reviewer-demo-event.js 相同）', () => {
    expect(REVIEWER_DEMO_EVENT_ID).toBe('rv-demo-event-0001');
    expect(REVIEWER_DEMO_EVENT_PATH).toBe('/events/rv-demo-event-0001');
  });
});

describe('isReviewerExpectedDenial', () => {
  it('REVIEWER_DENIED 不論是否審查模式都算預期（message／details／reason）', () => {
    expect(isReviewerExpectedDenial({ code: 'functions/permission-denied', message: 'REVIEWER_DENIED' })).toBe(true);
    expect(isReviewerExpectedDenial({ code: 'permission-denied', details: 'REVIEWER_DENIED' })).toBe(true);
    expect(isReviewerExpectedDenial({ code: 'permission-denied', reason: 'REVIEWER_DENIED' })).toBe(true);
  });

  it('一般使用者的權限不足照常上報', () => {
    expect(isReviewerExpectedDenial({ code: 'permission-denied', message: 'Missing or insufficient permissions.' })).toBe(false);
    expect(isReviewerExpectedDenial(new Error('boom'))).toBe(false);
    expect(isReviewerExpectedDenial(null)).toBe(false);
  });

  it('審查模式中的權限不足（Rules 不給讀）算預期；其他錯誤仍上報', () => {
    rememberReviewerUid('U-r');
    noteReviewerAuthUid('U-r');
    expect(isReviewerExpectedDenial({ code: 'permission-denied', message: 'Missing or insufficient permissions.' })).toBe(true);
    expect(isReviewerExpectedDenial({ code: 'firestore/permission-denied' })).toBe(true);
    expect(isReviewerExpectedDenial({ code: 'unavailable' })).toBe(false);
  });
});
