import { afterEach, describe, expect, it, vi } from 'vitest';

const vis = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock('@/features/events/data/visibility', () => ({
  getVisibleEvents: (events: Array<{ privateEvent?: boolean }>, ...rest: unknown[]) => {
    vis.calls.push([events, ...rest]);
    return events.filter((e) => !e.privateEvent);
  },
}));

import {
  createdAtMs,
  FOLLOW_OPEN_WINDOW_MS,
  openNotifyOff,
  pickFollowOpen,
  readSeen,
  watchedCreators,
  writeSeen,
} from './follow-open';
import type { GraphView } from './friends-cache';

const ME = 'U' + 'a'.repeat(32);
const A = 'U' + 'b'.repeat(32);
const B = 'U' + 'c'.repeat(32);
const C = 'U' + 'd'.repeat(32);
const NOW = Date.UTC(2026, 11, 8, 4, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

function graph(entries: Record<string, { f?: boolean; m?: boolean; r?: boolean }>, openNotify?: boolean): GraphView {
  return {
    owner: ME,
    entries: Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, { n: k.slice(0, 4), ...v }])),
    prefs: openNotify === undefined ? {} : { openNotify },
  } as unknown as GraphView;
}

function ev(id: string, creatorUid: string, createdAt: unknown, extra: Record<string, unknown> = {}) {
  return { id, creatorUid, createdAt, status: 'open', title: id, ...extra };
}

const viewer = { uid: ME } as never;

afterEach(() => {
  vis.calls.length = 0;
  localStorage.clear();
});

describe('createdAtMs', () => {
  it('支援 Timestamp、{seconds}、{_seconds}、毫秒、ISO，壞值回 0', () => {
    expect(createdAtMs({ toMillis: () => 123 })).toBe(123);
    expect(createdAtMs({ seconds: 5 })).toBe(5000);
    expect(createdAtMs({ _seconds: 6 })).toBe(6000);
    expect(createdAtMs(789)).toBe(789);
    expect(createdAtMs('2026-12-08T00:00:00Z')).toBe(Date.UTC(2026, 11, 8));
    expect(createdAtMs('壞')).toBe(0);
    expect(createdAtMs(null)).toBe(0);
    expect(createdAtMs(Number.NaN)).toBe(0);
    expect(createdAtMs({ toMillis: () => { throw new Error('x'); } })).toBe(0);
  });
});

describe('watchedCreators／openNotifyOff', () => {
  it('只收 f 且未 m；全關時是空集合', () => {
    const g = graph({ [A]: { f: true }, [B]: { f: true, m: true }, [C]: { r: true } });
    expect([...watchedCreators(g)]).toEqual([A]);
    expect(openNotifyOff(g)).toBe(false);
    const off = graph({ [A]: { f: true } }, false);
    expect(openNotifyOff(off)).toBe(true);
    expect(watchedCreators(off).size).toBe(0);
    expect(watchedCreators(null).size).toBe(0);
  });
});

describe('pickFollowOpen', () => {
  it('只列關注者 14 天內建立、狀態可報名、看得到的活動，新到舊；紅點看 seen', () => {
    const g = graph({ [A]: { f: true }, [B]: { f: true, m: true } });
    const events = [
      ev('old', A, NOW - FOLLOW_OPEN_WINDOW_MS - 1),
      ev('a1', A, NOW - 3 * DAY),
      ev('a2', A, NOW - 1 * DAY),
      ev('muted', B, NOW - DAY),
      ev('stranger', C, NOW - DAY),
      ev('mine', ME, NOW - DAY),
      ev('ended', A, NOW - DAY, { status: 'ended' }),
      ev('cancelled', A, NOW - DAY, { status: 'cancelled' }),
      ev('full', A, NOW - 2 * DAY, { status: 'full' }),
      ev('private', A, NOW - DAY, { privateEvent: true }),
      ev('nocreated', A, undefined),
      ev('future', A, NOW + 2 * 60_000),
      { creatorUid: A, createdAt: NOW - DAY, status: 'open' },
    ];
    const out = pickFollowOpen(events as never, g, viewer, NOW - 2 * DAY - 1, NOW);
    expect(out.map((i) => i.eventId)).toEqual(['a2', 'full', 'a1']);
    expect(out.map((i) => i.isNew)).toEqual([true, true, false]);
    // 可見性走與活動列表同一道檢查，報名紀錄傳空陣列（保守）
    expect(vis.calls).toHaveLength(1);
    expect(vis.calls[0]?.[1]).toBe(viewer);
    expect(vis.calls[0]?.[2]).toEqual([]);
  });

  it('委託代建（delegate）不算，只看 creatorUid', () => {
    const g = graph({ [A]: { f: true } });
    const events = [ev('x', C, NOW - DAY, { delegateUids: [A], delegates: [{ uid: A }] })];
    expect(pickFollowOpen(events as never, g, viewer, 0, NOW)).toEqual([]);
  });

  it('全部開團通知關閉、或沒有關注任何人時不讀可見性', () => {
    const events = [ev('a', A, NOW - DAY)];
    expect(pickFollowOpen(events as never, graph({ [A]: { f: true } }, false), viewer, 0, NOW)).toEqual([]);
    expect(pickFollowOpen(events as never, graph({ [A]: { r: true } }), viewer, 0, NOW)).toEqual([]);
    expect(pickFollowOpen(events as never, null, viewer, 0, NOW)).toEqual([]);
    expect(vis.calls).toHaveLength(0);
  });
});

describe('readSeen／writeSeen', () => {
  it('依 owner 分開存，壞值回 0', () => {
    expect(readSeen(ME)).toBe(0);
    writeSeen(ME, 1234);
    expect(readSeen(ME)).toBe(1234);
    expect(readSeen(A)).toBe(0);
    expect(localStorage.getItem('fcb:follow-open-seen:v1:' + ME)).toBe('1234');
    localStorage.setItem('fcb:follow-open-seen:v1:' + A, 'abc');
    expect(readSeen(A)).toBe(0);
  });
});
