// 背號自動帶入第一階段（只放寬讀取與顯示）：roster 的 number 可為 null 或 100～999，名單、選人、直播頁都不丟人、不印「null」。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import coreZh from '@/i18n/messages/zh-TW.json';
import { installUi4TestLocale } from '@/ui/ui4-test-helpers';
import { CpEnvProvider } from './env';
import { loadCompetitionsDict } from './i18n';
import cpZh from './locales-lazy/zh-TW.json';
import { jerseyText, rosterNumberOf, whoLabel } from './data/jersey';
import { scorerTables } from './data/audience';
import type { RosterPublicDoc } from './data/types';
import { RosterGrid } from './live/PlayerSheet';
import { parseRoster } from './live/data/live-repo';
import { eventLines, recordIntent } from './live/present';
import { screenEnv } from './testing/screen-fixtures';
import RosterPage from './pages/RosterPage';

function flatten(obj: Record<string, unknown>, prefix = '', out: Record<string, string> = {}) {
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object') flatten(value as Record<string, unknown>, path, out);
    else out[path] = String(value);
  }
  return out;
}

const dict = {
  ...flatten(coreZh as unknown as Record<string, unknown>),
  ...flatten(cpZh as unknown as Record<string, unknown>, 'competitions'),
};

vi.mock('./rep-clubs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./rep-clubs')>();
  return { ...actual, loadMyRosterProfile: () => Promise.resolve({ birthday: null, lineDisplayName: null, displayName: null, role: null, stealth: false }) };
});

vi.mock('@/i18n/i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/i18n/i18n')>();
  return {
    ...actual,
    useT: () => (key: string, params?: Record<string, unknown>) => {
      let text = dict[key] ?? key;
      for (const [name, value] of Object.entries(params ?? {})) text = text.replace(`{${name}}`, String(value));
      return text;
    },
  };
});

installUi4TestLocale();

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

afterEach(() => cleanup());

function pl(id: string, number: number | null, displayName: string): RosterPublicDoc {
  return { id, enId: 'en_a', displayName, number, position: 'MF', positionText: null, isMinor: false };
}

const MIXED: RosterPublicDoc[] = [
  pl('pl_a', 7, '七號員'),
  pl('pl_b', null, '無號員'),
  pl('pl_c', 123, '三位員'),
  pl('pl_d', 0, '零號員'),
];

describe('背號解析與顯示 helper', () => {
  it('rosterNumberOf：只收 0～999 整數，其餘當 null', () => {
    expect(rosterNumberOf(0)).toBe(0);
    expect(rosterNumberOf(7)).toBe(7);
    expect(rosterNumberOf(999)).toBe(999);
    expect(rosterNumberOf(1000)).toBeNull();
    expect(rosterNumberOf(-1)).toBeNull();
    expect(rosterNumberOf(7.5)).toBeNull();
    expect(rosterNumberOf(null)).toBeNull();
    expect(rosterNumberOf(undefined)).toBeNull();
    expect(rosterNumberOf('7')).toBeNull();
    expect(rosterNumberOf(Number.NaN)).toBeNull();
  });

  it('jerseyText／whoLabel：null 顯示「—」、只有名字；不印出字面 null', () => {
    expect(jerseyText(null)).toBe('—');
    expect(jerseyText(0)).toBe('0');
    expect(jerseyText(123)).toBe('123');
    expect(whoLabel(null, '王小明')).toBe('王小明');
    expect(whoLabel(123, '王小明')).toBe('123 王小明');
  });
});

describe('讀取層保留 null 背號', () => {
  it('live-repo parseRoster：缺 number、null、1000 都保留球員且背號為 null；三位數照收', () => {
    expect(parseRoster('p1', { enId: 'en_a', displayName: '甲' })).toMatchObject({ id: 'p1', number: null, displayName: '甲' });
    expect(parseRoster('p2', { enId: 'en_a', displayName: '乙', number: null })?.number).toBeNull();
    expect(parseRoster('p3', { enId: 'en_a', displayName: '丙', number: 1000 })?.number).toBeNull();
    expect(parseRoster('p4', { enId: 'en_a', displayName: '丁', number: 100 })?.number).toBe(100);
    expect(parseRoster('p5', { enId: 'en_a', displayName: '戊', number: 0 })?.number).toBe(0);
    expect(parseRoster('p6', { displayName: '無隊', number: 5 })).toBeNull();
  });
});

