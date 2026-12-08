// club-joined-at（站長 12-08）：getMemberJoinMs 只讀俱樂部範圍的加入日期 map。
import { describe, expect, it } from 'vitest';
import type { TeamDoc, TeamRosterRow } from '../../data/types';
import { getMemberJoinMs, getMemberJoinTime } from './legacy-team-member-model';

const team = { id: 't', _docId: 'doc_t', name: 'T' } as TeamDoc;
const row = (user: Record<string, unknown> | null): TeamRosterRow => ({
  uid: 'u', name: 'u', isMember: true, roles: [], labelKey: 'clubs.roster.member', isMissingName: false, user: user as never,
});
const ms = Date.UTC(2026, 11, 8, 10, 30);

describe('getMemberJoinMs', () => {
  it('Firestore Timestamp（toMillis）', () => {
    expect(getMemberJoinMs(team, row({ teamJoinedAtByTeam: { t: { toMillis: () => ms, toDate: () => new Date(ms) } } }))).toBe(ms);
  });
  it('{seconds}、Date、毫秒數、日期字串都接受', () => {
    expect(getMemberJoinMs(team, row({ teamJoinedAtByTeam: { t: { seconds: ms / 1000 } } }))).toBe(ms);
    expect(getMemberJoinMs(team, row({ teamJoinedAtByTeam: { t: new Date(ms) } }))).toBe(ms);
    expect(getMemberJoinMs(team, row({ teamJoinedAtByTeam: { t: ms } }))).toBe(ms);
    expect(getMemberJoinMs(team, row({ teamJoinedAtByTeam: { t: '2026-12-08T10:30:00Z' } }))).toBe(ms);
    expect(getMemberJoinMs(team, row({ teamJoinedAtByTeam: { t: '2026-12-08T10:30:00.000Z' } }))).toBe(ms);
    expect(getMemberJoinMs(team, row({ teamJoinedAtByTeam: { t: '2026.12.08' } }))).toBe(Date.parse('2026/12/08'));
  });
  it('key 先用 team.id（舊格式俱樂部的公開 id），讀不到再用文件 id；兩者都有時以 team.id 為準', () => {
    expect(getMemberJoinMs(team, row({ teamJoinedAtByTeam: { doc_t: ms } }))).toBe(ms);
    expect(getMemberJoinMs(team, row({ teamJoinedAtByTeam: { t: ms, doc_t: 1 } }))).toBe(ms);
  });
  it('主 map 沒有時依序看相容的舊 map', () => {
    expect(getMemberJoinMs(team, row({ teamJoinedAtByTeam: { other: 1 }, teamJoinDates: { t: ms } }))).toBe(ms);
  });
  it('沒有日期、只有別隊日期、只有根層 joinedAt、值無效、沒有 user 都回 null', () => {
    expect(getMemberJoinMs(team, row({}))).toBeNull();
    expect(getMemberJoinMs(team, row({ teamJoinedAtByTeam: { other: ms } }))).toBeNull();
    expect(getMemberJoinMs(team, row({ joinedAt: { toMillis: () => ms } }))).toBeNull();
    expect(getMemberJoinMs(team, row({ teamJoinedAtByTeam: { t: 'not a date' } }))).toBeNull();
    expect(getMemberJoinMs(team, row({ teamJoinedAtByTeam: { t: 0 } }))).toBeNull();
    expect(getMemberJoinMs(team, row(null))).toBeNull();
  });
  it('成員卡顯示（getMemberJoinTime）讀同一份資料：後端寫入後就會顯示「加入」日期', () => {
    expect(getMemberJoinTime(team, row({ teamJoinedAtByTeam: { t: { toDate: () => new Date(Date.UTC(2026, 11, 8, 4)) } } }))).toBe('2026/12/08');
  });
});
