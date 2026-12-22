// 右上角運動選單：依活動數排序、最多等 150ms、連點與載入失敗（顧問 §3.2073 批 A）。
import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PICKER_SPORT_OPTIONS, _resetSportFilterForTest, sportReminder } from '@/core/sport-filter';
import { toast } from '@/ui/Toast';
import { TopBar } from './TopBar';

const h = vi.hoisted(() => ({ active: [] as unknown[], getRepo: (): unknown => null }));
vi.mock('@/features/events/data/events-repo', () => ({ getEventsRepo: () => h.getRepo() }));

const ev = (sportTag: string, n: number, extra: object = {}): unknown[] =>
  Array.from({ length: n }, () => ({ sportTag, status: 'open', ...extra }));
const keys = (): (string | null)[] => [...document.querySelectorAll('.sport-picker-item')].map((e) => e.getAttribute('data-sport'));
const isOpen = (): boolean => document.querySelector('#sport-picker-dropdown')!.classList.contains('open');
const press = (): void => { fireEvent.click(document.querySelector('#sport-picker-btn')!); };
const settle = (ms = 0): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const ORIGINAL = PICKER_SPORT_OPTIONS.map((o) => o.key);

beforeEach(async () => {
  await import('@/features/events/data/events-repo');
  vi.useFakeTimers();
  localStorage.clear();
  window.history.replaceState({}, '', '/');
  _resetSportFilterForTest();
  h.active = [];
  h.getRepo = () => ({ getSnapshot: () => ({ active: h.active, terminal: [] }) });
  render(<TopBar drawerOpen={false} onMenuClick={() => undefined} />);
});
afterEach(() => {
  cleanup();
  sportReminder.pick = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('運動選單排序', () => {
  it('全部運動固定第一，活動多的在前；同數量與沒有活動的照原順序', async () => {
    h.active = [...ev('tennis', 3), ...ev('badminton', 1), ...ev('basketball', 1)];
    press();
    await settle();
    const rest = ORIGINAL.filter((k) => !['all', 'tennis', 'badminton', 'basketball'].includes(k));
    const tied = ORIGINAL.filter((k) => ['badminton', 'basketball'].includes(k));
    expect(keys()).toEqual(['all', 'tennis', ...tied, ...rest]);
  });

  it('已結束、已取消、私人活動不算；沒有運動標籤的算足球', async () => {
    h.active = [
      ...ev('tennis', 5, { status: 'ended' }), ...ev('badminton', 5, { status: 'cancelled' }),
      ...ev('basketball', 5, { privateEvent: true }), ...ev('', 1), ...ev('pickleball', 2),
    ];
    press();
    await settle();
    expect(keys().slice(0, 3)).toEqual(['all', 'pickleball', 'football']);
    expect(document.querySelector('[data-sport="tennis"]')!.classList.contains('has-events')).toBe(false);
  });

  it('沒有任何活動資料：照原順序', async () => {
    press();
    await settle();
    expect(isOpen()).toBe(true);
    expect(keys()).toEqual(ORIGINAL);
  });

  it('打開期間活動數變了也不移動，下次打開才更新', async () => {
    h.active = ev('tennis', 1);
    press();
    await settle();
    h.active = ev('yoga', 9);
    await settle(1_000);
    expect(keys()[1]).toBe('tennis');
    press();
    press();
    await settle();
    expect(keys()[1]).toBe('yoga');
  });
});

describe('運動選單等待與連點', () => {
  it('數量沒拿到（載入失敗）：照原順序打開', async () => {
    h.getRepo = () => { throw new Error('載入失敗'); };
    press();
    await settle();
    expect(isOpen()).toBe(true);
    expect(keys()).toEqual(ORIGINAL);
  });

  it('等待中再點一次＝取消，之後不會自己打開；第三次點正常打開', async () => {
    press();
    press();
    await settle(1_000);
    expect(isOpen()).toBe(false);
    press();
    await settle(200);
    expect(isOpen()).toBe(true);
  });

  it('等待中點外面或按 Esc 也取消', async () => {
    press();
    fireEvent.click(document.body);
    await settle(1_000);
    expect(isOpen()).toBe(false);
    press();
    fireEvent.keyDown(document, { key: 'Escape' });
    await settle(1_000);
    expect(isOpen()).toBe(false);
  });
});

describe('切換後由泡泡或吐司提醒', () => {
  const choose = async (sport: string): Promise<void> => {
    press();
    await settle();
    fireEvent.click(document.querySelector(`.sport-picker-item[data-sport="${sport}"]`)!);
  };

  it('泡泡接手時不出吐司；沒接手時出吐司', async () => {
    const spy = vi.spyOn(toast, 'show');
    const pick = vi.fn(() => true);
    sportReminder.pick = pick;
    await choose('tennis');
    expect(pick).toHaveBeenCalledWith('tennis', '/');
    expect(spy).not.toHaveBeenCalled();
    pick.mockReturnValue(false);
    await choose('yoga');
    expect(spy).toHaveBeenCalledWith({ message: '已切換為 瑜伽' });
  });

  it('泡泡的檔還沒載到或載入失敗：退回原吐司', async () => {
    const spy = vi.spyOn(toast, 'show');
    await choose('tennis');
    expect(spy).toHaveBeenCalledWith({ message: '已切換為 網球' });
  });
});
