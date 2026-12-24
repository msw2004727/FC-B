// 介面語言：會員常走的畫面，外語字典要齊、不得夾中文。
/// <reference types="vite/client" />
import { act, cleanup, render } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LegacyFirstLoginModal } from '@/features/profile/components/legacy/LegacyFirstLoginModal';
import { TW_REGIONS } from '@/features/profile/components/legacy/profile-legacy-helpers';
import { PROFILE_INFO } from '@/features/profile/components/legacy/profile-info';
import { loadWebPushDict } from '@/features/profile/web-push/i18n';
import { localizedMonth } from '@/features/events/data/month-label';
import { toast } from '@/ui/Toast';
import { ToastHost } from '@/ui/ToastHost';
import { lt, setLocale } from './i18n';

vi.mock('@/features/profile/data/profile-writes', () => ({ saveFirstLoginProfile: vi.fn() }));

type Dict = Record<string, string>;
const DICTS = import.meta.glob<Dict>('./legacy/*.json', { eager: true, import: 'default' });
const dict = (locale: string): Dict => DICTS[`./legacy/${locale}.json`]!;
const FOREIGN = ['en', 'ja', 'ko', 'vi', 'th'] as const;
const HAN = /[\u4e00-\u9fff]/;

const SOURCES = import.meta.glob<string>([
  '../app/*.tsx', '../core/{route-loading,content-stall}.ts',
  '../ui/{BottomNav,SideDrawer,TopBar,UserTag,ToastHost,SportReminder}.tsx',
  '../features/home/{pages,components/legacy}/*.tsx',
  '../features/events/data/calendar-model.ts',
  '../features/events/components/event-form/{CreateEventTypeSheet,IntensityPickSheet,SportTagPicker}.tsx',
  '../features/events/pages/{ActivitiesPage,EventDetailPage}.tsx',
  '../features/events/components/{AttendanceRosterTable,WaitlistRosterTable,UnregRosterTable,RosterJerseyPicker}.tsx',
  '../features/events/components/legacy/{ActivityCalendar,EventDetailHeaderActions,EventDetailMainView,ExternalTransitCard,LineNotifyPrompt,TeamSplitSection,TimelineEventCard}.tsx',
  '../features/profile/{pages,components/legacy,friends}/*.tsx',
  '../features/inbox/{pages,components,dock}/*.{ts,tsx}',
  '../features/ios-login/*.tsx', '../features/account-deletion/components/*.tsx',
  '!../**/*.test.{ts,tsx}',
], { eager: true, query: '?raw', import: 'default' });

/** 程式裡直接寫在 lt('…') 的中文 key。 */
function literalKeys(source: string): string[] {
  return [...source.matchAll(/\blt\(\s*'((?:[^'\\]|\\.)+)'/g)].map((m) => m[1]!.replace(/\\n/g, '\n')).filter((key) => HAN.test(key));
}

const params = (text: string): string => (text.match(/\{\w+\}/g) ?? []).sort().join();

afterEach(async () => {
  cleanup();
  await setLocale('zh-TW');
});

