import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { offerMember, takeMember } from './member-handoff';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const offer = () => offerMember({ ownerUid: 'me', to: 'restrict', uid: 'u1' });

describe('帶一位會員到另一頁', () => {
  it('取得一次，第二次沒有', () => {
    offer();
    expect(takeMember('me', 'restrict')).toBe('u1');
    expect(takeMember('me', 'restrict')).toBeNull();
  });
  it('帳號不同：回 null 並清掉', () => {
    offer();
    expect(takeMember('other', 'restrict')).toBeNull();
    expect(takeMember('me', 'restrict')).toBeNull();
  });
  it('目的不同：回 null 並清掉', () => {
    offer();
    expect(takeMember('me', 'message')).toBeNull();
    expect(takeMember('me', 'restrict')).toBeNull();
  });
  it('30 秒內可取，超過就沒有', () => {
    offer();
    vi.advanceTimersByTime(30_000);
    expect(takeMember('me', 'restrict')).toBe('u1');
    offer();
    vi.advanceTimersByTime(30_001);
    expect(takeMember('me', 'restrict')).toBeNull();
  });
});
