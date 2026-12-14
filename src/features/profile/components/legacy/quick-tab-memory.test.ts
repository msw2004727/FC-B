// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LAST_QUICK_TAB_STORAGE_KEY, readLastQuickTab, writeLastQuickTab } from './quick-tab-memory';

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('quick-tab-memory（「我的」頁籤記憶）', () => {
  it('寫了就讀得回來；沒寫過回 null', () => {
    expect(readLastQuickTab()).toBeNull();
    writeLastQuickTab('companions');
    expect(readLastQuickTab()).toBe('companions');
    writeLastQuickTab('line');
    expect(readLastQuickTab()).toBe('line');
  });

  it('格式不對的值不寫、也不採用', () => {
    writeLastQuickTab('../x');
    expect(localStorage.getItem(LAST_QUICK_TAB_STORAGE_KEY)).toBeNull();
    localStorage.setItem(LAST_QUICK_TAB_STORAGE_KEY, '<script>');
    expect(readLastQuickTab()).toBeNull();
  });

  it('localStorage 讀寫丟錯時當沒記過、不往外丟', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    expect(() => writeLastQuickTab('line')).not.toThrow();
    expect(readLastQuickTab()).toBeNull();
  });
});
