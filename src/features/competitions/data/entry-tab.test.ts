import { describe, expect, it } from 'vitest';
import { defaultEntryTab } from './entry-tab';

describe('defaultEntryTab（報隊管理預設分頁，站長 12-09）', () => {
  it.each([
    [{ pending: 0, approved: 0, rejected: 0 }, 'pending'],
    [{ pending: 1, approved: 0, rejected: 0 }, 'pending'],
    [{ pending: 2, approved: 3, rejected: 0 }, 'pending'],
    [{ pending: 1, approved: 0, rejected: 4 }, 'pending'],
    [{ pending: 1, approved: 2, rejected: 3 }, 'pending'],
    [{ pending: 0, approved: 1, rejected: 0 }, 'approved'],
    [{ pending: 0, approved: 2, rejected: 5 }, 'approved'],
    [{ pending: 0, approved: 0, rejected: 1 }, 'rejected'],
  ] as const)('%o → %s', (counts, tab) => {
    expect(defaultEntryTab(counts)).toBe(tab);
  });
});
