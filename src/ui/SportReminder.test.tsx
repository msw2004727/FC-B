import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import { LocationProvider, useLocation } from 'preact-iso';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTIVE_SPORT_STORAGE_KEY, _resetSportFilterForTest, getActiveSport, setActiveSport, sportReminder } from '@/core/sport-filter';
import { setLocale } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';
import { BOOT_DELAY_MS, SportReminder, VISIBLE_MS } from './SportReminder';

let go: (url: string) => void;
function Nav(): null {
  go = useLocation().route;
  return null;
}

function mount(url: string, saved?: string): void {
  localStorage.clear();
  if (saved) localStorage.setItem(ACTIVE_SPORT_STORAGE_KEY, saved);
  window.history.replaceState({}, '', url);
  _resetSportFilterForTest();
  render(
    <LocationProvider>
      <div id="top-bar"><button id="sport-picker-btn" type="button">運動</button></div>
      <Nav />
      <SportReminder />
    </LocationProvider>,
  );
}
const bubble = (): HTMLElement | null => document.querySelector('.sport-reminder');
const tick = (ms: number): void => { act(() => { vi.advanceTimersByTime(ms); }); };
const pick = (sport: string, target: string): boolean => {
  let handled = false;
  act(() => { setActiveSport(sport); handled = sportReminder.pick!(sport, target); });
  tick(0);
  return handled;
};
const addModal = (html: string): HTMLElement => {
  const box = document.createElement('div');
  box.innerHTML = html;
  document.body.append(box);
  return box;
};

beforeAll(async () => { await setLocale('zh-TW'); });
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  delete (document as { elementFromPoint?: unknown }).elementFromPoint;
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
  window.history.replaceState({}, '', '/');
  _resetSportFilterForTest();
});

describe('SportReminder 切換後提醒', () => {
  it.each(['/', '/activities', '/activities/', '/teams', '/team-manage', '/tournaments', '/tournaments/'])('%s 切換到單一運動：接手提醒並出現泡泡', (path) => {
    mount(path);
    expect(pick('football', path)).toBe(true);
    tick(600);
    expect(bubble()?.closest('[aria-live="polite"]')).not.toBeNull();
    expect(bubble()?.textContent).toContain('目前只顯示足球');
  });

  it('每次切換都出現，文字跟著換', () => {
    mount('/');
    pick('football', '/');
    tick(VISIBLE_MS);
    expect(bubble()).toBeNull();
    pick('basketball', '/');
    expect(bubble()?.textContent).toContain('目前只顯示籃球');
    expect(document.querySelectorAll('.sport-reminder')).toHaveLength(1);
  });

  it('切到全部運動：不接手、收掉泡泡', () => {
    mount('/');
    pick('football', '/');
    expect(pick('all', '/')).toBe(false);
    expect(bubble()).toBeNull();
  });

  it('其他頁不接手；進到受影響的頁才出現，而且只出現一次', () => {
    mount('/messages');
    expect(pick('football', '/messages')).toBe(false);
    tick(10_000);
    expect(bubble()).toBeNull();
    act(() => go('/activities'));
    tick(300);
    expect(bubble()).not.toBeNull();
    tick(VISIBLE_MS);
    act(() => go('/profile'));
    act(() => go('/'));
    tick(10_000);
    expect(bubble()).toBeNull();
  });

  it('其他頁切換後又改回全部運動：進受影響的頁不出現', () => {
    mount('/profile');
    pick('football', '/profile');
    pick('all', '/profile');
    act(() => go('/'));
    tick(10_000);
    expect(bubble()).toBeNull();
  });

  it('詳情頁切換：以跳轉後的頁判斷', () => {
    mount('/events/e1');
    expect(pick('football', '/activities')).toBe(true);
    expect(bubble()).toBeNull();
    act(() => go('/activities'));
    tick(300);
    expect(bubble()).not.toBeNull();
    // 賽事詳情退回賽事清單，同樣由泡泡提醒
    expect(pick('football', '/tournaments')).toBe(true);
  });

  it.each(['/teams', '/tournaments'])('%s 整頁沒有這項運動：畫面自己有按鈕，切換後與開站都不跳泡泡', (path) => {
    mount(path);
    // 俱樂部清單 300ms 後才套用篩選，按鈕晚一點才出現
    expect(pick('tennis', path)).toBe(true);
    tick(300);
    expect(bubble()).toBeNull();
    const empty = addModal('<button data-sport-all></button>');
    tick(10_000);
    expect(bubble()).toBeNull();
    empty.remove();
    tick(10_000);
    expect(bubble()).toBeNull();
    cleanup();
    mount(path, 'tennis');
    addModal('<button data-sport-all></button>');
    tick(BOOT_DELAY_MS + 5_000);
    expect(bubble()).toBeNull();
  });

  it('頁內選單改運動：開站提醒取消、已出現的泡泡收掉，都不為新的運動再跳', () => {
    mount('/teams', 'football');
    act(() => { setActiveSport('basketball'); });
    tick(BOOT_DELAY_MS + 5_000);
    expect(bubble()).toBeNull();
    pick('football', '/teams');
    tick(900);
    expect(bubble()).not.toBeNull();
    act(() => { setActiveSport('tennis'); });
    tick(0);
    expect(bubble()).toBeNull();
    tick(10_000);
    expect(bubble()).toBeNull();
  });

  it('不跳泡泡的空白畫面仍讓螢幕閱讀器聽到一句；改了運動就清掉', () => {
    mount('/teams');
    addModal('<button data-sport-all></button>');
    pick('tennis', '/teams');
    tick(900);
    expect(document.querySelector('[aria-live="polite"] .sport-reminder-sr')?.textContent).toContain('網球');
    act(() => { go('/profile'); });
    tick(0);
    act(() => { go('/activities'); });
    tick(600);
    expect(document.querySelector('.sport-reminder-sr')).toBeNull();
    act(() => { go('/teams'); });
    pick('basketball', '/teams');
    tick(900);
    expect(document.querySelector('.sport-reminder-sr')?.textContent).toContain('籃球');
    act(() => { setActiveSport('all'); });
    tick(0);
    expect(document.querySelector('.sport-reminder-sr')).toBeNull();
  });

  it('清單晚讀完才知道是空的：已出現的泡泡收掉', () => {
    mount('/tournaments');
    pick('tennis', '/tournaments');
    tick(900);
    expect(bubble()).not.toBeNull();
    addModal('<button data-sport-all></button>');
    tick(300);
    expect(bubble()).toBeNull();
  });

  it('顯示中離開到不受影響的頁就收掉', () => {
    mount('/');
    pick('football', '/');
    act(() => go('/profile'));
    tick(300);
    expect(bubble()).toBeNull();
  });
});

