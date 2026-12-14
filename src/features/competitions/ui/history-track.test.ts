// 歷史位置編號（core/back-guard trackHistoryEntry）＋往回找詳情頁（賽事分包 ui/shell stepsBackTo）。

import { afterEach, describe, expect, it } from 'vitest';
import { _resetHistoryTrackForTest, trackHistoryEntry } from '@/core/back-guard';
import { stepsBackTo } from './shell';

describe('歷史位置追蹤（賽事房子鈕）', () => {
  const idxOf = (): unknown => (history.state as Record<string, unknown> | null)?.['__fcbIdx'];

  afterEach(() => {
    _resetHistoryTrackForTest();
    history.replaceState(null, '', '/');
  });

  it('推入編下一格、取代沿用目前位置；合併 state 不蓋掉起點與哨兵', () => {
    history.replaceState({ source: 'sportshub', sentinel: true, __fcbRoot: true }, '', '/competitions/cup');
    trackHistoryEntry('/competitions/cup');
    const base = idxOf() as number;
    expect(base).toBe(history.length - 1);
    expect(history.state).toMatchObject({ sentinel: true, __fcbRoot: true });

    history.pushState(null, '', '/competitions/cup/staff');
    trackHistoryEntry('/competitions/cup/staff');
    expect(idxOf()).toBe(base + 1);

    history.replaceState(null, '', '/competitions/cup/my-matches');
    trackHistoryEntry('/competitions/cup/my-matches');
    expect(idxOf()).toBe(base + 1);

    history.pushState(null, '', '/competitions/cup/staff/assign');
    trackHistoryEntry('/competitions/cup/staff/assign');
    expect(idxOf()).toBe(base + 2);
    expect(stepsBackTo('/competitions/cup', '/competitions/cup/')).toBe(2);
    expect(stepsBackTo('/competitions/cup/my-matches', '/competitions/cup/')).toBe(1);
    // 被取代掉的人員頁那筆已不在路上
    expect(stepsBackTo('/competitions/cup/staff', '/competitions/cup/')).toBe(0);
  });

  it('中間夾了賽事以外的頁就不退；彈窗同網址紀錄（空格）可跨過；已編號的紀錄回來時沿用', () => {
    history.replaceState(null, '', '/competitions/cup');
    trackHistoryEntry('/competitions/cup');
    history.pushState(null, '', '/teams/t1');
    trackHistoryEntry('/teams/t1');
    history.pushState(null, '', '/competitions/cup/staff');
    trackHistoryEntry('/competitions/cup/staff');
    expect(stepsBackTo('/competitions/cup', '/competitions/cup/')).toBe(0);

    history.pushState(null, '', '/competitions/cup');
    trackHistoryEntry('/competitions/cup');
    history.pushState(null, '', '/competitions/cup/rules');
    trackHistoryEntry('/competitions/cup/rules');
    const rulesIdx = idxOf() as number;
    // 彈窗：推一筆同網址（複製 state），沒換頁所以不追蹤
    history.pushState({ ...(history.state as object), __overlay: 1 }, '', location.href);
    history.pushState(null, '', '/competitions/cup/staff');
    trackHistoryEntry('/competitions/cup/staff');
    expect(idxOf()).toBe(rulesIdx + 2);
    expect(stepsBackTo('/competitions/cup', '/competitions/cup/')).toBe(3);

    // 重新整理後記憶體清空：找不到就回 0（改走往前導頁）
    _resetHistoryTrackForTest();
    trackHistoryEntry('/competitions/cup/staff');
    expect(idxOf()).toBe(rulesIdx + 2);
    expect(stepsBackTo('/competitions/cup', '/competitions/cup/')).toBe(0);
  });

  it('退回後再推入編在退回那筆的下一格；退兩筆後取代沿用目前位置', async () => {
    const back = (n: number) => new Promise<void>((resolve) => {
      window.addEventListener('popstate', () => resolve(), { once: true });
      history.go(-n);
    });
    const visit = (path: string, replace = false) => {
      if (replace) history.replaceState(null, '', path);
      else history.pushState(null, '', path);
      trackHistoryEntry(path);
    };
    visit('/competitions/cup', true);
    const base = idxOf() as number;
    visit('/competitions/cup/staff');
    visit('/competitions/cup/staff/assign');
    await back(1);
    trackHistoryEntry('/competitions/cup/staff');
    expect(idxOf()).toBe(base + 1);
    visit('/competitions/cup/staff/invite');
    expect(idxOf()).toBe(base + 2);
    expect(stepsBackTo('/competitions/cup', '/competitions/cup/')).toBe(2);

    await back(2);
    trackHistoryEntry('/competitions/cup');
    visit('/tournaments', true);
    expect(idxOf()).toBe(base);
  });

  it('目前這筆沒編號時不退', () => {
    history.replaceState(null, '', '/competitions/cup/staff');
    expect(stepsBackTo('/competitions/cup', '/competitions/cup/')).toBe(0);
  });
});
