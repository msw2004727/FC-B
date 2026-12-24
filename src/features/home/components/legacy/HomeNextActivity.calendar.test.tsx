import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { createMinimalViewer } from '@/features/profile/data/viewer';

// iPhone App 行事曆備註需要知道這場是不是候補。
const resolveNextActivity = vi.hoisted(() => vi.fn());

vi.mock('../../data/next-activity', async () => {
  const actual = await vi.importActual<typeof import('../../data/next-activity')>('../../data/next-activity');
  return { ...actual, resolveNextActivity, loadNextActivityLoad: vi.fn().mockResolvedValue({}) };
});

import { HomeNextActivity } from './HomeNextActivity';

afterEach(() => { cleanup(); localStorage.clear(); });

describe('加入行事曆帶候補狀態', () => {
  it.each([['waitlisted', true], ['confirmed', false]])('%s → %s', async (status, waitlisted) => {
    const event = { id: 'e1', title: '夜跑', date: '2099/06/01 19:00~21:00' };
    resolveNextActivity.mockResolvedValue({ event, registration: { status }, managedRole: '' });
    const onAdd = vi.fn();
    render(
      <HomeNextActivity
        viewer={createMinimalViewer('u1')}
        onViewAll={() => undefined}
        onFindActivity={() => undefined}
        onCreateEvent={() => undefined}
        onOpenDetail={() => undefined}
        onAddToCalendar={onAdd}
      />,
    );
    fireEvent.click(await screen.findByText('加入行事曆'));
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ id: 'e1' }), waitlisted);
  });
});
