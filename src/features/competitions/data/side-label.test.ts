// 籤位模型 S1：待定場次（有籤位、還沒有隊伍）的共用顯示與各讀取端的純函式。
import { beforeAll, describe, expect, it } from 'vitest';
import { taipeiMs } from '../format';
import { loadCompetitionsDict, makeCompetitionsT, type CompetitionsT } from '../i18n';
import { parseMatch, rosterTeams } from '../live/data/live-repo';
import { loadingView } from '../live/data/session';
import { scorePadPropsFrom } from '../live/scoring-adapter';
import { clashSentence, matchPickLabel, swapPreview } from './flex-schedule';
import { matchDigest } from './host-write';
import { detailHero } from './schedule-present';
import { isEntryPending, isMatchPending, isSidePending, sideLabel, slotNamer } from './side-label';
import type { MatchDoc, SummaryEntry } from './types';

let ct: CompetitionsT;

beforeAll(async () => {
  ct = makeCompetitionsT(await loadCompetitionsDict('zh-TW'));
});

function match(partial: Partial<MatchDoc> = {}): MatchDoc {
  return {
    id: 'mt_1',
    divisionId: 'dv_1',
    stageId: 'group',
    groupId: 'A',
    round: 1,
    matchNo: 1,
    label: null,
    matchKey: null,
    kickoffAt: taipeiMs(2027, 1, 9, 9, 0),
    venueIdx: 0,
    venueName: '1號場',
    home: { teamId: null, name: '', slot: 3 },
    away: { teamId: null, name: '', slot: 5 },
    teamIds: [],
    score: { home: 0, away: 0 },
    penaltyScore: null,
    status: 'scheduled',
    rev: 1,
    resetRev: 0,
    lock: { locked: false },
    clockBase: { startedAt: null, pausedSec: 0, running: false, period: 'pre' },
    finishedAt: null,
    confirmedAt: null,
    walkoverSide: null,
    result: null,
    resultSource: null,
    updatedAt: null,
    cancelReason: null,
    cancelledAt: null,
    ...partial,
  };
}

function entry(partial: Partial<SummaryEntry> = {}): SummaryEntry {
  return {
    id: 'mt_1',
    dv: 'dv_1',
    r: 1,
    no: 1,
    k: 2_000,
    v: null,
    h: { id: '', n: '', sl: 3 },
    a: { id: '', n: '', sl: 5 },
    s: [0, 0],
    st: 'scheduled',
    wo: null,
    ...partial,
  } as SummaryEntry;
}

describe('sideLabel／待定判斷', () => {
  it('有隊伍用隊名；待定時主辦頁寫籤位 N、公開頁寫待定', () => {
    expect(sideLabel({ teamId: 'en_h', name: '海風', slot: 3 }, ct, true)).toBe('海風');
    expect(sideLabel({ teamId: null, name: '', slot: 3 }, ct, true)).toBe('籤位 3');
    expect(sideLabel({ teamId: null, name: '', slot: 3 }, ct)).toBe('待定');
    expect(sideLabel({ id: '', n: '', sl: 7 }, ct, true)).toBe('籤位 7');
    expect(sideLabel({ id: 'en_a', n: '山貓' }, ct)).toBe('山貓');
    // 沒有籤位的待定（理論上不會有）主辦頁也寫待定
    expect(sideLabel({ teamId: null, name: '' }, ct, true)).toBe('待定');
    expect(slotNamer(ct)({ teamId: null, name: '', slot: 2 })).toBe('籤位 2');
  });

  it('場次文件與摘要兩種形狀都判斷得出待定；舊場次沒有 slot 當作已有隊伍', () => {
    expect(isSidePending({ teamId: null })).toBe(true);
    expect(isSidePending({ teamId: '' })).toBe(true);
    expect(isSidePending({ id: '' })).toBe(true);
    expect(isSidePending({ teamId: 'en_h', name: '海風' })).toBe(false);
    expect(isMatchPending(match())).toBe(true);
    expect(isMatchPending(match({ home: { teamId: 'en_h', name: '海風' }, away: { teamId: 'en_a', name: '山貓' } }))).toBe(false);
    expect(isEntryPending(entry({ h: { id: 'en_h', n: '海風' } }))).toBe(true);
    expect(isEntryPending(entry({ h: { id: 'en_h', n: '海風' }, a: { id: 'en_a', n: '山貓' } }))).toBe(false);
  });
});