describe('記分選人 RosterGrid', () => {
  it('空背號球員仍在清單、顯示「—」排最後；三位數完整顯示；aria-label 不含 null', () => {
    const { container } = render(<RosterGrid roster={MIXED} onPick={() => {}} />);
    const names = [...container.querySelectorAll('.s4-pl__name')].map((el) => el.textContent);
    expect(names).toEqual(['零號員', '七號員', '三位員', '無號員']);
    const nos = [...container.querySelectorAll('.s4-pl__no')].map((el) => el.textContent);
    expect(nos).toEqual(['0', '7', '123', '—']);
    const labels = [...container.querySelectorAll('button')].map((el) => el.getAttribute('aria-label'));
    expect(labels).toContain('無號員');
    expect(labels).toContain('123 三位員');
    expect(labels.join('|')).not.toContain('null');
  });

  it('點空背號球員會回傳他的 plId', () => {
    const onPick = vi.fn();
    render(<RosterGrid roster={MIXED} onPick={onPick} />);
    fireEvent.click(screen.getByRole('button', { name: '無號員' }));
    expect(onPick).toHaveBeenCalledWith('pl_b');
  });
});

describe('名單頁 RosterPage', () => {
  it('空背號與三位數背號的球員都出現在名單；空的顯示「—」且排在後面', async () => {
    const env = screenEnv('roster-ready');
    if (!env.bundle) throw new Error('fixture 要有 bundle');
    const bundle = { ...env.bundle, roster: MIXED };
    const view = render(
      <LocationProvider>
        <CpEnvProvider value={{ ...env, bundle }}>
          <RosterPage />
        </CpEnvProvider>
      </LocationProvider>,
    );
    await waitFor(() => expect(view.container.querySelectorAll('[data-roster-row]').length).toBe(4));
    const rows = [...view.container.querySelectorAll('[data-roster-row]')];
    expect(rows.map((row) => row.querySelector('.cps-num')?.textContent)).toEqual(['0', '7', '123', '—']);
    expect(rows[3]?.textContent ?? '').toContain('無號員');
    expect(view.container.textContent ?? '').not.toContain('null');
  });
});

describe('事件文字與記分意圖', () => {
  const home = [pl('pl_b', null, '無號員'), pl('pl_c', 123, '三位員')];
  const events = [
    { seq: 1, type: 'goal' as const, op: 'goal', sid: '', side: 'home' as const, plId: 'pl_b', goalKind: 'normal' as const, matchSecond: 60, createdAt: 1 },
    { seq: 2, type: 'goal' as const, op: 'goal', sid: '', side: 'home' as const, plId: 'pl_c', goalKind: 'normal' as const, matchSecond: 120, createdAt: 2 },
    { seq: 3, type: 'goal' as const, op: 'goal', sid: '', side: 'home' as const, plId: 'pl_x', goalKind: 'normal' as const, matchSecond: 180, createdAt: 3 },
  ];

  it('eventLines：有名字沒背號顯示名字；三位數照顯示；找不到球員才是不指定', () => {
    const lines = eventLines({ events, voids: [], homeRoster: home, awayRoster: [], homeName: '雷霆', awayName: '海風', hideVoided: true, order: 'timeline' });
    expect(lines.map((line) => line.label)).toEqual([
      "1' 進球 雷霆 無號員",
      "2' 進球 雷霆 123 三位員",
      "3' 進球 雷霆",
    ]);
    expect(lines.map((line) => line.label).join('|')).not.toContain('null');
  });

  it('recordIntent：有名字沒背號用名字，不寫「null 號」', () => {
    const pick = { action: 'goal' as const, side: 'home' as const, plId: 'pl_b', goalKind: 'normal' as const, minute: 5 };
    expect(recordIntent('雷霆', pick, { number: null, displayName: '無號員' })).toContain('無號員');
    expect(recordIntent('雷霆', pick, { number: null, displayName: '無號員' })).not.toContain('null');
    expect(recordIntent('雷霆', pick, { number: 123, displayName: '三位員' })).toContain('123 號');
    expect(recordIntent('雷霆', pick, undefined)).toContain('不指定');
  });
});

describe('射手榜不顯示背號', () => {
  it('scorerTables 的列沒有背號欄，空背號球員不影響名次', () => {
    const tables = scorerTables(
      { stalled: false, stalledMt: null, players: [{ plId: 'pl_b', n: '無號員', e: 'en_a', g: 2, y: 0, r: 0 }, { plId: 'pl_c', n: '三位員', e: 'en_a', g: 1, y: 0, r: 0 }] },
      () => '雷霆',
    );
    expect(tables.scorers.map((row) => [row.rank, row.displayName, row.goals])).toEqual([[1, '無號員', 2], [2, '三位員', 1]]);
    expect(Object.keys(tables.scorers[0] ?? {})).not.toContain('number');
  });
});
