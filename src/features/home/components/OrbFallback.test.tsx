// 站台顯示設定模組下載失敗（離線、換版）：兩顆光球照原本顯示（Flash 初審 P2）。
import { act, cleanup, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/data/site-display', () => {
  throw new Error('chunk failed');
});
vi.mock('./ContactOwnerEntry', () => ({ ContactOwnerEntry: () => <button type="button">聯繫站長</button> }));
vi.mock('./PwaInstallFab', () => ({
  PwaInstallFab: () => <button type="button">加到主畫面</button>,
  whenPwaFabShouldShow: (show: () => void) => {
    show();
    return () => undefined;
  },
}));

import { ContactOwnerGate } from './ContactOwnerGate';
import { PwaInstallFabLoader } from './PwaInstallFabLoader';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('設定模組下載失敗', () => {
  it('右下光球照原本顯示', async () => {
    render(<ContactOwnerGate signedIn={false} />);
    expect(await screen.findByText('聯繫站長')).toBeTruthy();
  });
  it('左下光球照原本顯示', async () => {
    vi.useFakeTimers();
    render(<PwaInstallFabLoader />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600);
    });
    vi.useRealTimers();
    await waitFor(() => expect(screen.queryByText('加到主畫面')).toBeTruthy());
  });
});
