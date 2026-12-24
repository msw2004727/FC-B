// 站長 11-30 回報賽事第 8 項：已結束階段的射手榜展開後收不起來（顧問 §3.995）。
// 站長 12-24：賽程與射手榜進頁就展開，各自動讀一次。
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DivisionDoc } from '../data/types';
import type { CompetitionsT } from '../i18n';
import { DetailPhaseBody } from './schedule-board';

const ct: CompetitionsT = (key) => key;

afterEach(cleanup);

function renderDone(onOpenScorers = vi.fn(), onRequestFull: () => boolean = () => true) {
  const divisions = [{ dvId: 'dv1', name: '成人組' }] as unknown as DivisionDoc[];
  const node = () => (
    <DetailPhaseBody
      ct={ct}
      phase="done"
      divisions={divisions}
      crests={[]}
      summary={[]}
      standings={[]}
      now={0}
      fullSchedule={null}
      onRequestFull={onRequestFull}
      scorerState={{ dvId: 'dv1', tables: { scorers: [], cards: [], empty: true, capped: false, stalled: false } }}
      onOpenScorers={onOpenScorers}
    />
  );
  const view = render(node());
  return { onOpen: onOpenScorers, again: () => view.rerender(node()) };
}

describe('已結束階段射手榜：可展開也可收起', () => {
  it('進頁就展開並讀一次，重畫不再讀；按了收起、重畫不會自己打開；再按展開再讀', () => {
    const onFull = vi.fn(() => true);
    const { onOpen, again } = renderDone(vi.fn(), onFull);
    const button = screen.getByRole('button', { name: 'tabScorers' });
    expect(button.getAttribute('aria-expanded')).toBe('true');
    again();
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenLastCalledWith('dv1');
    expect(onFull).toHaveBeenCalledTimes(1);

    fireEvent.click(button);
    again();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(onOpen).toHaveBeenCalledTimes(1);

    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(onOpen).toHaveBeenCalledTimes(2);
  });
});
