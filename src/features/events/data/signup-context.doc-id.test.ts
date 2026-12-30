// 詳情頁已知文件 ID 時，報名前只讀本人本場；沒有才讀全歷史。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ViewerContext } from './types';

const mocks = vi.hoisted(() => ({
  detail: vi.fn(),
  fresh: vi.fn(),
  event: vi.fn(),
}));

vi.mock('./event-detail', () => ({ loadEventDetail: mocks.detail }));
vi.mock('./viewer-registrations', () => ({
  loadViewerRegistrationsFresh: mocks.fresh,
  loadViewerRegistrations: mocks.event,
}));

import { createDetailSignupContexts } from './signup-context';
import { precheckSignup } from './signup';

const now = new Date(2030, 0, 1, 12);
const viewer: ViewerContext = {
  uid: 'u1', teamIds: new Set(), hasPermission: () => false, roleLevel: 0,
};

function setup(eventDocId?: string) {
  return createDetailSignupContexts({
    getViewer: () => viewer,
    generation: 1,
    getProfile: () => null,
    getEventDocId: id => (id === 'public-id' ? eventDocId : undefined),
    now: () => now,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.detail.mockResolvedValue({
    eventDocId: 'document-id',
    event: { id: 'public-id', date: '2030/02/01 12:00~14:00' },
  });
  mocks.fresh.mockResolvedValue([]);
  mocks.event.mockResolvedValue([]);
});

describe('報名前的本人報名查詢', () => {
  it('公開 ID 與文件 ID 不同：用文件 ID 查本場一次，不讀全歷史', async () => {
    await setup('document-id').signup.load('public-id', [{ type: 'self' }]);
    expect(mocks.event.mock.calls).toEqual([['u1', 'document-id']]);
    expect(mocks.fresh).not.toHaveBeenCalled();
  });

  it.each(['confirmed', 'waitlisted'])('本場已有 %s 報名仍擋重複報名', async (status) => {
    mocks.event.mockResolvedValue([{ eventId: 'public-id', userId: 'u1', status }]);
    const latest = await setup('document-id').signup.load('public-id', [{ type: 'self' }]);
    expect(precheckSignup(latest.event, latest.viewer, latest.registrations, now))
      .toMatchObject({ ok: false, reason: 'already_registered' });
    expect(mocks.fresh).not.toHaveBeenCalled();
  });

  it('沒有文件 ID：走原本的全歷史即時查詢一次', async () => {
    await setup(undefined).signup.load('public-id', [{ type: 'self' }]);
    expect(mocks.fresh.mock.calls).toEqual([['u1']]);
    expect(mocks.event).not.toHaveBeenCalled();
  });

  it('活動與本場報名仍並行讀取', async () => {
    mocks.detail.mockReturnValue(new Promise(() => {}));
    void setup('document-id').signup.load('public-id', [{ type: 'self' }]);
    await vi.waitFor(() => expect(mocks.event).toHaveBeenCalledTimes(1));
    expect(mocks.detail).toHaveBeenCalledTimes(1);
  });
});
