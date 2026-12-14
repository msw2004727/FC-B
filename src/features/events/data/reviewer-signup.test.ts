import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { noteReviewerAuthUid, rememberReviewerUid, REVIEWER_DEMO_EVENT_PATH } from '@/data/reviewer-mode';
import {
  isReviewerDemoEvent,
  isReviewerDemoSignup,
  REVIEWER_DEMO_EVENT_ID,
  type ReviewerSignupAction,
} from './reviewer-signup';

const read = (p: string): string => readFileSync(new URL(p, import.meta.url), 'utf8');

const ACTIONS: ReviewerSignupAction[] = ['signup', 'earlyBird', 'completeProfile', 'companion'];

afterEach(() => {
  localStorage.clear();
  noteReviewerAuthUid(null);
});

describe('審查帳號報名切換點（3b，顧問 §3.1742）', () => {
  it('一般使用者與訪客：示範 id、其他 id、不傳，四種 action 全部 false', () => {
    for (const authUid of ['U-user', null]) {
      noteReviewerAuthUid(authUid);
      for (const action of ACTIONS) {
        expect(isReviewerDemoSignup(REVIEWER_DEMO_EVENT_ID, action)).toBe(false);
        expect(isReviewerDemoSignup('ev-other-0001', action)).toBe(false);
        expect(isReviewerDemoSignup('', action)).toBe(false);
        expect(isReviewerDemoSignup(null, action)).toBe(false);
        expect(isReviewerDemoSignup(undefined, action)).toBe(false);
      }
      expect(isReviewerDemoSignup()).toBe(false);
    }
  });

  it('審查帳號：示範活動本人 signup 走真流程（false），其他一律只跳示範回應（true）', () => {
    rememberReviewerUid('U-r');
    noteReviewerAuthUid('U-r');
    expect(isReviewerDemoSignup(REVIEWER_DEMO_EVENT_ID, 'signup')).toBe(false);
    expect(isReviewerDemoSignup(REVIEWER_DEMO_EVENT_ID)).toBe(false);
    expect(isReviewerDemoSignup(REVIEWER_DEMO_EVENT_ID, 'earlyBird')).toBe(true);
    expect(isReviewerDemoSignup(REVIEWER_DEMO_EVENT_ID, 'completeProfile')).toBe(true);
    expect(isReviewerDemoSignup(REVIEWER_DEMO_EVENT_ID, 'companion')).toBe(true);
    for (const id of ['rv-demo-event-0002', ' rv-demo-event-0001', 'RV-DEMO-EVENT-0001', '', null, undefined]) {
      expect(isReviewerDemoSignup(id, 'signup')).toBe(true);
    }
    expect(isReviewerDemoSignup()).toBe(true);
  });

  it('示範活動 id 常數釘住', () => {
    expect(REVIEWER_DEMO_EVENT_ID).toBe('rv-demo-event-0001');
  });

  it('EventDetailPage 呼叫點釘住', () => {
    const src = read('../pages/EventDetailPage.tsx');
    expect(src).toContain("isReviewerDemoSignup(publicId, 'companion')");
    expect(src).toContain('isReviewerDemoSignup(publicId, state.action');
    expect(src).not.toContain('isReviewerDemoSignup()');
    // 3b 乙 D3 預覽：示範活動頁隱藏幫夥伴報名；其他活動改跳「只能報名示範活動」＋前往。
    expect(src).toContain('{!isReviewerDemoEvent(publicId) && <div');
    expect(src).toContain('route(REVIEWER_DEMO_EVENT_PATH)');
    expect(src.match(/openReviewerDemoEventOnly\(url => location\.route\(url\)\)/g)).toHaveLength(2);
  });

  it('isReviewerDemoEvent：只有審查模式且嚴格等於示範 id 才為真', () => {
    for (const authUid of ['U-user', null]) {
      noteReviewerAuthUid(authUid);
      expect(isReviewerDemoEvent(REVIEWER_DEMO_EVENT_ID)).toBe(false);
    }
    rememberReviewerUid('U-r');
    noteReviewerAuthUid('U-r');
    expect(isReviewerDemoEvent(REVIEWER_DEMO_EVENT_ID)).toBe(true);
    for (const id of ['ev-other-0001', ' rv-demo-event-0001', 'RV-DEMO-EVENT-0001', '', null, undefined]) {
      expect(isReviewerDemoEvent(id)).toBe(false);
    }
  });

  it('示範活動路徑與 events 路由一致', () => {
    expect(REVIEWER_DEMO_EVENT_PATH).toBe('/events/rv-demo-event-0001');
    expect(read('../index.ts')).toContain("path: '/events/:id'");
  });
});
