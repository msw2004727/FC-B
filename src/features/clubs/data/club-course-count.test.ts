import { beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetCourseCountForTest, COURSE_COUNT_TTL_MS, loadPublicCourseCount } from './club-course-count';
import type { TeamDoc } from './types';

const listPlans = vi.hoisted(() => vi.fn());
vi.mock('@/features/education/data/course-repo', () => ({
  courseRepo: { listPlans }, toCourseTeam: (t: TeamDoc) => ({ fsId: t._docId, apiId: t.id }),
}));

const NOW = Date.parse('2026-12-22T04:00:00Z');
const team = { id: 'legacy', _docId: 'doc' } as TeamDoc;
const plan = (over: object = {}) => ({ active: true, endDate: '', visibleOnTeamPage: true, pinned: false, sortOrder: 0, ...over });

beforeEach(() => { _resetCourseCountForTest(); listPlans.mockReset(); });

describe('loadPublicCourseCount', () => {
  it('只算未停用、未結束、公開顯示的課程（結束日當天仍算）', async () => {
    listPlans.mockResolvedValue([plan(), plan({ endDate: '2026-12-22' }), plan({ endDate: '2026-12-21' }), plan({ active: false }), plan({ visibleOnTeamPage: false })]);
    await expect(loadPublicCourseCount(team, NOW)).resolves.toBe(2);
    expect(listPlans).toHaveBeenCalledWith({ fsId: 'doc', apiId: 'legacy' });
  });
  it('60 秒內沿用、同時呼叫只讀一次，過期重讀', async () => {
    listPlans.mockResolvedValue([plan()]);
    await Promise.all([loadPublicCourseCount(team, NOW), loadPublicCourseCount(team, NOW)]);
    await loadPublicCourseCount(team, NOW + COURSE_COUNT_TTL_MS - 1);
    expect(listPlans).toHaveBeenCalledTimes(1);
    await loadPublicCourseCount(team, NOW + COURSE_COUNT_TTL_MS);
    expect(listPlans).toHaveBeenCalledTimes(2);
  });
  it('失敗往外拋且不快取，下次會重讀', async () => {
    listPlans.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([]);
    await expect(loadPublicCourseCount(team, NOW)).rejects.toThrow('offline');
    await expect(loadPublicCourseCount(team, NOW)).resolves.toBe(0);
  });
});
