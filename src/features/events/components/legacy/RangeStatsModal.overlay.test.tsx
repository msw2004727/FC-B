// 活動統計彈窗與返回鍵（真的 history）。
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { useState } from 'preact/hooks';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { _resetOverlayBackForTest } from '@/core/overlay-back';
import { enterPage, pressBack, step } from '@/core/overlay-back.history-test-utils';
import { createMinimalViewer } from '@/features/profile/data/viewer';
import { RangeStatsModal } from './RangeStatsModal';

vi.mock('../../data/range-stats', () => ({ loadRangeEvents: vi.fn(), loadRangeRosters: vi.fn() }));

afterEach(() => {
  cleanup();
  _resetOverlayBackForTest();
});

const viewer = createMinimalViewer('me');

function Host({ onClose }: { onClose: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" data-testid="open" onClick={() => setOpen(true)}>open</button>
      <RangeStatsModal open={open} viewer={viewer} manageAll={false} canViewNoShow onClose={() => { onClose(); setOpen(false); }} />
    </>
  );
}

const dialog = (): HTMLElement | null => screen.queryByRole('dialog', { name: '活動統計' });

describe('RangeStatsModal 返回鍵', () => {
  it('沒開時不動歷史；開啟後返回關彈窗並留在原頁', async () => {
    const { prev, page } = enterPage();
    const onClose = vi.fn();
    const view = render(<Host onClose={onClose} />);
    await step();
    await pressBack();
    expect(location.pathname).toBe(prev);

    await step(() => { history.forward(); });
    await vi.waitFor(() => expect(location.pathname).toBe(page));
    expect(location.pathname).toBe(page);
    await step(() => { fireEvent.click(view.getByTestId('open')); });
    await pressBack();
    expect(dialog()).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(location.pathname).toBe(page);
  });

  it('關閉鈕不多退一頁、不留紀錄；再開再返回正常', async () => {
    const { prev, page } = enterPage();
    const view = render(<Host onClose={() => undefined} />);
    await step(() => { fireEvent.click(view.getByTestId('open')); });
    await step(() => { fireEvent.click(screen.getByRole('button', { name: '關閉' })); });
    expect(location.pathname).toBe(page);
    await step(() => { fireEvent.click(view.getByTestId('open')); });
    await pressBack();
    expect(dialog()).toBeNull();
    expect(location.pathname).toBe(page);
    await pressBack();
    expect(location.pathname).toBe(prev);
  });

  it('開著時卸載會收乾淨', async () => {
    const { prev, page } = enterPage();
    const view = render(<Host onClose={() => undefined} />);
    await step(() => { fireEvent.click(view.getByTestId('open')); });
    await step(() => { view.unmount(); });
    expect(location.pathname).toBe(page);
    await pressBack();
    expect(location.pathname).toBe(prev);
  });
});
