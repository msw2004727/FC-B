// 籤位模型 S2：記分頁開在待定場次，之後抽籤補上隊伍時要補讀名單（S1 交件留給 S2、顧問要求補的斷言）。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryActionLog } from './action-log';
import type { LiveListener, LiveOpened } from './live-repo';
import { createScoringSession, type ScoringSession } from './session';
import { memorySidStore } from './sid';
import type { RosterPublicDoc } from '../../data/types';
import type { ScoringPort, ServerMatch } from './types';

function match(home: string | null, away: string | null): ServerMatch {
  return {
    id: 'm1',
    status: 'scheduled',
    rev: 0,
    resetRev: 0,
    score: { home: 0, away: 0 },
    lock: { locked: false },
    clockBase: { startedAt: null, pausedSec: 0, running: false, period: 'h1' },
    finishedAt: null,
    home: { teamId: home, name: home, logo: null },
    away: { teamId: away, name: away, logo: null },
    divisionId: 'dv',
  } as ServerMatch;
}

function player(enId: string): RosterPublicDoc {
  return { id: `pl_${enId}`, enId } as unknown as RosterPublicDoc;
}

let current: ServerMatch;
const port = {
  async commit() {},
  async loadServer() { return { match: current, control: null }; },
  async loadTimelineFrom() { return { events: [], pending: false }; },
  knownEvents: () => [],
  async takeover() {},
} as unknown as ScoringPort;

const sessions: ScoringSession[] = [];
afterEach(() => {
  for (const s of sessions) s.stop();
  sessions.length = 0;
});

async function openAt(initial: ServerMatch, withReader = true) {
  current = initial;
  let listener: LiveListener | null = null;
  const readRoster = vi.fn(async (teams: [string, string]) => ({ home: [player(teams[0])], away: [player(teams[1])] }));
  const session = createScoringSession({
    cid: 'c1',
    mtId: 'm1',
    uid: 'u1',
    backend: {
      port,
      async open(l) {
        listener = l;
        const opened: LiveOpened = {
          match: initial,
          control: null,
          events: [],
          home: [],
          away: [],
          staffRoles: ['scorer'],
          setVisible() {},
          stop() {},
        };
        if (withReader) opened.readRoster = readRoster;
        return opened;
      },
    },
    log: new MemoryActionLog(),
    sids: memorySidStore(),
    locks: null,
    channel: null,
    wakeRequest: null,
    tick: false,
  });
  sessions.push(session);
  await session.start();
  return { session, readRoster, push: (m: ServerMatch) => { current = m; listener!.onMatch(m); } };
}

describe('籤位模型 S2：待定 → 已抽籤時補讀名單', () => {
  it('開在待定場：不讀名單；補上隊伍後讀一次，roster 換成兩隊', async () => {
    const h = await openAt(match(null, null));
    expect(h.readRoster).not.toHaveBeenCalled();
    expect(h.session.getState().roster).toEqual({ home: [], away: [] });

    h.push(match('en_h', 'en_a'));
    await vi.waitFor(() => expect(h.session.getState().roster.home).toHaveLength(1));
    expect(h.readRoster).toHaveBeenCalledTimes(1);
    expect(h.readRoster).toHaveBeenCalledWith(['en_h', 'en_a']);
    expect(h.session.getState().roster.away[0]).toMatchObject({ enId: 'en_a' });

    // 同一組隊伍的後續快照（比分、時鐘）不重讀
    h.push(match('en_h', 'en_a'));
    h.push(match('en_h', 'en_a'));
    await Promise.resolve();
    expect(h.readRoster).toHaveBeenCalledTimes(1);
  });

  it('開在已有隊伍的場：快照不觸發重讀；解鎖變回待定清空名單，再抽到別隊時重讀', async () => {
    const h = await openAt(match('en_h', 'en_a'));
    h.push(match('en_h', 'en_a'));
    await Promise.resolve();
    expect(h.readRoster).not.toHaveBeenCalled();

    h.push(match(null, null));
    expect(h.session.getState().roster).toEqual({ home: [], away: [] });

    h.push(match('en_x', 'en_y'));
    expect(h.session.getState().roster).toEqual({ home: [], away: [] });
    await vi.waitFor(() => expect(h.session.getState().roster.home[0]).toMatchObject({ enId: 'en_x' }));
    expect(h.readRoster).toHaveBeenCalledTimes(1);
  });

  it('直接換成別隊（快照合併）：讀回來前先清空，不留上一組球員', async () => {
    const h = await openAt(match('en_h', 'en_a'));
    h.push(match('en_x', 'en_y'));
    expect(h.session.getState().roster).toEqual({ home: [], away: [] });
    await vi.waitFor(() => expect(h.session.getState().roster.home[0]).toMatchObject({ enId: 'en_x' }));
  });

  it('讀失敗：下一個同隊伍快照會再試', async () => {
    const h = await openAt(match(null, null));
    h.readRoster.mockRejectedValueOnce(new Error('boom'));
    h.push(match('en_h', 'en_a'));
    await vi.waitFor(() => expect(h.readRoster).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    h.push(match('en_h', 'en_a'));
    await vi.waitFor(() => expect(h.session.getState().roster.home).toHaveLength(1));
    expect(h.readRoster).toHaveBeenCalledTimes(2);
  });

  it('舊的假後端沒有 readRoster：照舊不讀、不出錯', async () => {
    const h = await openAt(match(null, null), false);
    h.push(match('en_h', 'en_a'));
    await Promise.resolve();
    expect(h.session.getState().roster).toEqual({ home: [], away: [] });
  });
});