describe('SportReminder 開站提醒', () => {
  it('上次停在單一運動：稍後出現一次', () => {
    mount('/', 'football');
    tick(BOOT_DELAY_MS - 400);
    expect(bubble()).toBeNull();
    tick(800);
    expect(bubble()).not.toBeNull();
    tick(VISIBLE_MS + 10_000);
    expect(bubble()).toBeNull();
  });

  it('全部運動：不出現', () => {
    mount('/', 'all');
    tick(10_000);
    expect(bubble()).toBeNull();
  });

  it('帶 ?sport= 的分享連結同樣提醒', () => {
    mount('/activities?sport=pickleball');
    tick(BOOT_DELAY_MS + 300);
    expect(bubble()?.textContent).toContain('目前只顯示匹克球');
  });

  it('從不受影響的頁開站：進到受影響的頁才出現', () => {
    mount('/profile', 'football');
    tick(10_000);
    expect(bubble()).toBeNull();
    act(() => go('/teams'));
    tick(300);
    expect(bubble()).not.toBeNull();
  });
});

describe('SportReminder 不和彈窗疊在一起', () => {
  it.each([
    '<div role="dialog" aria-modal="true"></div>',
    '<div class="modal open"></div>',
    '<div class="app-confirm-overlay"></div>',
    '<div id="first-login-modal"></div>',
    '<div class="ext-transit-overlay"></div>',
    '<div id="sport-picker-dropdown" class="open"></div>',
  ])('%s 開著時等它關掉再出現', (html) => {
    mount('/');
    const modal = addModal(html);
    expect(pick('football', '/')).toBe(true);
    tick(5_000);
    expect(bubble()).toBeNull();
    modal.remove();
    tick(300);
    expect(bubble()).not.toBeNull();
  });

  it('收合的常駐面板（外層 aria-hidden）不算', () => {
    mount('/');
    addModal('<div aria-hidden="true"><aside role="dialog" aria-modal="true"></aside></div>');
    pick('football', '/');
    expect(bubble()).not.toBeNull();
  });

  it('沒有標記的面板：以運動鈕是否被蓋住判斷', () => {
    mount('/');
    const button = document.getElementById('sport-picker-btn')!;
    button.getBoundingClientRect = () => ({ left: 200, top: 10, right: 236, bottom: 46, width: 36, height: 36 }) as DOMRect;
    const sheet = addModal('<div class="share-action-sheet active"></div>');
    let top: Element = sheet;
    document.elementFromPoint = () => top;
    pick('football', '/');
    tick(3_000);
    expect(bubble()).toBeNull();
    top = button;
    tick(300);
    expect(bubble()).not.toBeNull();
  });

  it('私訊來訊卡蓋到運動鈕也照出（卡片會停到使用者關掉）', () => {
    mount('/');
    const button = document.getElementById('sport-picker-btn')!;
    button.getBoundingClientRect = () => ({ left: 200, top: 60, right: 236, bottom: 96, width: 36, height: 36 }) as DOMRect;
    const card = addModal('<div class="pm-incoming-bubble is-visible is-reminder"><span></span></div>');
    document.elementFromPoint = () => card.querySelector('.pm-incoming-bubble span') ?? card;
    pick('football', '/');
    expect(bubble()).not.toBeNull();
  });

  it('剛出現就被彈窗蓋住：先收起，彈窗關掉再出現；已看過一陣子就不再出現', () => {
    mount('/');
    pick('football', '/');
    tick(600);
    const first = addModal('<div aria-modal="true"></div>');
    tick(300);
    expect(bubble()).toBeNull();
    first.remove();
    tick(300);
    expect(bubble()).not.toBeNull();
    tick(3_600);
    const second = addModal('<div aria-modal="true"></div>');
    tick(300);
    second.remove();
    tick(5_000);
    expect(bubble()).toBeNull();
  });
});

