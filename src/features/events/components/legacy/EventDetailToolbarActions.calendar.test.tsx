import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'preact';
import { EventDetailToolbarActions } from './EventDetailLoadingShell';

const calendar = vi.hoisted(() => ({ add: vi.fn(async (_event: unknown, _options: unknown) => undefined) }));
vi.mock('../../data/event-calendar', () => ({ addEventToCalendar: calendar.add }));

type Props = ComponentProps<typeof EventDetailToolbarActions>;

const APP_UA = 'Mozilla/5.0 (iPhone) ToosterXiOS/1.0';
const event = { id: 'ce_1', date: '2099/06/06 19:00~21:00', status: 'open' };

function show(props: Partial<Props> = {}) {
  return render(
    <EventDetailToolbarActions event={event} loggedIn canScan={() => false} onScan={() => undefined} {...props} />,
  );
}

const button = (): HTMLElement | null => screen.queryByText('加入行事曆');

beforeEach(() => { calendar.add.mockClear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('已取消、已結束', () => {
  it.each([
    ['已取消', { ...event, status: 'cancelled' }],
    ['已結束', { ...event, status: 'ended' }],
    ['時間已過', { ...event, date: '2020/01/01 19:00~21:00' }],
  ])('App 內%s不顯示，網站照舊顯示', (_name, closed) => {
    show({ event: closed });
    expect(button()).toBeTruthy();
    cleanup();
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(APP_UA);
    show({ event: closed });
    expect(button()).toBeNull();
  });

  it('App 內進行前的活動照常顯示，並可辨識為行事曆鈕（加大可按範圍用）', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(APP_UA);
    show();
    expect(button()?.getAttribute('data-detail-action')).toBe('calendar');
  });
});

describe('候補狀態', () => {
  const mine = (extra: Record<string, unknown>) => [{ eventId: 'ce_1', userId: 'u1', status: 'waitlisted', ...extra }];

  it.each([
    ['本人候補', mine({}), true],
    ['本人正取', mine({ status: 'confirmed' }), false],
    ['只有夥伴候補', mine({ participantType: 'companion', companionId: 'c1' }), false],
  ])('%s', async (_name, registrations, waitlisted) => {
    show({ viewerUid: 'u1', viewerRegistrations: registrations as unknown as Props['viewerRegistrations'] });
    await act(async () => { fireEvent.click(button()!); });
    expect(calendar.add.mock.calls[0]?.[1]).toMatchObject({ waitlisted });
  });
});
