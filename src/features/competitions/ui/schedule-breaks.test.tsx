// 休息／活動時段（站長 12-08，sched-named-breaks design §3.3）：公開賽程表依時間把時段插進場次之間。
// 時段從已讀的組別文件來（schedBreaks；只有舊午休時每個比賽日一段「午休」），延期／取消時不顯示。
import { cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withBreaks } from '../data/schedule-present';
import type { DivisionDoc, SchedBreak, SummaryEntry } from '../data/types';
import { taipeiMs } from '../format';
import type { CompetitionsT } from '../i18n';
import { MatchSchedule, scheduleGroups } from './schedule-board';
import { breaksOfForm } from '../pages/HostSchedulePage';

const ct: CompetitionsT = (key) => (key === 'schedSegLunch' ? '午休' : key);
afterEach(cleanup);

const DATE = '2026-12-13';
const GAMES: Array<[number, number]> = [[8, 20], [9, 10], [10, 0], [11, 5], [11, 55], [12, 45]];
const SUMMARY: SummaryEntry[] = GAMES.map(([h, m], i) => ({
  id: `mt_${i + 1}`, dv: 'dv1', r: i + 1, no: i + 1, k: taipeiMs(2026, 12, 13, h, m), v: '西屯', vi: 0,
  h: { id: `en_a${i}`, n: `主${i + 1}`, sl: 1 }, a: { id: `en_b${i}`, n: `客${i + 1}`, sl: 2 },
  s: [0, 0], st: 'scheduled', wo: null,
})) as SummaryEntry[];
const SEGS: SchedBreak[] = [
  { date: DATE, start: '13:30', end: '14:00', label: '頒獎、撤場' },
  { date: DATE, start: '10:45', end: '11:05', label: '四隊大合照' },
  { date: '2026-12-14', start: '10:00', end: '10:30', label: '別天' },
];
const division = (over: Partial<DivisionDoc>) => ({ dvId: 'dv1', name: '成人組', ...over }) as DivisionDoc;
const NOW = taipeiMs(2026, 12, 10, 12, 0);

/** 卡內每一列：時段列寫「時段:名稱」，比賽列寫開賽時刻。 */
function lines(): string[] {
  return [...document.querySelectorAll('.cp3-ml > li')].map((li) => (li.hasAttribute('data-seg-row')
    ? `時段:${li.textContent}`
    : (li.querySelector('.cp3-m__when b')?.textContent ?? '')));
}

describe('withBreaks', () => {
  it('段開始早於或等於某場開賽就排在那場前面；比最後一場晚的段排最後；段沒排序也照時間', () => {
    const out = withBreaks(['08:20', '10:00', '11:05', '12:45'], SEGS.slice(0, 2), (t) => t);
    expect(out.map((x) => (typeof x === 'string' ? x : x.label))).toEqual(['08:20', '10:00', '四隊大合照', '11:05', '12:45', '頒獎、撤場']);
    const tie = withBreaks(['11:05'], [{ date: DATE, start: '11:05', end: '11:20', label: '同刻' }], (t) => t);
    expect(tie.map((x) => (typeof x === 'string' ? x : x.label))).toEqual(['同刻', '11:05']);
  });
});

describe('公開賽程表：時段列', () => {
  it('依時間插在場次之間（只插同一天的段），時段列不能點、寫起訖與名稱', () => {
    const groups = scheduleGroups(ct, SUMMARY, [division({ schedBreaks: SEGS })], NOW, [{ name: '西屯' }]);
    const open = vi.fn();
    render(<MatchSchedule ct={ct} groups={groups} standings={[]} crests={[]} onOpenMatch={open} />);
    expect(lines()).toEqual([
      '08:20', '09:10', '10:00', '時段:10:45～11:05四隊大合照', '11:05', '11:55', '12:45', '時段:13:30～14:00頒獎、撤場',
    ]);
    const seg = document.querySelector('[data-seg-row]') as HTMLElement;
    expect(seg.className).toContain('cp3-m--off');
    // 時段列點了不開任何比賽（Opus 交叉審 P3-9：原本比 onclick 是假綠）；比賽列點了會開
    fireEvent.click(seg);
    fireEvent.click(seg.querySelector('.cp3-m__top') as Element);
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(document.querySelector('.cp3-ml > li:not([data-seg-row])') as Element);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('只有舊午休：每個比賽日一段「午休」', () => {
    const groups = scheduleGroups(ct, SUMMARY, [division({ schedBreak: { start: '12:00', end: '12:40' } })], NOW, [{ name: '西屯' }]);
    render(<MatchSchedule ct={ct} groups={groups} standings={[]} crests={[]} />);
    expect(lines()).toEqual(['08:20', '09:10', '10:00', '11:05', '11:55', '時段:12:00～12:40午休', '12:45']);
  });

  it('沒有時段的組不插；整場延期或取消（clock 不是 keep）不顯示時段', () => {
    const none = scheduleGroups(ct, SUMMARY, [division({})], NOW);
    render(<MatchSchedule ct={ct} groups={none} standings={[]} crests={[]} />);
    expect(document.querySelectorAll('[data-seg-row]')).toHaveLength(0);
    cleanup();
    const groups = scheduleGroups(ct, SUMMARY, [division({ schedBreaks: SEGS })], NOW);
    for (const clock of ['tbd', 'cancelled'] as const) {
      render(<MatchSchedule ct={ct} groups={groups} standings={[]} crests={[]} clock={clock} />);
      expect(document.querySelectorAll('[data-seg-row]')).toHaveLength(0);
      cleanup();
    }
  });
});

describe('breaksOfForm：與後端同上限', () => {
  const day = (date: string, n: number) => ({
    id: date, date, start: '08:00', end: '22:00',
    segs: Array.from({ length: n }, (_, i) => ({ id: `${date}-${i}`, label: '休息', start: `${String(8 + i * 2).padStart(2, '0')}:00`, end: `${String(8 + i * 2).padStart(2, '0')}:30` })),
  });
  it('一天超過 4 段、全部超過 20 段 → FIELD_RANGE；正好 20 段可以', () => {
    expect(breaksOfForm([day('2026-12-13', 5)] as never)).toEqual({ ok: false, reason: 'FIELD_RANGE' });
    const five = (n: number) => Array.from({ length: n }, (_, i) => day(`2026-12-${String(10 + i).padStart(2, '0')}`, 4));
    expect(breaksOfForm(five(6) as never)).toEqual({ ok: false, reason: 'FIELD_RANGE' });
    const okr = breaksOfForm(five(5) as never);
    expect(okr.ok && okr.breaks.length).toBe(20);
  });
});