describe('SportReminder 關閉', () => {
  it('約 6 秒自動收；鍵盤焦點在裡面時不收', () => {
    mount('/');
    pick('football', '/');
    tick(VISIBLE_MS - 100);
    expect(bubble()).not.toBeNull();
    const close = bubble()!.querySelector<HTMLButtonElement>('.sport-reminder__close')!;
    close.focus();
    tick(3_000);
    expect(bubble()).not.toBeNull();
    close.blur();
    tick(1_000);
    expect(bubble()).toBeNull();
  });

  it('× 關閉、不改運動；焦點還給運動鈕', () => {
    mount('/');
    pick('football', '/');
    const close = document.querySelector<HTMLButtonElement>('.sport-reminder__close')!;
    expect(close.getAttribute('aria-label')).toBe('關閉');
    close.focus();
    fireEvent.click(close);
    expect(bubble()).toBeNull();
    expect(getActiveSport()).toBe('football');
    expect(document.activeElement?.id).toBe('sport-picker-btn');
  });

  it('Esc 關閉；出現時不搶焦點', () => {
    mount('/');
    const before = document.activeElement;
    pick('football', '/');
    expect(document.activeElement).toBe(before);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(bubble()).toBeNull();
  });

  it('點頂欄（打開選單）就收', () => {
    mount('/');
    pick('football', '/');
    fireEvent.click(document.getElementById('sport-picker-btn')!);
    expect(bubble()).toBeNull();
  });

  it('切回全部運動：等同選單選全部，記住選擇並出吐司', () => {
    const spy = vi.spyOn(toast, 'show');
    mount('/');
    pick('football', '/');
    fireEvent.click(document.querySelector('.sport-reminder__all')!);
    expect(getActiveSport()).toBe('all');
    expect(localStorage.getItem(ACTIVE_SPORT_STORAGE_KEY)).toBe('all');
    expect(spy).toHaveBeenCalledWith({ message: '已切換為 全部運動' });
    tick(10_000);
    expect(bubble()).toBeNull();
  });

  it('從別處改回全部運動也收掉', () => {
    mount('/');
    pick('football', '/');
    act(() => { setActiveSport('all'); });
    expect(bubble()).toBeNull();
  });

  it('卸載後交回：TopBar 會改用吐司', () => {
    mount('/');
    cleanup();
    expect(sportReminder.pick).toBeUndefined();
  });
});
