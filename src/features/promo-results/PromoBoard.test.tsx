// 廣告成效：讀取中、沒有資料、讀取失敗分開；換期間只讀那一份；切換比較方式。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PromoBoard, type PromoResult } from './PromoBoard';
import type { PromoNames } from './promo-view';

afterEach(cleanup);
const names: PromoNames = { creative: { va: '影片 A', vb: '影片 B' }, wave: { w1: '第一波' }, source: { fb: 'Facebook' } };
const result: PromoResult = {
  asOf: '2027-02-03',
  window: {
    start: '2027-01-05', end: '2027-02-03', days: 30, curDays: 30, total: [700, 350, 190, 33],
    creative: [{ code: 'vb', wave: 'w1', counts: [400, 200, 100, 12] }, { code: 'va', wave: 'w1', counts: [300, 150, 90, 21] }],
    wave: [{ code: 'w1', counts: [700, 350, 190, 33] }], source: [{ code: 'fb', counts: [700, 350, 190, 33] }],
  },
};
const show = (loadFixed: () => Promise<PromoResult>) => render(<PromoBoard loadFixed={loadFixed} loadCustom={loadFixed} names={names} />);
const rowNames = () => [...document.querySelectorAll('.pr-name b')].map((el) => el.textContent);

describe('廣告成效', () => {
  it('列出漏斗與素材比較，切到平台只剩平台', async () => {
    show(async () => result);
    await waitFor(() => expect(rowNames()).toEqual(['影片 A', '影片 B']));
    expect(document.querySelectorAll('.pr-steps li')[3]!.textContent).toBe('開團成功334.7%');
    expect(document.querySelector('[data-best] .pr-rate')!.textContent).toBe('7%');
    fireEvent.click(screen.getByRole('button', { name: '平台' }));
    expect(rowNames()).toEqual(['Facebook']);
  });

  it('換期間各讀一次，切回不重讀；「全部」寫從哪天開始', async () => {
    const load = vi.fn(async () => result);
    show(load);
    await waitFor(() => expect(rowNames()).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: '全部' }));
    await waitFor(() => expect(screen.getByText('2027/01/05 起')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '30 天' }));
    await waitFor(() => expect(rowNames()).toHaveLength(2));
    expect(load.mock.calls).toEqual([['d30'], ['all']]);
    expect(screen.queryByRole('button', { name: '7 天' })).toBeNull();
  });

  it('讀取中不先說沒有資料；讀到空的才說', async () => {
    let done: (value: PromoResult) => void = () => undefined;
    show(() => new Promise((resolve) => { done = resolve; }));
    expect(screen.getByRole('status')).toBeTruthy();
    expect(screen.queryByText('這段期間沒有人從廣告進站')).toBeNull();
    done({ asOf: '2027-02-03', window: null });
    await waitFor(() => expect(screen.getByText('這段期間沒有人從廣告進站')).toBeTruthy());
  });

  it('讀取失敗可以重試', async () => {
    const load = vi.fn<() => Promise<PromoResult>>().mockRejectedValueOnce(new Error('x')).mockResolvedValue(result);
    show(load);
    fireEvent.click(await screen.findByRole('button', { name: '重試' }));
    await waitFor(() => expect(rowNames()).toHaveLength(2));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  const more = (patch: Partial<PromoResult>, w: Partial<NonNullable<PromoResult['window']>> = {}) => async (): Promise<PromoResult> => ({ ...result, window: { ...result.window!, ...w }, ...patch });

  it('有幾天沒有資料就寫出來；每天都有就不寫', async () => {
    show(more({}, { curDays: 28 }));
    await waitFor(() => expect(screen.getByText('有 2 天沒有資料')).toBeTruthy());
    cleanup();
    show(more({}));
    await waitFor(() => expect(rowNames()).toHaveLength(2));
    expect(document.body.textContent).not.toContain('天沒有資料');
  });

  it('整段都沒有資料，不說成沒有人進站', async () => {
    show(more({}, { curDays: 0, total: [0, 0, 0, 0], creative: [], wave: [], source: [] }));
    await waitFor(() => expect(document.querySelector('.pr-empty')!.textContent).toBe('這段期間沒有資料'));
    expect(document.body.textContent).not.toContain('有 30 天沒有資料');
  });

  it('還沒開始統計：寫哪天開始，不顯示 0 次', async () => {
    show(async () => ({ asOf: '', window: null, firstDay: '2027-01-15' }));
    await waitFor(() => expect(document.querySelector('.pr-empty')!.textContent).toBe('1 月 15 日開始統計'));
    expect(document.body.textContent).not.toMatch(/統計到|沒有人/);
  });

  it('少於 5 照寫，不算比例也不畫長度；從起始日才算的期間寫哪天起', async () => {
    show(more({ clamped: true }, { total: [18, 6, -1, -1], creative: [{ code: 'va', wave: 'w1', counts: [18, 6, -1, -1] }] }));
    await waitFor(() => expect(rowNames()).toEqual(['影片 A']));
    expect([...document.querySelectorAll('.pr-steps li')].map((el) => el.textContent)).toEqual(['進站18—', '登入成功6—', '開出表單少於 5—', '開團成功少於 5—']);
    expect(document.querySelector('.pr-rate')!.textContent).toBe('—');
    expect(document.querySelectorAll<HTMLElement>('.pr-steps i')[3]!.style.width).toBe('0%');
    expect(screen.getByText('2027/01/05 起')).toBeTruthy();
  });
});
