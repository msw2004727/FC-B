import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildMemberIntegratedMeta, shouldShowCourseSummary } from './legacy-team-member-model';
import type { TeamDoc, TeamRosterRow } from '../../data/types';

// 站長 12-07：課程開關關著時成員卡（列表卡與放大卡共用 buildMemberIntegratedMeta）不顯示課程三項；打開時照舊。
const courseFlag = vi.hoisted(() => ({ on: false }));
vi.mock('@/features/education/flags', () => ({
  SHOW_COURSES: false,
  get COURSES_ENABLED() {
    return courseFlag.on;
  },
}));

afterEach(() => {
  courseFlag.on = false;
});

const TEAM: TeamDoc = {
  id: 'club',
  name: '示範學苑',
  type: 'education',
  teachingEnabled: true,
  memberCourseData: { s1: { notes: '週六班', updatedAt: '2026-10-01T00:00:00.000Z' } },
};

const ROW: TeamRosterRow = {
  uid: 's1',
  name: '測試學員甲',
  isMember: true,
  roles: [],
  user: { uid: 's1', teamIds: ['club'], paymentStatus: 'paid', courseParticipationCount: 8 },
  labelKey: 'clubs.roster.member',
  isMissingName: false,
};

function texts(): { primary: string[]; notes: string[] } {
  const meta = buildMemberIntegratedMeta(TEAM, ROW, { showPrivateNotes: true });
  return {
    primary: meta.primaryItems.map((item) => item.text),
    notes: meta.noteItems.map((item) => `${item.label} ${item.text}`),
  };
}

describe('成員卡課程三項跟著課程開關', () => {
  it('開關關著：課程堂數、已繳、課程備註都不出現（教學類、有舊資料也一樣）', () => {
    courseFlag.on = false;
    const { primary, notes } = texts();
    expect(primary).not.toContain('課程 8 次');
    expect(primary).not.toContain('已繳');
    expect(notes).not.toContain('課程 週六班');
    expect(shouldShowCourseSummary({ group: 'A', payment: '已繳', count: 3, notes: 'x' }, true)).toBe(false);
  });

  it('開關打開：三項照舊出現', () => {
    courseFlag.on = true;
    const { primary, notes } = texts();
    expect(primary).toContain('課程 8 次');
    expect(primary).toContain('已繳');
    expect(notes).toContain('課程 週六班');
  });

  it('開關關著也不影響其他項目（活動備註）', () => {
    courseFlag.on = false;
    const team: TeamDoc = { ...TEAM, memberActivityData: { s1: { notes: '固定週三' } } };
    const meta = buildMemberIntegratedMeta(team, ROW, { showPrivateNotes: true });
    expect(meta.noteItems.map((item) => `${item.label} ${item.text}`)).toEqual(['活動 固定週三']);
  });
});
