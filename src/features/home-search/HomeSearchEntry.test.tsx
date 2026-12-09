// 首頁搜尋框：點了才下載搜尋頁；用條件找活動會關搜尋頁並交給首頁的篩選。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/preact';

const page = vi.hoisted(() => ({ loads: 0 }));
vi.mock('./HomeSearchPage', () => {
  page.loads += 1;
  return {
    HomeSearchLazy: ({ onClose, onOpenFilter }: { onClose: () => void; onOpenFilter: () => void }) => (
      <div data-testid="page">
        <button type="button" onClick={onClose}>close</button>
        <button type="button" onClick={onOpenFilter}>filter</button>
      </div>
    ),
  };
});

import { HomeSearchEntry } from './HomeSearchEntry';

afterEach(() => cleanup());

describe('HomeSearchEntry', () => {
  it('首頁只畫按鈕（不是輸入框）；點了才載入搜尋頁', async () => {
    const v = render(<HomeSearchEntry onOpenFilter={() => undefined} />);
    expect(v.container.querySelector('input')).toBeNull();
    expect(page.loads).toBe(0);
    await act(async () => {
      fireEvent.click(v.getByRole('button'));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(page.loads).toBe(1);
    expect(v.getByTestId('page')).toBeTruthy();
    fireEvent.click(v.getByText('close'));
    expect(v.queryByTestId('page')).toBeNull();
  });

  it('用條件找活動：關搜尋頁並呼叫首頁篩選', async () => {
    const onFilter = vi.fn();
    const v = render(<HomeSearchEntry onOpenFilter={onFilter} />);
    await act(async () => {
      fireEvent.click(v.getAllByRole('button')[0]!);
      await new Promise((r) => setTimeout(r, 0));
    });
    fireEvent.click(v.getByText('filter'));
    expect(onFilter).toHaveBeenCalledTimes(1);
    expect(v.queryByTestId('page')).toBeNull();
  });
});
