// 運動名稱只換畫面字：值（key／sportTag／中文 label）逐字釘住，外語名稱齊全。
import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '@/i18n/i18n';
import { PICKER_SPORT_OPTIONS, normalizeActiveSport } from '@/core/sport-filter';
import { calendarEventPresentation, formatSportCountSummary } from './calendar-model';
import { sportText } from './sport-name';
import { SPORTS, eventSportTag } from './sports';
import type { LegacyEventDoc } from '../components/legacy/TimelineEventCard';

const HAN = /[\u4e00-\u9fff]/;
const FIXED = [
  ['football', '足球'], ['basketball', '籃球'], ['pickleball', '匹克球'], ['dodgeball', '美式躲避球'],
  ['restaurant', '餐廳(觀賽)'], ['escape_room', '密室逃脫'], ['esports', '電玩電競'], ['baseball_softball', '棒壘球'],
  ['volleyball', '排球'], ['table_tennis', '桌球'], ['tennis', '網球'], ['badminton', '羽球'], ['hiking', '登山'],
  ['running', '慢跑'], ['cycling', '單車'], ['motorcycle', '重機'], ['skateboard', '滑板'], ['dance', '舞蹈'],
  ['yoga', '瑜伽'], ['martial_arts', '武術'], ['other', '其他'],
];
const event = (sportTag: string) => ({ title: 'T', sportTag, date: '2026/12/30 10:00~12:00' }) as unknown as LegacyEventDoc;
const cell = (sportTag: string) => calendarEventPresentation(event(sportTag), { signedUp: false, onWaitlist: false }, 0).label;

afterEach(() => setLocale('zh-TW'));

describe('sportText', () => {
  it('中文介面和 SPORTS 的名稱逐字相同', () => {
    expect(SPORTS.map((s) => [s.key, sportText(s.key)])).toEqual(FIXED);
    expect(sportText('all')).toBe('全部運動');
    expect(sportText('沒有這項')).toBe('足球');
  });

  it.each(['en', 'ko', 'vi', 'th'] as const)('%s 每一項都有外語名', async (locale) => {
    await setLocale(locale);
    const names = ['all', ...SPORTS.map((s) => s.key)].map(sportText);
    expect(names.filter((name) => HAN.test(name) || name.startsWith('events.'))).toEqual([]);
  });

  it('換語言時存檔值、篩選鍵與選單的值一字不動', async () => {
    await setLocale('en');
    expect(sportText('football')).toBe('Football');
    expect(SPORTS.map((s) => [s.key, s.label])).toEqual(FIXED);
    expect(SPORTS.map((s) => s.sportTag)).toEqual(FIXED.map(([key]) => key));
    expect(PICKER_SPORT_OPTIONS.map((o) => o.key)).toEqual(['all', ...FIXED.map(([key]) => key)]);
    expect(normalizeActiveSport('football')).toBe('football');
    expect(normalizeActiveSport('Football')).toBe('all');
    expect(eventSportTag(event('running'))).toBe('running');
  });

  it('月曆的讀屏字：中文維持月曆原本的用字，英文換成外語名', async () => {
    expect(cell('running')).toBe('T，跑步，10:00');
    expect(cell('football')).toBe('T，足球，10:00');
    expect(formatSportCountSummary([{ sportKey: 'football', count: 2 }])).toBe('足球 x2');
    await setLocale('en');
    expect(cell('running')).toContain('Running');
    expect(formatSportCountSummary([{ sportKey: 'football', count: 2 }])).toBe('Football x2');
  });
});
