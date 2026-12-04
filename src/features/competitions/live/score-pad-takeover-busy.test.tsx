// 接手記分送出中（站長 11-30「俱樂部與賽事全補」第 6 項）：等伺服器 takeover 期間入口鈕轉圈、不能再接手一次。
// 查證：session.takeover() 在等 sids.set 與伺服器 takeover 時不會 emit，入口鈕原本一直可按，可再開框再送一次（換一組 sid）。
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installUi4TestLocale } from '@/ui/ui4-test-helpers';
import { S4_SCENE_TAKEOVER } from '../testing/step4-fixtures';
import { LIVE_COPY } from './copy';
import { ScorePad } from './ScorePad';
import { CONFIRM_ARM_MS } from './score-states';

const reportClientError = vi.hoisted(() => vi.fn());
vi.mock('@/core/error-report', () => ({ reportClientError }));

installUi4TestLocale();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function entry(): HTMLButtonElement {
  return screen.getByRole('button', { name: LIVE_COPY.takeoverEntry }) as HTMLButtonElement;
}

function confirmTakeover(): void {
  fireEvent.click(entry());
  act(() => { vi.advanceTimersByTime(CONFIRM_ARM_MS); });
  fireEvent.click(screen.getByRole('button', { name: LIVE_COPY.takeoverAction }));
}

describe('接手記分：送出中入口鈕轉圈、防重入', () => {
  it('等接手結束前入口鈕 aria-busy＋轉圈，再按不會開框也不會再送；結束後恢復', async () => {
    let release: () => void = () => undefined;
    const takeover = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    render(<ScorePad {...S4_SCENE_TAKEOVER} onTakeover={takeover} />);
    confirmTakeover();
    expect(takeover).toHaveBeenCalledTimes(1);
    expect(entry().getAttribute('aria-busy')).toBe('true');
    expect(entry().querySelector('.ui-button__spinner')).not.toBeNull();
    fireEvent.click(entry());
    expect(screen.queryByText(LIVE_COPY.takeoverTitle)).toBeNull();
    expect(takeover).toHaveBeenCalledTimes(1);
    await act(async () => { release(); });
    expect(entry().getAttribute('aria-busy')).toBeNull();
    confirmTakeover();
    expect(takeover).toHaveBeenCalledTimes(2);
  });

  it('接手失敗（Promise 拒絕）也會恢復入口鈕，錯誤不往外丟', async () => {
    reportClientError.mockClear();
    let fail: (err: Error) => void = () => undefined;
    const takeover = vi.fn(() => new Promise<void>((_resolve, reject) => { fail = reject; }));
    render(<ScorePad {...S4_SCENE_TAKEOVER} onTakeover={takeover} />);
    confirmTakeover();
    expect(entry().getAttribute('aria-busy')).toBe('true');
    await act(async () => { fail(new Error('boom')); });
    expect(entry().getAttribute('aria-busy')).toBeNull();
    // 失敗要進錯誤紀錄（原本 void 呼叫時由 unhandledrejection 上報）。
    expect(reportClientError).toHaveBeenCalledWith('scorepad-takeover', expect.any(Error));
  });

  // TAKEOVER-OFFLINE：離線時入口鈕說明在等連線；本機已換手後被搶走，入口鈕不卡轉圈但仍不能重送。
  it('離線中按接手：入口鈕顯示等待連線、不轉圈、不能再送；恢復連線改轉圈，完成後恢復', async () => {
    let release: () => void = () => undefined;
    const takeover = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    const offline = { ...S4_SCENE_TAKEOVER, link: { ...S4_SCENE_TAKEOVER.link, online: false } };
    const { rerender } = render(<ScorePad {...offline} onTakeover={takeover} />);
    confirmTakeover();
    const waiting = screen.getByRole('button', { name: LIVE_COPY.takeoverWaiting });
    expect(waiting.getAttribute('aria-disabled')).toBe('true');
    expect(waiting.querySelector('.ui-button__spinner')).toBeNull();
    fireEvent.click(waiting);
    expect(screen.queryByText(LIVE_COPY.takeoverTitle)).toBeNull();
    expect(takeover).toHaveBeenCalledTimes(1);
    rerender(<ScorePad {...S4_SCENE_TAKEOVER} onTakeover={takeover} />);
    expect(screen.queryByRole('button', { name: LIVE_COPY.takeoverWaiting })).toBeNull();
    expect(entry().querySelector('.ui-button__spinner')).not.toBeNull();
    await act(async () => { release(); });
    expect(entry().getAttribute('aria-disabled')).toBeNull();
    confirmTakeover();
    expect(takeover).toHaveBeenCalledTimes(2);
  });

  it('離線中接手失敗：入口鈕恢復原字可按', async () => {
    let fail: (err: Error) => void = () => undefined;
    const takeover = vi.fn(() => new Promise<void>((_resolve, reject) => { fail = reject; }));
    const offline = { ...S4_SCENE_TAKEOVER, link: { ...S4_SCENE_TAKEOVER.link, online: false } };
    render(<ScorePad {...offline} onTakeover={takeover} />);
    confirmTakeover();
    expect(screen.getByRole('button', { name: LIVE_COPY.takeoverWaiting })).toBeTruthy();
    await act(async () => { fail(new Error('rules')); });
    expect(entry().getAttribute('aria-disabled')).toBeNull();
    confirmTakeover();
    expect(takeover).toHaveBeenCalledTimes(2);
  });

  it('已換手（入口鈕收起）後被別台搶走：入口鈕重出現不轉圈、停用不能重送；這次接手結束後才可按', async () => {
    let release: () => void = () => undefined;
    const takeover = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    const { rerender } = render(<ScorePad {...S4_SCENE_TAKEOVER} onTakeover={takeover} />);
    confirmTakeover();
    rerender(<ScorePad {...S4_SCENE_TAKEOVER} takeoverOffered={false} onTakeover={takeover} />);
    expect(screen.queryByRole('button', { name: LIVE_COPY.takeoverEntry })).toBeNull();
    rerender(<ScorePad {...S4_SCENE_TAKEOVER} onTakeover={takeover} />);
    expect(entry().querySelector('.ui-button__spinner')).toBeNull();
    expect(entry().getAttribute('aria-busy')).toBeNull();
    expect(entry().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(entry());
    expect(screen.queryByText(LIVE_COPY.takeoverTitle)).toBeNull();
    expect(takeover).toHaveBeenCalledTimes(1);
    await act(async () => { release(); });
    expect(entry().getAttribute('aria-disabled')).toBeNull();
    confirmTakeover();
    expect(takeover).toHaveBeenCalledTimes(2);
    expect(entry().querySelector('.ui-button__spinner')).not.toBeNull();
  });
});