describe('外語字典', () => {
  it('會員常走的畫面，每個 key 五種外語都有', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(40);
    const missing: string[] = [];
    for (const [file, source] of Object.entries(SOURCES)) {
      for (const key of literalKeys(source)) {
        for (const locale of FOREIGN) if (!(key in dict(locale))) missing.push(`${locale} ${file} ${key}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it.each(['en', 'ko', 'vi', 'th'])('%s 的翻譯沒有中文字', (locale) => {
    expect(Object.entries(dict(locale)).filter(([, text]) => HAN.test(text))).toEqual([]);
  });

  it.each(FOREIGN)('%s 的參數名稱與中文 key 一致', (locale) => {
    const wrong = Object.entries(dict(locale)).filter(([key, text]) => HAN.test(key) && params(key) !== params(text));
    expect(wrong).toEqual([]);
  });

  it.each(FOREIGN)('%s 有個人頁說明、縣市與星期', (locale) => {
    const keys = [
      ...Object.keys(PROFILE_INFO).map((key) => `profileInfo.${key}`), ...TW_REGIONS,
      ...['日', '一', '二', '三', '四', '五', '六'].map((day) => `週${day}`),
    ];
    expect(keys.filter((key) => !(key in dict(locale)))).toEqual([]);
  });
});

describe('首次登入視窗', () => {
  const open = (): string => {
    render(<LegacyFirstLoginModal uid="u1" initial={{ gender: '', birthday: '', region: '', email: '' }} onClose={() => undefined} onSaved={() => undefined} />);
    return document.getElementById('first-login-modal')!.textContent ?? '';
  };

  it.each(['en', 'ko', 'vi', 'th'] as const)('%s 整個視窗沒有中文', async (locale) => {
    await setLocale(locale);
    await loadWebPushDict(locale);
    expect(open()).not.toMatch(HAN);
  });

  it('英文生日選單只有數字，沒有黏著單位字', async () => {
    await setLocale('en');
    open();
    const texts = [...document.querySelectorAll('#first-login-modal option')].map((el) => el.textContent ?? '');
    expect(texts).toContain('1990');
    expect(texts.filter((text) => /\d[A-Za-z]/.test(text))).toEqual([]);
  });

  it('簡中用字齊全，沒有落回繁體', async () => {
    const keys = literalKeys(Object.entries(SOURCES).find(([file]) => file.endsWith('/LegacyFirstLoginModal.tsx'))![1]);
    expect(keys.length).toBeGreaterThan(25);
    expect([...keys, ...TW_REGIONS].filter((key) => !(key in dict('zh-CN')))).toEqual([]);
    await setLocale('zh-CN');
    await loadWebPushDict('zh-CN');
    expect(open()).not.toMatch(/[與還個資儲後閱讀條權聯欄縣]/);
  });

  it('中文維持原字', () => {
    const text = open();
    expect(lt('還有欄位')).toBe('還有欄位');
    expect(text).toContain('與');
    expect(text).toContain('1990年');
  });
});

describe('提示訊息與月份', () => {
  it('固定的中文訊息照介面語言顯示；字典沒有的照原文', async () => {
    await setLocale('en');
    render(<ToastHost />);
    await act(() => { toast.show({ message: '個人資料已儲存' }); });
    expect(document.body.textContent).toContain('Profile saved');
    expect(document.body.textContent).not.toMatch(HAN);
    expect(lt('沒有收錄的訊息')).toBe('沒有收錄的訊息');
  });

  it('月份標題照介面語言', async () => {
    await setLocale('en');
    expect(localizedMonth(2027, 1)).toBe('January 2027');
    expect(localizedMonth(2026, 12)).toBe('December 2026');
  });
});

describe('賽事頁清單', () => {
  const tournaments = import.meta.glob<Record<string, unknown>>('../features/tournaments/locales/*.json', { eager: true, import: 'default' });
  const competitions = import.meta.glob<Record<string, string>>('../features/competitions/locales-lazy/*.json', { eager: true, import: 'default' });
  const PAGE = ['heading', 'tab', 'sport', 'sportAll', 'showEnded', 'loading', 'loadError', 'retry', 'empty', 'emptySport', 'showAllSports'];
  const LIST = ['filterAll', 'statusLabel', 'statusLive', 'statusUpcoming', 'statusDone', 'cancelled', 'onlyMine', 'loadFailed', 'retry', 'listEmpty', 'listEmptyFiltered'];

  it.each(['en', 'ko', 'vi', 'th'])('%s 的篩選、載入、失敗與空狀態沒有中文', (locale) => {
    const page = tournaments[`../features/tournaments/locales/${locale}.json`]!;
    const list = competitions[`../features/competitions/locales-lazy/${locale}.json`]!;
    const han = [...PAGE.map((key) => [key, JSON.stringify(page[key])]), ...LIST.map((key) => [key, list[key]])]
      .filter(([, text]) => !text || HAN.test(text));
    expect(han).toEqual([]);
  });
});