describe('換場、撞場、通知文字用籤位', () => {
  it('matchPickLabel／swapPreview／clashSentence／matchDigest 待定寫籤位 N，沒給 nameOf 照舊用隊名', () => {
    const names = slotNamer(ct);
    const row = match();
    const other = match({ id: 'mt_2', kickoffAt: taipeiMs(2027, 1, 10, 9, 0), venueName: '2號場' });
    expect(matchPickLabel(row, '對', names)).toBe('1/9 09:00 籤位 3對籤位 5');
    expect(swapPreview(row, other, '時間待定', '對', names)).toBe('籤位 3對籤位 5 → 1/10 09:00、2號場');
    expect(clashSentence(row, 'team', '同一隊同時段已有比賽', '同一場地同時段已有比賽', '對', names))
      .toBe('同一隊同時段已有比賽　1/9 09:00　籤位 3對籤位 5');
    expect(matchDigest(row, { tbd: '時間待定', status: '未開賽', nameOf: names })).toContain('籤位 3 0：0 籤位 5');
    const filled = match({ home: { teamId: 'en_h', name: '海風' }, away: { teamId: 'en_a', name: '山貓' } });
    expect(matchPickLabel(filled, '對')).toBe('1/9 09:00 海風對山貓');
    expect(matchDigest(filled, { tbd: '時間待定', status: '未開賽' })).toContain('海風 0：0 山貓');
  });
});

describe('首屏下一場', () => {
  it('同一時間只有一場而且待定：home／away 是空字串（畫面寫待定），不是 null', () => {
    const hero = detailHero({
      phase: 'warm',
      status: 'published',
      statusReason: null,
      regCloseAt: 0,
      firstMatchAt: 2_000,
      summary: [entry()],
      divisions: [],
      standings: [],
      now: 1_000,
    });
    const cell = hero.cells.find((item) => item.kind === 'first');
    expect(cell).toMatchObject({ home: '', away: '' });
  });
});

describe('記分端', () => {
  it('parseMatch 收待定場次；rosterTeams 任一邊待定回 null（open 不讀名單）', () => {
    const pending = parseMatch('mt_1', {
      status: 'scheduled',
      home: { teamId: null, name: null, logo: null, slot: 3 },
      away: { teamId: 'en_a', name: '山貓', logo: null, slot: 5 },
    });
    expect(pending).toMatchObject({ home: { teamId: null, name: '', slot: 3 }, away: { teamId: 'en_a', slot: 5 } });
    expect(rosterTeams(pending)).toBeNull();
    expect(rosterTeams(null)).toBeNull();
    const filled = parseMatch('mt_2', {
      status: 'scheduled',
      home: { teamId: 'en_h', name: '海風' },
      away: { teamId: 'en_a', name: '山貓' },
    });
    expect(rosterTeams(filled)).toEqual(['en_h', 'en_a']);
  });

  it('scoring-adapter 待定場次的 teamIds 是空陣列', () => {
    const server = parseMatch('mt_1', {
      status: 'scheduled',
      home: { teamId: null, name: null, slot: 3 },
      away: { teamId: null, name: null, slot: 5 },
    });
    const props = scorePadPropsFrom({ ...loadingView(), match: server }, 0);
    expect(props.match.teamIds).toEqual([]);
    expect(props.match.home).toEqual({ teamId: '', name: '' });
  });
});
